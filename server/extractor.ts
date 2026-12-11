import * as cheerio from 'cheerio';
import dns from 'node:dns/promises';
import net from 'node:net';
import type { ExtractResponse, ExtractedDocTab, ExtractedLinkItem } from '../src/types.ts';
import { categorizeLink } from './categorizer.ts';

const MAX_BODY_BYTES = 25 * 1024 * 1024; // 25 MB
const FETCH_TIMEOUT_MS = 20000;
const MAX_REDIRECTS = 6;

const IGNORED_EXTENSIONS =
  /\.(css|js|mjs|cjs|png|jpe?g|gif|svg|webp|ico|woff2?|ttf|eot|otf|map|xml|json|webmanifest|pdf|docx?|xlsx?|pptx?|zip|tar|gz|mp3|mp4|wav)(\?|#|$)/i;

const NON_DOMAIN_FILE_TLDS = new Set([
  'css',
  'js',
  'mjs',
  'cjs',
  'ts',
  'tsx',
  'jsx',
  'png',
  'jpg',
  'jpeg',
  'gif',
  'svg',
  'webp',
  'ico',
  'woff',
  'woff2',
  'ttf',
  'eot',
  'map',
  'xml',
  'json',
  'txt',
  'csv',
  'html',
  'htm',
  'pdf',
  'doc',
  'docx',
  'xls',
  'xlsx',
  'ppt',
  'pptx',
  'zip',
  'gz',
  'mp3',
  'mp4',
  'wav',
  'min',
  'php',
  'asp',
  'jsp',
]);

const IGNORED_INFRA_HOSTS = new Set([
  'fonts.googleapis.com',
  'fonts.gstatic.com',
  'www.w3.org',
  'schema.org',
  'ogp.me',
  'xmlns.com',
  'creativecommons.org',
  'purl.org',
]);

const GOOGLE_INTERNAL_HOSTS = new Set([
  'docs.google.com',
  'drive.google.com',
  'support.google.com',
  'accounts.google.com',
  'policies.google.com',
  'myaccount.google.com',
  'workspace.google.com',
  'play.google.com',
  'chrome.google.com',
  'developers.google.com',
  'apis.google.com',
  'clients6.google.com',
  'ssl.gstatic.com',
  'www.gstatic.com',
  'gstatic.com',
  'lh3.googleusercontent.com',
  'lh4.googleusercontent.com',
  'lh5.googleusercontent.com',
  'lh6.googleusercontent.com',
  'csp.withgoogle.com',
  'ajax.googleapis.com',
]);

function isGoogleInternalHost(host: string): boolean {
  return (
    GOOGLE_INTERNAL_HOSTS.has(host) ||
    /^lh\d+(?:-[a-z0-9]+)?\.googleusercontent\.com$/i.test(host) ||
    /^doc-[a-z0-9-]+\.googleusercontent\.com$/i.test(host)
  );
}

function isPrivateOrBlockedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // multicast / reserved
    return false;
  }
  if (net.isIPv6(ip)) {
    const normalized = ip.toLowerCase();
    if (normalized === '::' || normalized === '::1') return true;
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // ULA
    if (normalized.startsWith('fe80:')) return true; // link-local
    if (normalized.startsWith('::ffff:')) {
      const v4 = normalized.slice(7);
      if (net.isIPv4(v4)) return isPrivateOrBlockedIp(v4);
    }
    return false;
  }
  return true;
}

export async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Please enter a valid URL starting with https:// or http://');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// URLs are supported.');
  }
  const hostname = parsed.hostname.toLowerCase();
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new Error('Local or internal hostnames cannot be fetched.');
  }

  if (net.isIP(hostname)) {
    if (isPrivateOrBlockedIp(hostname)) {
      throw new Error('Private or loopback IP addresses cannot be fetched.');
    }
    return parsed;
  }

  let records: Array<{ address: string }>;
  try {
    records = await dns.lookup(hostname, { all: true });
  } catch {
    throw new Error(`Could not resolve hostname "${hostname}".`);
  }
  if (!records || records.length === 0) {
    throw new Error(`Could not resolve hostname "${hostname}".`);
  }
  for (const record of records) {
    if (isPrivateOrBlockedIp(record.address)) {
      throw new Error('Destination resolves to a private or restricted network address.');
    }
  }
  return parsed;
}

class AuthRequiredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuthRequiredError';
  }
}

async function safeFetchText(initialUrl: string): Promise<{
  finalUrl: string;
  status: number;
  contentType: string;
  body: string;
}> {
  let currentUrl = initialUrl;
  const cookieJar = new Map<string, string>();

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const safeUrl = await assertSafePublicUrl(currentUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    const requestHeaders: Record<string, string> = {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      Accept: 'text/html,application/xhtml+xml,text/plain,text/csv;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9',
      'Sec-Fetch-Dest': 'document',
      'Sec-Fetch-Mode': 'navigate',
      'Sec-Fetch-Site': 'none',
      'Upgrade-Insecure-Requests': '1',
    };
    if (cookieJar.size > 0) {
      requestHeaders.Cookie = [...cookieJar.entries()]
        .map(([name, val]) => `${name}=${val}`)
        .join('; ');
    }

    let response: Response;
    try {
      response = await fetch(safeUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        headers: requestHeaders,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }

    const setCookies =
      typeof response.headers.getSetCookie === 'function'
        ? response.headers.getSetCookie()
        : [];
    for (const rawCookie of setCookies) {
      const pair = rawCookie.split(';')[0]?.trim();
      const eqIdx = pair?.indexOf('=') ?? -1;
      if (pair && eqIdx > 0) {
        cookieJar.set(pair.slice(0, eqIdx).trim(), pair.slice(eqIdx + 1).trim());
      }
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) {
        throw new Error(`Received redirect (${response.status}) without a Location header.`);
      }
      const nextUrl = new URL(location, safeUrl).toString();
      if (
        nextUrl.includes('accounts.google.com') &&
        !/accounts\.google\.com\/CheckCookie/i.test(nextUrl)
      ) {
        throw new AuthRequiredError(
          'This Google Document requires sign-in. Make sure sharing is set to "Anyone with the link" -> "Viewer".',
        );
      }
      currentUrl = nextUrl;
      continue;
    }

    const contentLength = Number(response.headers.get('content-length') || '0');
    if (contentLength > MAX_BODY_BYTES) {
      throw new Error('Remote page exceeds the 25 MB scan limit.');
    }

    const buffer = await response.arrayBuffer();
    if (buffer.byteLength > MAX_BODY_BYTES) {
      throw new Error('Remote page exceeds the 25 MB scan limit.');
    }

    const body = new TextDecoder('utf-8', { fatal: false }).decode(buffer);

    if (
      safeUrl.hostname === 'accounts.google.com' ||
      (body.includes('accounts.google.com/ServiceLogin') &&
        body.includes('<title>Sign in - Google Accounts</title>'))
    ) {
      throw new AuthRequiredError(
        'This Google Document is private and requires sign-in. Set sharing to "Anyone with the link can view" (or Publish to web), or paste the links directly into Bulk Check.',
      );
    }

    return {
      finalUrl: safeUrl.toString(),
      status: response.status,
      contentType: response.headers.get('content-type') ?? '',
      body,
    };
  }

  throw new Error('Too many redirects while fetching the target URL.');
}

function unwrapRedirectWrapper(rawHref: string): string {
  try {
    const u = new URL(rawHref);
    if (
      (u.hostname === 'www.google.com' || u.hostname === 'google.com') &&
      u.pathname === '/url'
    ) {
      const target = u.searchParams.get('q') || u.searchParams.get('url');
      if (target && /^https?:\/\//i.test(target)) {
        return target;
      }
    }
    if (u.hostname === 'l.facebook.com' && u.pathname === '/l.php') {
      const target = u.searchParams.get('u');
      if (target && /^https?:\/\//i.test(target)) {
        return target;
      }
    }
  } catch {
    // ignore
  }
  return rawHref;
}

function normalizeCandidateUrl(raw: string, baseUrl: string): { url: string; host: string } | null {
  const cleaned = raw.trim().replace(/[),.;'">\]]+$/g, '');
  if (!cleaned) return null;
  if (/^(mailto:|tel:|javascript:|data:|about:|blob:|#)/i.test(cleaned)) {
    return null;
  }

  try {
    const resolved = /^https?:\/\//i.test(cleaned)
      ? new URL(cleaned)
      : new URL(cleaned, baseUrl);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
      return null;
    }
    const unwrapped = unwrapRedirectWrapper(resolved.toString());
    const finalParsed = new URL(unwrapped);
    if (finalParsed.protocol !== 'http:' && finalParsed.protocol !== 'https:') {
      return null;
    }
    const host = finalParsed.hostname.toLowerCase();
    const tld = host.split('.').at(-1) ?? '';
    if (!host || !host.includes('.') || IGNORED_INFRA_HOSTS.has(host)) {
      return null;
    }
    if (NON_DOMAIN_FILE_TLDS.has(tld) && !/^https?:\/\//i.test(cleaned)) {
      return null;
    }
    if (IGNORED_EXTENSIONS.test(finalParsed.pathname)) {
      return null;
    }
    finalParsed.hash = '';
    return { url: finalParsed.toString(), host };
  } catch {
    return null;
  }
}

function extractPlaintextUrls(text: string): string[] {
  const results = new Set<string>();
  const urlRegex = /https?:\/\/[^\s<>"'`()\[\]{}]+/gi;
  for (const m of text.matchAll(urlRegex)) {
    if (m[0]) results.add(m[0]);
  }
  // Match both two-part (poki.com) and multi-part (play.poki.com/games) bare domains
  const domainRegex =
    /(?:^|[\s,(:;])([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9-]{1,63})*\.[a-z]{2,14}(?:\/[^\s<>"'`()\[\]]*)?)/gi;
  for (const match of text.matchAll(domainRegex)) {
    const candidate = match[1];
    if (!candidate || candidate.includes('@')) continue;
    const hostPart = candidate.split('/')[0]?.toLowerCase() ?? '';
    const tld = hostPart.split('.').at(-1) ?? '';
    if (NON_DOMAIN_FILE_TLDS.has(tld)) continue;
    results.add(`https://${candidate}`);
  }
  return [...results];
}

function cleanExtractedText(raw: string): string {
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/[\u000b\f]/g, '\n')
    .replace(/\u001c+/g, '\n')
    .replace(/[\u0000-\u0008\u000e-\u001f\u007f]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractReadableTextFromHtml($: cheerio.CheerioAPI): string {
  const clone = cheerio.load($.html());
  clone('script, style, noscript, svg, template').remove();

  clone('br').replaceWith('\n');
  clone('td, th').each((_, el) => {
    clone(el).append('\t');
  });
  clone('p, div, li, h1, h2, h3, h4, h5, h6, tr, blockquote, pre, section, article').each(
    (_, el) => {
      clone(el).append('\n');
    },
  );

  const rawText = clone('body').text() || clone.root().text();
  return rawText
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\t+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function findBalancedJsonEnd(source: string, startIndex: number): number {
  const opener = source[startIndex];
  if (opener !== '{' && opener !== '[') return -1;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = startIndex; i < source.length; i++) {
    const ch = source[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
    } else {
      if (ch === '"') {
        inString = true;
      } else if (ch === '{' || ch === '[') {
        depth++;
      } else if (ch === '}' || ch === ']') {
        depth--;
        if (depth === 0) {
          return i + 1;
        }
      }
    }
  }
  return -1;
}

function findUrlsInStyleObject(value: unknown, found: string[]): void {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value) {
      findUrlsInStyleObject(item, found);
    }
    return;
  }

  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (
      typeof val === 'string' &&
      (key === 'ulnk_url' ||
        key === 'hlnk_url' ||
        key === 'url' ||
        key === 'href' ||
        key === 'link_url') &&
      /^https?:\/\//i.test(val)
    ) {
      found.push(val);
    } else if (val && typeof val === 'object') {
      findUrlsInStyleObject(val, found);
    }
  }
}

const PRIMARY_DOC_TAB_ID = 't.0';

function parseGoogleTabMetadata(meta: unknown): string | undefined {
  if (!Array.isArray(meta)) return undefined;
  let title: string | undefined;
  for (let i = 0; i + 1 < meta.length; i += 2) {
    const key = meta[i];
    const val = meta[i + 1];
    if (key === 1 && typeof val === 'string' && val.trim()) {
      title = cleanExtractedText(val).replace(/\s+/g, ' ').trim();
      break;
    }
  }
  return title || undefined;
}

export interface GoogleDocModelTab {
  tabId: string;
  title?: string;
  text: string;
  hyperlinks: Array<{ url: string; label: string }>;
}

interface GoogleDocModelExtraction {
  text: string;
  hyperlinks: Array<{ url: string; label: string }>;
  fallbackUrls: string[];
  tabs: GoogleDocModelTab[];
  discoveredTabIds: string[];
  tabTitles: Record<string, string>;
}

interface TabModelBuffer {
  docText: string;
  hyperlinks: Array<{ url: string; label: string }>;
  pendingLinks: Array<{ url: string; si?: number; ei?: number }>;
}

export function parseGoogleDocsModelChunks(html: string): GoogleDocModelExtraction {
  const tabBuffers = new Map<string, TabModelBuffer>();
  const tabTitles = new Map<string, string>();
  const declaredTabOrder: string[] = [];
  const discoveredTabIds = new Set<string>();
  const fallbackUrls = new Set<string>();

  const ensureTabBuffer = (tabId: string): TabModelBuffer => {
    let existing = tabBuffers.get(tabId);
    if (!existing) {
      existing = { docText: '', hyperlinks: [], pendingLinks: [] };
      tabBuffers.set(tabId, existing);
    }
    return existing;
  };

  const collectFallbackFromSlice = (slice: string) => {
    const unescaped = slice
      .replace(/\\u0026/gi, '&')
      .replace(/\\u003d/gi, '=')
      .replace(/\\u003a/gi, ':')
      .replace(/\\u002f/gi, '/')
      .replace(/\\\//g, '/');
    const urlRegex = /https?:\/\/[^\s"'\\<>()\[\]{}]+/gi;
    for (const match of unescaped.matchAll(urlRegex)) {
      const candidate = match[0];
      if (!candidate) continue;
      try {
        const parsed = new URL(candidate);
        if (isGoogleInternalHost(parsed.hostname.toLowerCase())) continue;
        fallbackUrls.add(candidate);
      } catch {
        // ignore invalid URLs
      }
    }
  };

  const processCommand = (cmd: Record<string, unknown>, activeTabId = PRIMARY_DOC_TAB_ID) => {
    const ty = cmd.ty;

    if (ty === 'mkch' && Array.isArray(cmd.d)) {
      const primaryTitle = parseGoogleTabMetadata(cmd.d[0]);
      if (primaryTitle && !tabTitles.has(PRIMARY_DOC_TAB_ID)) {
        tabTitles.set(PRIMARY_DOC_TAB_ID, primaryTitle);
      }
      discoveredTabIds.add(PRIMARY_DOC_TAB_ID);
      ensureTabBuffer(PRIMARY_DOC_TAB_ID);
      return;
    }

    if (ty === 'ac' && Array.isArray(cmd.d)) {
      const candidateTabId = typeof cmd.d[0] === 'string' ? cmd.d[0] : '';
      if (candidateTabId && isValidGoogleDocTabId(candidateTabId)) {
        discoveredTabIds.add(candidateTabId);
        if (!declaredTabOrder.includes(candidateTabId)) {
          declaredTabOrder.push(candidateTabId);
        }
        ensureTabBuffer(candidateTabId);
        const tabTitle = parseGoogleTabMetadata(cmd.d[1]);
        if (tabTitle) {
          tabTitles.set(candidateTabId, tabTitle);
        }
      }
      return;
    }

    if (ty === 'nm') {
      let targetTabId: string | null = null;
      if (Array.isArray(cmd.nmr)) {
        const isKsmNamespace = cmd.nmr[0] === 'ksm';
        for (const entry of cmd.nmr) {
          if (typeof entry === 'string' && isValidGoogleDocTabId(entry)) {
            targetTabId = entry;
            break;
          }
        }
        if (isKsmNamespace && targetTabId) {
          discoveredTabIds.add(targetTabId);
          ensureTabBuffer(targetTabId);
        }
      }
      if (targetTabId && cmd.nmc && typeof cmd.nmc === 'object') {
        processCommand(cmd.nmc as Record<string, unknown>, targetTabId);
      } else if (!Array.isArray(cmd.nmr) && cmd.nmc && typeof cmd.nmc === 'object') {
        processCommand(cmd.nmc as Record<string, unknown>, activeTabId);
      }
      return;
    }

    if (ty === 'mlti' && Array.isArray(cmd.mts)) {
      for (const nested of cmd.mts) {
        if (nested && typeof nested === 'object') {
          processCommand(nested as Record<string, unknown>, activeTabId);
        }
      }
      return;
    }

    const buf = ensureTabBuffer(activeTabId);

    if (ty === 'is' && typeof cmd.s === 'string') {
      const ibi = typeof cmd.ibi === 'number' ? cmd.ibi : null;
      if (ibi !== null && ibi >= 1) {
        const idx = ibi - 1;
        if (idx <= buf.docText.length) {
          buf.docText = buf.docText.slice(0, idx) + cmd.s + buf.docText.slice(idx);
        } else {
          buf.docText += (buf.docText && !buf.docText.endsWith('\n') ? '\n' : '') + cmd.s;
        }
      } else {
        buf.docText += cmd.s;
      }
      return;
    }

    if (ty === 'ds' && typeof cmd.si === 'number' && typeof cmd.ei === 'number') {
      const si = cmd.si;
      const ei = cmd.ei;
      if (si >= 1 && ei >= si && ei <= buf.docText.length) {
        buf.docText = buf.docText.slice(0, si - 1) + buf.docText.slice(ei);
      }
      return;
    }

    if (cmd.sm && typeof cmd.sm === 'object') {
      const urls: string[] = [];
      findUrlsInStyleObject(cmd.sm, urls);
      const si = typeof cmd.si === 'number' ? cmd.si : undefined;
      const ei = typeof cmd.ei === 'number' ? cmd.ei : undefined;
      for (const url of urls) {
        if (si !== undefined && ei !== undefined && si >= 1 && ei >= si && ei <= buf.docText.length) {
          const rawLabel = buf.docText.slice(si - 1, ei);
          buf.hyperlinks.push({ url, label: cleanExtractedText(rawLabel) });
        } else {
          buf.pendingLinks.push({ url, si, ei });
        }
      }
    }
  };

  const markerRegex = /DOCS_modelChunk\s*=\s*/g;
  for (const match of html.matchAll(markerRegex)) {
    const afterMarker = (match.index ?? 0) + match[0].length;
    let jsonStart = afterMarker;
    while (jsonStart < html.length && /\s/.test(html[jsonStart]!)) {
      jsonStart++;
    }
    if (html[jsonStart] !== '{' && html[jsonStart] !== '[') {
      continue;
    }

    const jsonEnd = findBalancedJsonEnd(html, jsonStart);
    if (jsonEnd === -1) continue;

    const jsonSlice = html.slice(jsonStart, jsonEnd);
    try {
      const parsed = JSON.parse(jsonSlice) as unknown;
      const commandLists: Array<unknown[]> = [];

      if (Array.isArray(parsed)) {
        commandLists.push(parsed);
      } else if (parsed && typeof parsed === 'object') {
        const obj = parsed as Record<string, unknown>;
        if (Array.isArray(obj.parts)) {
          for (const part of obj.parts) {
            if (part && typeof part === 'object' && Array.isArray((part as { commands?: unknown[] }).commands)) {
              commandLists.push((part as { commands: unknown[] }).commands);
            }
          }
        }
        if (Array.isArray(obj.commands)) {
          commandLists.push(obj.commands);
        }
      }

      for (const list of commandLists) {
        for (const item of list) {
          if (item && typeof item === 'object') {
            processCommand(item as Record<string, unknown>, PRIMARY_DOC_TAB_ID);
          }
        }
      }
    } catch {
      collectFallbackFromSlice(jsonSlice);
    }
  }

  // Order tabs strictly: t.0 first, then ac-declared tabs in order, then any extra nm-only tabs
  const orderedTabIds: string[] = [];
  const addedOrder = new Set<string>();
  const pushOrdered = (tabId: string) => {
    if (!addedOrder.has(tabId)) {
      addedOrder.add(tabId);
      orderedTabIds.push(tabId);
    }
  };

  if (tabBuffers.has(PRIMARY_DOC_TAB_ID) || tabTitles.has(PRIMARY_DOC_TAB_ID)) {
    pushOrdered(PRIMARY_DOC_TAB_ID);
  }
  for (const tabId of declaredTabOrder) {
    pushOrdered(tabId);
  }
  for (const tabId of tabBuffers.keys()) {
    pushOrdered(tabId);
  }

  const tabs: GoogleDocModelTab[] = [];
  const allHyperlinks: Array<{ url: string; label: string }> = [];
  const textBlocks: string[] = [];

  for (const tabId of orderedTabIds) {
    const buf = tabBuffers.get(tabId);
    if (!buf) continue;

    for (const pending of buf.pendingLinks) {
      let label = '';
      if (
        pending.si !== undefined &&
        pending.ei !== undefined &&
        pending.si >= 1 &&
        pending.ei >= pending.si &&
        pending.ei <= buf.docText.length
      ) {
        label = cleanExtractedText(buf.docText.slice(pending.si - 1, pending.ei));
      }
      buf.hyperlinks.push({ url: pending.url, label });
    }

    const cleanedText = cleanExtractedText(buf.docText);
    const title = tabTitles.get(tabId);
    const hasContent = Boolean(cleanedText || buf.hyperlinks.length > 0 || title);
    if (!hasContent) continue;

    tabs.push({
      tabId,
      title,
      text: cleanedText,
      hyperlinks: buf.hyperlinks,
    });
    allHyperlinks.push(...buf.hyperlinks);
    if (cleanedText) {
      textBlocks.push(cleanedText);
    }
  }

  const tabTitlesObj: Record<string, string> = {};
  for (const [k, v] of tabTitles.entries()) {
    tabTitlesObj[k] = v;
  }

  return {
    text: textBlocks.join('\n\n'),
    hyperlinks: allHyperlinks,
    fallbackUrls: [...fallbackUrls],
    tabs,
    discoveredTabIds: [...discoveredTabIds],
    tabTitles: tabTitlesObj,
  };
}

const MAX_DOC_TABS = 60;
const MAX_GOOGLE_SITE_PAGES = 15;
const MAX_WEB_SUBPAGES = 8;
const CRAWL_TIME_BUDGET_MS = 25000;
const TAB_ID_PATTERN = /^t\.(?:0|[1-9]\d{0,4}|[a-z0-9][a-z0-9_-]{5,31})$/i;
const IGNORED_TAB_IDS = new Set([
  't.prototype',
  't.constructor',
  't.toString',
  't.valueOf',
  't.default',
  't.defineProperty',
  't.defineProperties',
]);

function isValidGoogleDocTabId(raw: string): boolean {
  return TAB_ID_PATTERN.test(raw) && !IGNORED_TAB_IDS.has(raw);
}

export function extractGoogleDocTabIdsFromHtml(html: string, docId?: string): string[] {
  const tabs = new Set<string>();

  const queryMatches = html.matchAll(
    /tab(?:=|%3D|\\u003d|\\x3d)(t\.[a-zA-Z0-9_-]{1,32})/gi,
  );
  for (const m of queryMatches) {
    if (m[1] && isValidGoogleDocTabId(m[1])) {
      tabs.add(m[1]);
    }
  }

  const keyMatches = html.matchAll(
    /["'](?:tabId|tab_id|initialTabId)["']\s*:\s*["'](t\.[a-zA-Z0-9_-]{1,32})["']/g,
  );
  for (const m of keyMatches) {
    if (m[1] && isValidGoogleDocTabId(m[1])) {
      tabs.add(m[1]);
    }
  }

  const quotedMatches = html.matchAll(
    /["'](t\.(?:0|[1-9]\d{0,4}|[a-z0-9][a-z0-9_-]{5,31}))["']/gi,
  );
  for (const m of quotedMatches) {
    if (m[1] && isValidGoogleDocTabId(m[1])) {
      tabs.add(m[1]);
    }
  }

  if (docId) {
    const escapedId = docId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const sameDocUrlRe = new RegExp(
      `document\\/(?:a\\/[^/]+\\/)?(?:u\\/\\d+\\/)?d\\/(?:e\\/)?${escapedId}[^"'\\s<>]*?[?&]tab=(t\\.[a-zA-Z0-9_-]{1,32})`,
      'gi',
    );
    for (const m of html.matchAll(sameDocUrlRe)) {
      if (m[1] && isValidGoogleDocTabId(m[1])) {
        tabs.add(m[1]);
      }
    }
  }

  return [...tabs];
}

function decodeJsStringEscapes(raw: string): string {
  return raw
    .replace(/\\\//g, '/')
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex: string) =>
      String.fromCharCode(Number.parseInt(hex, 16)),
    )
    .replace(/\\x([0-9a-fA-F]{2})/g, (_, hex: string) =>
      String.fromCharCode(Number.parseInt(hex, 16)),
    )
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, '\\');
}

export interface GoogleSheetTabInfo {
  gid: string;
  name: string;
  pageUrl?: string;
}

export function parseGoogleSheetTabsFromHtml(html: string): GoogleSheetTabInfo[] {
  const tabs: GoogleSheetTabInfo[] = [];
  const seenGids = new Set<string>();

  for (const match of html.matchAll(/items\.push\(\s*\{([\s\S]*?)\}\s*\)\s*;/g)) {
    const block = match[1];
    if (!block) continue;

    const gidMatch = block.match(/gid\s*:\s*["'](\d+)["']/);
    if (!gidMatch || !gidMatch[1]) continue;
    const gid = gidMatch[1];
    if (seenGids.has(gid)) continue;
    seenGids.add(gid);

    const nameMatch = block.match(/name\s*:\s*"((?:[^"\\]|\\.)*)"/);
    const pageUrlMatch = block.match(/pageUrl\s*:\s*"((?:[^"\\]|\\.)*)"/);

    const name = nameMatch?.[1] ? decodeJsStringEscapes(nameMatch[1]).trim() : `Sheet ${gid}`;
    const pageUrl = pageUrlMatch?.[1] ? decodeJsStringEscapes(pageUrlMatch[1]).trim() : undefined;

    tabs.push({ gid, name, pageUrl });
  }

  return tabs;
}

function buildGoogleCandidateUrl(
  baseUrl: string,
  preservedParams: Record<string, string | null>,
  overrideParams?: Record<string, string | null>,
): string {
  const u = new URL(baseUrl);
  for (const [key, val] of Object.entries(preservedParams)) {
    if (val && !u.searchParams.has(key)) {
      u.searchParams.set(key, val);
    }
  }
  if (overrideParams) {
    for (const [key, val] of Object.entries(overrideParams)) {
      if (val === null) {
        u.searchParams.delete(key);
      } else if (val) {
        u.searchParams.set(key, val);
      }
    }
  }
  return u.toString();
}

interface DetectedSource {
  sourceType: 'google_doc' | 'google_sheet' | 'website';
  googleKind?:
    | 'document'
    | 'document_pub'
    | 'spreadsheet'
    | 'spreadsheet_pub'
    | 'presentation'
    | 'drive_file';
  googleId?: string;
  initialTabId?: string | null;
  initialGid?: string;
  preservedParams: Record<string, string | null>;
  fetchUrls: string[];
}

function detectGoogleSource(url: URL): DetectedSource {
  const host = url.hostname.toLowerCase();
  const preservedParams: Record<string, string | null> = {
    resourcekey: url.searchParams.get('resourcekey'),
    tab: url.searchParams.get('tab'),
  };

  const dedupe = (list: string[]): string[] => [...new Set(list)];

  if (host === 'docs.google.com') {
    const pubDocMatch = url.pathname.match(/^\/document\/d\/e\/([a-zA-Z0-9_-]+)/);
    if (pubDocMatch && pubDocMatch[1]) {
      const base = `${url.origin}${url.pathname.replace(/\/$/, '')}`;
      return {
        sourceType: 'google_doc',
        googleKind: 'document_pub',
        googleId: pubDocMatch[1],
        initialTabId: preservedParams.tab,
        preservedParams,
        fetchUrls: dedupe([url.toString(), base, `${base}?embedded=true`]),
      };
    }

    const docMatch = url.pathname.match(
      /^\/(?:a\/[^/]+\/)?document\/(?:u\/\d+\/)?d\/([a-zA-Z0-9_-]+)/,
    );
    if (docMatch && docMatch[1]) {
      const id = docMatch[1];
      return {
        sourceType: 'google_doc',
        googleKind: 'document',
        googleId: id,
        initialTabId: preservedParams.tab,
        preservedParams,
        // Try export HTML first (best formatting), then full /edit (DOCS_modelChunk with all tabs), exact pasted URL, /view, /preview, /mobilebasic, /export txt, /pub
        fetchUrls: dedupe([
          buildGoogleCandidateUrl(
            `https://docs.google.com/document/d/${id}/export?format=html`,
            preservedParams,
            { tab: null },
          ),
          buildGoogleCandidateUrl(
            `https://docs.google.com/document/d/${id}/edit?usp=sharing`,
            preservedParams,
            { tab: null },
          ),
          url.toString(),
          buildGoogleCandidateUrl(
            `https://docs.google.com/document/d/${id}/view?usp=sharing`,
            preservedParams,
            { tab: null },
          ),
          buildGoogleCandidateUrl(
            `https://docs.google.com/document/d/${id}/preview`,
            preservedParams,
            { tab: null },
          ),
          buildGoogleCandidateUrl(
            `https://docs.google.com/document/d/${id}/mobilebasic`,
            preservedParams,
            { tab: null },
          ),
          buildGoogleCandidateUrl(
            `https://docs.google.com/document/d/${id}/export?format=txt`,
            preservedParams,
            { tab: null },
          ),
          buildGoogleCandidateUrl(
            `https://docs.google.com/document/d/${id}/pub`,
            preservedParams,
            { tab: null },
          ),
        ]),
      };
    }

    const pubSheetMatch = url.pathname.match(/^\/spreadsheets\/d\/e\/([a-zA-Z0-9_-]+)/);
    if (pubSheetMatch && pubSheetMatch[1]) {
      return {
        sourceType: 'google_sheet',
        googleKind: 'spreadsheet_pub',
        googleId: pubSheetMatch[1],
        initialGid: url.searchParams.get('gid') || undefined,
        preservedParams,
        fetchUrls: [url.toString()],
      };
    }

    const sheetMatch = url.pathname.match(
      /^\/(?:a\/[^/]+\/)?spreadsheets\/(?:u\/\d+\/)?d\/([a-zA-Z0-9_-]+)/,
    );
    if (sheetMatch && sheetMatch[1]) {
      const id = sheetMatch[1];
      const hashGid = url.hash.match(/gid=(\d+)/)?.[1];
      const gid = url.searchParams.get('gid') || hashGid || '0';
      return {
        sourceType: 'google_sheet',
        googleKind: 'spreadsheet',
        googleId: id,
        initialGid: gid,
        preservedParams,
        fetchUrls: dedupe([
          buildGoogleCandidateUrl(
            `https://docs.google.com/spreadsheets/d/${id}/htmlview/sheet?gid=${gid}`,
            preservedParams,
          ),
          buildGoogleCandidateUrl(
            `https://docs.google.com/spreadsheets/d/${id}/gviz/tq?tqx=out:html&gid=${gid}`,
            preservedParams,
          ),
          buildGoogleCandidateUrl(
            `https://docs.google.com/spreadsheets/d/${id}/export?format=csv&gid=${gid}`,
            preservedParams,
          ),
          buildGoogleCandidateUrl(
            `https://docs.google.com/spreadsheets/d/${id}/export?format=html`,
            preservedParams,
          ),
          url.toString(),
          buildGoogleCandidateUrl(
            `https://docs.google.com/spreadsheets/d/${id}/preview`,
            preservedParams,
          ),
          buildGoogleCandidateUrl(
            `https://docs.google.com/spreadsheets/d/${id}/htmlview`,
            preservedParams,
          ),
        ]),
      };
    }

    const presMatch = url.pathname.match(
      /^\/(?:a\/[^/]+\/)?presentation\/(?:u\/\d+\/)?d\/([a-zA-Z0-9_-]+)/,
    );
    if (presMatch && presMatch[1]) {
      const id = presMatch[1];
      return {
        sourceType: 'google_doc',
        googleKind: 'presentation',
        googleId: id,
        preservedParams,
        fetchUrls: dedupe([
          buildGoogleCandidateUrl(
            `https://docs.google.com/presentation/d/${id}/export?format=txt`,
            preservedParams,
          ),
          url.toString(),
          buildGoogleCandidateUrl(
            `https://docs.google.com/presentation/d/${id}/htmlpresent`,
            preservedParams,
          ),
          buildGoogleCandidateUrl(
            `https://docs.google.com/presentation/d/${id}/preview`,
            preservedParams,
          ),
          buildGoogleCandidateUrl(
            `https://docs.google.com/presentation/d/${id}/embed`,
            preservedParams,
          ),
        ]),
      };
    }
  }

  if (host === 'drive.google.com') {
    const fileMatch = url.pathname.match(/^\/file\/(?:u\/\d+\/)?d\/([a-zA-Z0-9_-]+)/);
    const idParam = url.searchParams.get('id');
    const id = fileMatch?.[1] || idParam;
    if (id) {
      return {
        sourceType: 'google_doc',
        googleKind: 'drive_file',
        googleId: id,
        preservedParams,
        fetchUrls: dedupe([
          buildGoogleCandidateUrl(
            `https://docs.google.com/document/d/${id}/export?format=html`,
            preservedParams,
          ),
          buildGoogleCandidateUrl(
            `https://docs.google.com/document/d/${id}/edit?usp=sharing`,
            preservedParams,
          ),
          buildGoogleCandidateUrl(
            `https://docs.google.com/document/d/${id}/view?usp=sharing`,
            preservedParams,
          ),
          buildGoogleCandidateUrl(
            `https://docs.google.com/document/d/${id}/preview`,
            preservedParams,
          ),
          buildGoogleCandidateUrl(
            `https://docs.google.com/document/d/${id}/mobilebasic`,
            preservedParams,
          ),
          buildGoogleCandidateUrl(
            `https://drive.google.com/file/d/${id}/preview`,
            preservedParams,
          ),
          url.toString(),
          buildGoogleCandidateUrl(
            `https://drive.google.com/uc?export=download&id=${id}`,
            preservedParams,
          ),
        ]),
      };
    }
  }

  return {
    sourceType: 'website',
    preservedParams,
    fetchUrls: [url.toString()],
  };
}

function getGoogleSiteRootPrefix(url: URL): string | null {
  if (url.hostname.toLowerCase() !== 'sites.google.com') return null;
  const match = url.pathname.match(/^\/(?:view|site)\/([^/]+)/i);
  return match ? `/${url.pathname.split('/').slice(1, 3).join('/')}` : null;
}

const SKIP_SUBPAGE_PATH_RE =
  /\/(login|signin|sign-in|logout|signout|signup|register|account|auth|oauth|cart|checkout|privacy|terms|tos|cookie|cdn-cgi|wp-admin|wp-login|feed|rss)\b/i;

function extractSameOriginSubpages(
  $: cheerio.CheerioAPI,
  currentUrl: string,
  rootUrl: URL,
): string[] {
  const candidates = new Set<string>();
  const googleSitePrefix = getGoogleSiteRootPrefix(rootUrl);
  const rootDir = rootUrl.pathname.endsWith('/')
    ? rootUrl.pathname
    : rootUrl.pathname.slice(0, rootUrl.pathname.lastIndexOf('/') + 1) || '/';

  $('a[href]').each((_, el) => {
    const href = $(el).attr('href')?.trim();
    if (!href || /^(mailto:|tel:|javascript:|data:|about:|blob:|#)/i.test(href)) {
      return;
    }

    let resolved: URL;
    try {
      resolved = new URL(href, currentUrl);
    } catch {
      return;
    }

    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return;
    if (resolved.origin !== rootUrl.origin) return;

    resolved.hash = '';
    const pathname = resolved.pathname;
    if (IGNORED_EXTENSIONS.test(pathname)) return;
    if (SKIP_SUBPAGE_PATH_RE.test(pathname)) return;

    const normalizedStr = resolved.toString();
    if (normalizedStr === rootUrl.toString().split('#')[0]) return;

    if (googleSitePrefix) {
      if (
        pathname === googleSitePrefix ||
        pathname.startsWith(`${googleSitePrefix}/`)
      ) {
        candidates.add(normalizedStr);
      }
      return;
    }

    const relAttr = ($(el).attr('rel') ?? '').toLowerCase();
    const linkText = $(el).text().replace(/\s+/g, ' ').trim().toLowerCase();
    const isPagination =
      relAttr.includes('next') ||
      /[?&](page|p|pg|tab|part|section)=/i.test(resolved.search) ||
      /\/page\/\d+/i.test(pathname) ||
      /^(next|next page|page \d+|\d{1,2})$/i.test(linkText);

    const isInNavigation =
      $(el).closest('nav, [role="navigation"], .sidebar, .pagination, .pager, .toc, .menu').length >
      0;

    const sharesRootDir = rootDir !== '/' && pathname.startsWith(rootDir);
    const isHtmlDocChild =
      rootDir === '/' &&
      (isPagination ||
        isInNavigation ||
        /\.(html?|md)$/i.test(pathname) ||
        pathname.split('/').filter(Boolean).length <= 2);

    if (isPagination || sharesRootDir || isHtmlDocChild) {
      candidates.add(normalizedStr);
    }
  });

  return [...candidates];
}

interface ExtractedModelTabPayload {
  tabId: string;
  title?: string;
  extractedText: string;
  links: ExtractedLinkItem[];
}

function extractFromFetchedPayload(
  fetched: { finalUrl: string; contentType: string; body: string },
  sourceType: 'google_doc' | 'google_sheet' | 'website',
  defaultHostname: string,
  options?: {
    googleId?: string;
    rootUrl?: URL;
  },
): {
  title: string;
  links: ExtractedLinkItem[];
  extractedText: string;
  hasModelChunk: boolean;
  discoveredTabs: string[];
  modelTabs: ExtractedModelTabPayload[];
  tabTitles: Record<string, string>;
  sameOriginSubpages: string[];
} {
  const isHtml =
    fetched.contentType.includes('html') ||
    /<html|<body|<a\s+/i.test(fetched.body.slice(0, 2000));

  const seen = new Map<string, ExtractedLinkItem>();
  const discoveredTabs = new Set<string>();
  const modelTabs: ExtractedModelTabPayload[] = [];
  let tabTitles: Record<string, string> = {};
  let sameOriginSubpages: string[] = [];
  let title = defaultHostname;
  let extractedText = '';
  let hasModelChunk = false;

  const inspectSameDocTabUrl = (rawUrl: string) => {
    if (sourceType !== 'google_doc' || !options?.googleId) return;
    try {
      const resolved = new URL(unwrapRedirectWrapper(rawUrl), fetched.finalUrl);
      if (
        resolved.hostname.toLowerCase() === 'docs.google.com' &&
        resolved.pathname.includes(options.googleId)
      ) {
        const tabParam = resolved.searchParams.get('tab');
        if (tabParam && isValidGoogleDocTabId(tabParam)) {
          discoveredTabs.add(tabParam);
        }
      }
    } catch {
      // ignore invalid URLs
    }
  };

  const addCandidateToMap = (
    targetMap: Map<string, ExtractedLinkItem>,
    rawUrl: string,
    label: string,
    sourceKind: 'hyperlink' | 'plaintext',
  ) => {
    inspectSameDocTabUrl(rawUrl);

    const normalized = normalizeCandidateUrl(rawUrl, fetched.finalUrl);
    if (!normalized) return;

    if (sourceType !== 'website' && isGoogleInternalHost(normalized.host)) {
      return;
    }

    const cleanLabel = label.replace(/\s+/g, ' ').trim().slice(0, 120);
    const existing = targetMap.get(normalized.url);
    if (existing) {
      if (!existing.label && cleanLabel) {
        existing.label = cleanLabel;
        const recat = categorizeLink({
          url: existing.url,
          host: existing.host,
          label: cleanLabel,
        });
        existing.initialBucket = recat.bucket;
        existing.bucketReason = recat.reason;
      }
      if (existing.sourceKind === 'plaintext' && sourceKind === 'hyperlink') {
        existing.sourceKind = 'hyperlink';
      }
      return;
    }

    const cat = categorizeLink({
      url: normalized.url,
      host: normalized.host,
      label: cleanLabel,
    });
    targetMap.set(normalized.url, {
      url: normalized.url,
      host: normalized.host,
      label: cleanLabel,
      initialBucket: cat.bucket,
      bucketReason: cat.reason,
      sourceKind,
    });
  };

  const addCandidate = (
    rawUrl: string,
    label: string,
    sourceKind: 'hyperlink' | 'plaintext',
  ) => {
    addCandidateToMap(seen, rawUrl, label, sourceKind);
  };

  if (isHtml) {
    const $ = cheerio.load(fetched.body);
    const ogTitle = $('meta[property="og:title"]').attr('content')?.replace(/\s+/g, ' ').trim();
    const docTitle = $('title').first().text().replace(/\s+/g, ' ').trim();
    if (ogTitle) {
      title = ogTitle;
    } else if (docTitle) {
      title = docTitle.replace(/\s*-\s*Google\s+(Docs|Sheets|Slides)$/i, '').trim() || docTitle;
    }

    if (sourceType === 'google_doc') {
      for (const tabId of extractGoogleDocTabIdsFromHtml(fetched.body, options?.googleId)) {
        discoveredTabs.add(tabId);
      }
    } else if (sourceType === 'website' && options?.rootUrl) {
      sameOriginSubpages = extractSameOriginSubpages($, fetched.finalUrl, options.rootUrl);
    }

    // 1. Parse DOCS_modelChunk when present (works for Google Docs /preview and /edit even with copying disabled)
    if (sourceType !== 'website' && fetched.body.includes('DOCS_modelChunk')) {
      const modelData = parseGoogleDocsModelChunks(fetched.body);
      tabTitles = modelData.tabTitles;
      for (const tabId of modelData.discoveredTabIds) {
        discoveredTabs.add(tabId);
      }

      if (modelData.text || modelData.hyperlinks.length > 0 || modelData.fallbackUrls.length > 0 || modelData.tabs.length > 0) {
        hasModelChunk = true;
        extractedText = modelData.text;

        for (const tab of modelData.tabs) {
          const tabSeen = new Map<string, ExtractedLinkItem>();
          for (const hl of tab.hyperlinks) {
            addCandidateToMap(tabSeen, hl.url, hl.label, 'hyperlink');
            addCandidate(hl.url, hl.label, 'hyperlink');
          }
          for (const plain of extractPlaintextUrls(tab.text)) {
            addCandidateToMap(tabSeen, plain, '', 'plaintext');
            addCandidate(plain, '', 'plaintext');
          }
          modelTabs.push({
            tabId: tab.tabId,
            title: tab.title,
            extractedText: tab.text,
            links: [...tabSeen.values()],
          });
        }

        for (const fb of modelData.fallbackUrls) {
          addCandidate(fb, '', 'plaintext');
        }
      }
    }

    // 2. Anchor hyperlinks with label text (skipped when DOCS_modelChunk already parsed Google Chrome UI)
    if (!hasModelChunk) {
      $('a[href]').each((_, el) => {
        const href = $(el).attr('href');
        if (!href) return;
        const anchorText = $(el).text().replace(/\s+/g, ' ').trim();
        const titleAttr = $(el).attr('title')?.trim() ?? '';
        addCandidate(href, anchorText || titleAttr, 'hyperlink');
      });

      const readableText = extractReadableTextFromHtml($);
      if (readableText && !isGoogleShellOrErrorText(readableText)) {
        extractedText = readableText;
      }
      for (const plain of extractPlaintextUrls(readableText)) {
        addCandidate(plain, '', 'plaintext');
      }
    }

    if (sourceType !== 'website' && !extractedText) {
      const ogDesc = $('meta[property="og:description"]').attr('content')?.trim();
      if (ogDesc && !isGoogleShellOrErrorText(ogDesc)) {
        extractedText = ogDesc;
        for (const plain of extractPlaintextUrls(ogDesc)) {
          addCandidate(plain, '', 'plaintext');
        }
      }
    }
  } else {
    extractedText = cleanExtractedText(fetched.body);
    for (const plain of extractPlaintextUrls(extractedText)) {
      addCandidate(plain, '', 'plaintext');
    }
  }

  return {
    title,
    links: [...seen.values()],
    extractedText,
    hasModelChunk,
    discoveredTabs: [...discoveredTabs],
    modelTabs,
    tabTitles,
    sameOriginSubpages,
  };
}

function isGoogleShellOrErrorText(text: string): boolean {
  const lower = text.toLowerCase();
  if (!lower) return true;
  return (
    lower.includes('javascript isn\'t enabled in your browser') ||
    lower.includes('this browser version is no longer supported') ||
    lower.includes('sorry, unable to open the file at this time') ||
    lower.includes('you need access') ||
    lower.includes('request access') ||
    lower.includes('google docs encountered an error')
  );
}

function isGoogleExportEndpoint(url: string): boolean {
  return /\/export\b|export=download/i.test(url);
}

interface PageContribution {
  id: string;
  pageLabel: string;
  tabUrl: string;
  links: ExtractedLinkItem[];
  extractedText: string;
}

function computePageSignature(links: ExtractedLinkItem[], extractedText: string): string {
  const textSlice = extractedText.replace(/\s+/g, ' ').trim().slice(0, 400);
  const linkSlice = links
    .slice(0, 15)
    .map((l) => l.url)
    .join('|');
  return `${textSlice}::${linkSlice}`;
}

function mergePageContributions(contributions: PageContribution[]): {
  links: ExtractedLinkItem[];
  extractedText: string;
} {
  const mergedLinks = new Map<string, ExtractedLinkItem>();
  const textBlocks: string[] = [];
  const seenTexts = new Set<string>();

  for (const page of contributions) {
    for (const item of page.links) {
      const existing = mergedLinks.get(item.url);
      if (!existing) {
        mergedLinks.set(item.url, { ...item });
      } else {
        if (!existing.label && item.label) {
          existing.label = item.label;
          existing.initialBucket = item.initialBucket;
          existing.bucketReason = item.bucketReason;
        }
        if (existing.sourceKind === 'plaintext' && item.sourceKind === 'hyperlink') {
          existing.sourceKind = 'hyperlink';
        }
      }
    }

    const trimmedText = page.extractedText.trim();
    if (trimmedText) {
      const normKey = trimmedText.replace(/\s+/g, ' ');
      if (!seenTexts.has(normKey)) {
        seenTexts.add(normKey);
        textBlocks.push(
          page.pageLabel && contributions.length > 1
            ? `=== ${page.pageLabel} ===\n${trimmedText}`
            : trimmedText,
        );
      }
    }
  }

  return {
    links: [...mergedLinks.values()],
    extractedText: textBlocks.join('\n\n'),
  };
}

async function tryFetchParsedUrls(
  candidateUrls: string[],
  sourceType: 'google_doc' | 'google_sheet' | 'website',
  defaultHostname: string,
  options?: {
    googleId?: string;
    rootUrl?: URL;
    rejectSignature?: Set<string>;
  },
): Promise<{
  fetched: Awaited<ReturnType<typeof safeFetchText>>;
  parsed: ReturnType<typeof extractFromFetchedPayload>;
} | null> {
  let fallbackCandidate: {
    fetched: Awaited<ReturnType<typeof safeFetchText>>;
    parsed: ReturnType<typeof extractFromFetchedPayload>;
  } | null = null;

  for (const candidateUrl of candidateUrls) {
    try {
      const res = await safeFetchText(candidateUrl);
      if (res.status >= 400) continue;

      const parsed = extractFromFetchedPayload(res, sourceType, defaultHostname, {
        googleId: options?.googleId,
        rootUrl: options?.rootUrl,
      });

      const hasUseful =
        sourceType === 'website' ||
        parsed.hasModelChunk ||
        parsed.links.length > 0 ||
        (parsed.extractedText.length > 0 && !isGoogleShellOrErrorText(parsed.extractedText));

      if (!hasUseful) continue;

      const sig = computePageSignature(parsed.links, parsed.extractedText);
      if (options?.rejectSignature?.has(sig)) {
        // Export endpoints sometimes ignore &tab= and return the default tab; continue to viewer URLs
        if (!fallbackCandidate) {
          fallbackCandidate = { fetched: res, parsed };
        }
        continue;
      }

      return { fetched: res, parsed };
    } catch {
      // try next candidate endpoint
    }
  }

  return fallbackCandidate;
}

export async function extractLinksFromSource(rawSourceUrl: string): Promise<ExtractResponse> {
  const cleanedRaw = rawSourceUrl.trim();
  const normalizedInput = /^https?:\/\//i.test(cleanedRaw)
    ? cleanedRaw
    : `https://${cleanedRaw}`;
  const parsedInput = await assertSafePublicUrl(normalizedInput);
  const detected = detectGoogleSource(parsedInput);
  const { sourceType, fetchUrls } = detected;

  let selected: {
    fetched: Awaited<ReturnType<typeof safeFetchText>>;
    parsed: ReturnType<typeof extractFromFetchedPayload>;
  } | null = null;
  let lastError: Error | null = null;
  let sawViewAuthFailure = false;
  let sawExportBlocked = false;

  for (const candidateUrl of fetchUrls) {
    const isExportUrl = isGoogleExportEndpoint(candidateUrl);
    try {
      const res = await safeFetchText(candidateUrl);
      if (res.status === 401 || res.status === 403) {
        if (isExportUrl) {
          sawExportBlocked = true;
        } else {
          sawViewAuthFailure = true;
          lastError = new AuthRequiredError(
            sourceType !== 'website'
              ? 'This Google Document requires sign-in. Make sure sharing is set to "Anyone with the link" -> "Viewer".'
              : `Target site denied access (HTTP ${res.status}).`,
          );
        }
        continue;
      }
      if (res.status >= 400) {
        lastError = new Error(`Target returned HTTP ${res.status}.`);
        continue;
      }

      const parsed = extractFromFetchedPayload(res, sourceType, parsedInput.hostname, {
        googleId: detected.googleId,
        rootUrl: parsedInput,
      });

      // For Google Docs/Sheets, keep trying fallback endpoints (like /edit or /preview) if this response had no document content
      const hasUsefulDocContent =
        sourceType === 'website' ||
        parsed.hasModelChunk ||
        parsed.links.length > 0 ||
        (parsed.extractedText.length > 20 && !isGoogleShellOrErrorText(parsed.extractedText));

      if (!selected) {
        selected = { fetched: res, parsed };
      } else if (
        parsed.links.length > selected.parsed.links.length ||
        (parsed.extractedText.length > selected.parsed.extractedText.length &&
          selected.parsed.links.length === 0) ||
        (parsed.hasModelChunk && !selected.parsed.hasModelChunk)
      ) {
        selected = { fetched: res, parsed };
      }

      if (hasUsefulDocContent) {
        break;
      }
    } catch (err) {
      if (err instanceof AuthRequiredError) {
        if (isExportUrl) {
          sawExportBlocked = true;
          continue;
        }
        sawViewAuthFailure = true;
      }
      lastError = err instanceof Error ? err : new Error('Failed to fetch target URL');
    }
  }

  if (!selected) {
    if (sawViewAuthFailure && sourceType !== 'website') {
      throw new Error(
        'This Google Document could not be opened without signing in. Verify sharing is set to "Anyone with the link" (not Restricted or organization-only) — public docs with copying disabled are supported.',
      );
    }
    if (sawExportBlocked && sourceType !== 'website') {
      throw new Error(
        'Export was blocked because copying is disabled, and none of the viewer endpoints returned readable document content.',
      );
    }
    throw lastError ?? new Error('Unable to fetch the requested document or website.');
  }

  const crawlStart = Date.now();
  const contributions: PageContribution[] = [];
  const seenSignatures = new Set<string>();
  const initialSignature = computePageSignature(
    selected.parsed.links,
    selected.parsed.extractedText,
  );
  seenSignatures.add(initialSignature);

  // 1. Multi-tab Google Docs crawling (even if initial link pointed to a single tab or /export)
  if (
    sourceType === 'google_doc' &&
    detected.googleId &&
    (detected.googleKind === 'document' || detected.googleKind === 'document_pub')
  ) {
    const buildTabViewUrl = (tabId: string) =>
      detected.googleKind === 'document_pub'
        ? buildGoogleCandidateUrl(
            `https://docs.google.com/document/d/e/${detected.googleId}/pub`,
            detected.preservedParams,
            { tab: tabId },
          )
        : buildGoogleCandidateUrl(
            `https://docs.google.com/document/d/${detected.googleId}/edit`,
            detected.preservedParams,
            { tab: tabId },
          );

    const buildTabCandidateUrls = (tabId: string) =>
      detected.googleKind === 'document_pub'
        ? [
            buildGoogleCandidateUrl(
              `https://docs.google.com/document/d/e/${detected.googleId}/pub`,
              detected.preservedParams,
              { tab: tabId },
            ),
          ]
        : [
            ...(parsedInput.searchParams.has('tab')
              ? [
                  buildGoogleCandidateUrl(parsedInput.toString(), detected.preservedParams, {
                    tab: tabId,
                  }),
                ]
              : []),
            ...(sawExportBlocked
              ? []
              : [
                  buildGoogleCandidateUrl(
                    `https://docs.google.com/document/d/${detected.googleId}/export?format=html`,
                    detected.preservedParams,
                    { tab: tabId },
                  ),
                ]),
            buildGoogleCandidateUrl(
              `https://docs.google.com/document/d/${detected.googleId}/edit?usp=sharing`,
              detected.preservedParams,
              { tab: tabId },
            ),
            buildGoogleCandidateUrl(
              `https://docs.google.com/document/d/${detected.googleId}/view?usp=sharing`,
              detected.preservedParams,
              { tab: tabId },
            ),
            buildGoogleCandidateUrl(
              `https://docs.google.com/document/d/${detected.googleId}/preview`,
              detected.preservedParams,
              { tab: tabId },
            ),
            buildGoogleCandidateUrl(
              `https://docs.google.com/document/d/${detected.googleId}/pub`,
              detected.preservedParams,
              { tab: tabId },
            ),
          ];

    const knownTabs = new Set<string>(selected.parsed.discoveredTabs);
    const tabTitleMap = new Map<string, string>(Object.entries(selected.parsed.tabTitles));
    if (detected.initialTabId) {
      knownTabs.add(detected.initialTabId);
    }
    if (detected.googleKind === 'document') {
      knownTabs.add(PRIMARY_DOC_TAB_ID);
    }

    let resolvedModelTabs = selected.parsed.modelTabs;

    // If /export or /mobilebasic won first, inspect /edit once to retrieve full tab list, tab titles, and any multi-tab DOCS_modelChunk data
    if (
      detected.googleKind === 'document' &&
      !selected.parsed.hasModelChunk &&
      Date.now() - crawlStart < CRAWL_TIME_BUDGET_MS
    ) {
      try {
        const metaUrl = buildGoogleCandidateUrl(
          `https://docs.google.com/document/d/${detected.googleId}/edit?usp=sharing`,
          detected.preservedParams,
          { tab: null },
        );
        const metaRes = await safeFetchText(metaUrl);
        if (metaRes.status < 400) {
          const metaParsed = extractFromFetchedPayload(metaRes, sourceType, parsedInput.hostname, {
            googleId: detected.googleId,
            rootUrl: parsedInput,
          });
          for (const tId of metaParsed.discoveredTabs) {
            knownTabs.add(tId);
          }
          for (const [k, v] of Object.entries(metaParsed.tabTitles)) {
            if (!tabTitleMap.has(k)) tabTitleMap.set(k, v);
          }
          if (metaParsed.modelTabs.length > resolvedModelTabs.length) {
            resolvedModelTabs = metaParsed.modelTabs;
          }
        }
      } catch {
        // Ignore if /edit metadata cannot be loaded
      }
    }

    const fetchedTabIds = new Set<string>();

    if (resolvedModelTabs.length > 1) {
      // Multi-tab DOCS_modelChunk already extracted every tab in one pass (including t.0 and all ac/nm subtabs)
      for (const mTab of resolvedModelTabs.slice(0, MAX_DOC_TABS)) {
        fetchedTabIds.add(mTab.tabId);
        const tabLabel =
          mTab.title ||
          tabTitleMap.get(mTab.tabId) ||
          (mTab.tabId === PRIMARY_DOC_TAB_ID ? 'Tab 1' : `Tab ${contributions.length + 1}`);
        contributions.push({
          id: mTab.tabId,
          pageLabel: tabLabel,
          tabUrl: buildTabViewUrl(mTab.tabId),
          links: mTab.links,
          extractedText: mTab.extractedText,
        });
        seenSignatures.add(computePageSignature(mTab.links, mTab.extractedText));
      }

      // Preserve any extra external links extracted at the outer document level (e.g. from /export)
      const coveredUrls = new Set(contributions.flatMap((c) => c.links.map((l) => l.url)));
      const extraOuterLinks = selected.parsed.links.filter((l) => !coveredUrls.has(l.url));
      if (extraOuterLinks.length > 0 && contributions[0]) {
        contributions[0].links = [...contributions[0].links, ...extraOuterLinks];
      }
    } else {
      const singleModelTab = resolvedModelTabs[0];
      const activeInitialTab =
        singleModelTab?.tabId ||
        detected.initialTabId ||
        (detected.googleKind === 'document' ? PRIMARY_DOC_TAB_ID : 'tab-1');
      const initialLabel =
        singleModelTab?.title ||
        tabTitleMap.get(activeInitialTab) ||
        (activeInitialTab === PRIMARY_DOC_TAB_ID ? 'Tab 1' : `Tab ${activeInitialTab}`);

      contributions.push({
        id: activeInitialTab,
        pageLabel: initialLabel,
        tabUrl: buildTabViewUrl(activeInitialTab),
        links: selected.parsed.links,
        extractedText: selected.parsed.extractedText,
      });
      fetchedTabIds.add(activeInitialTab);
    }

    // Fetch any discovered tabs that weren't already populated in resolvedModelTabs
    const tabQueue = [...knownTabs].filter((t) => !fetchedTabIds.has(t));
    let tabIdx = 0;

    while (
      tabIdx < tabQueue.length &&
      contributions.length < MAX_DOC_TABS &&
      Date.now() - crawlStart < CRAWL_TIME_BUDGET_MS
    ) {
      const remaining = MAX_DOC_TABS - contributions.length;
      const batch = tabQueue.slice(tabIdx, tabIdx + Math.min(3, remaining));
      tabIdx += batch.length;

      const batchResults = await Promise.all(
        batch.map(async (tabId) => {
          fetchedTabIds.add(tabId);
          const tabRes = await tryFetchParsedUrls(
            buildTabCandidateUrls(tabId),
            sourceType,
            parsedInput.hostname,
            {
              googleId: detected.googleId,
              rejectSignature: seenSignatures,
            },
          );
          return { tabId, tabRes };
        }),
      );

      for (const { tabId, tabRes } of batchResults) {
        if (!tabRes) continue;
        for (const [k, v] of Object.entries(tabRes.parsed.tabTitles)) {
          if (!tabTitleMap.has(k)) tabTitleMap.set(k, v);
        }

        const matchedModelTab = tabRes.parsed.modelTabs.find((t) => t.tabId === tabId);
        const tabLinks = matchedModelTab ? matchedModelTab.links : tabRes.parsed.links;
        const tabText = matchedModelTab ? matchedModelTab.extractedText : tabRes.parsed.extractedText;

        const sig = computePageSignature(tabLinks, tabText);
        if (seenSignatures.has(sig)) continue;
        seenSignatures.add(sig);

        const tabLabel =
          matchedModelTab?.title ||
          tabTitleMap.get(tabId) ||
          `Tab ${contributions.length + 1}`;
        contributions.push({
          id: tabId,
          pageLabel: tabLabel,
          tabUrl: buildTabViewUrl(tabId),
          links: tabLinks,
          extractedText: tabText,
        });

        for (const extraTab of tabRes.parsed.discoveredTabs) {
          if (!fetchedTabIds.has(extraTab) && !tabQueue.includes(extraTab)) {
            tabQueue.push(extraTab);
          }
        }
      }
    }

    // Sequential numeric fallback (?tab=t.0 -> ?tab=t.1 -> ?tab=t.2 ...) for docs with numeric tab IDs not listed in metadata
    if (
      contributions.length <= 1 &&
      Date.now() - crawlStart < CRAWL_TIME_BUDGET_MS
    ) {
      const startNumericMatch = detected.initialTabId?.match(/^t\.(\d+)$/i);
      const startNum = startNumericMatch ? Number(startNumericMatch[1]) : 0;

      // Probe t.0 first if user pasted e.g. ?tab=t.2
      if (startNum > 0 && !fetchedTabIds.has('t.0')) {
        fetchedTabIds.add('t.0');
        const t0Res = await tryFetchParsedUrls(
          buildTabCandidateUrls('t.0'),
          sourceType,
          parsedInput.hostname,
          { googleId: detected.googleId, rejectSignature: seenSignatures },
        );
        if (t0Res) {
          const sig = computePageSignature(t0Res.parsed.links, t0Res.parsed.extractedText);
          if (!seenSignatures.has(sig)) {
            seenSignatures.add(sig);
            contributions.unshift({
              id: 't.0',
              pageLabel: tabTitleMap.get('t.0') || 'Tab 1',
              tabUrl: buildTabViewUrl('t.0'),
              links: t0Res.parsed.links,
              extractedText: t0Res.parsed.extractedText,
            });
          }
        }
      }

      for (let seq = 1; contributions.length < MAX_DOC_TABS; seq++) {
        if (Date.now() - crawlStart >= CRAWL_TIME_BUDGET_MS) break;
        const seqTabId = `t.${seq}`;
        if (fetchedTabIds.has(seqTabId)) continue;
        fetchedTabIds.add(seqTabId);

        const seqRes = await tryFetchParsedUrls(
          buildTabCandidateUrls(seqTabId),
          sourceType,
          parsedInput.hostname,
          {
            googleId: detected.googleId,
            rejectSignature: seenSignatures,
          },
        );
        if (!seqRes) break;

        const sig = computePageSignature(seqRes.parsed.links, seqRes.parsed.extractedText);
        if (seenSignatures.has(sig)) break;
        seenSignatures.add(sig);

        const seqModelTab = seqRes.parsed.modelTabs.find((t) => t.tabId === seqTabId);
        contributions.push({
          id: seqTabId,
          pageLabel: seqModelTab?.title || tabTitleMap.get(seqTabId) || `Tab ${seq + 1}`,
          tabUrl: buildTabViewUrl(seqTabId),
          links: seqModelTab ? seqModelTab.links : seqRes.parsed.links,
          extractedText: seqModelTab ? seqModelTab.extractedText : seqRes.parsed.extractedText,
        });
      }
    }
  } else if (
    sourceType === 'google_sheet' &&
    detected.googleId &&
    (detected.googleKind === 'spreadsheet' || detected.googleKind === 'spreadsheet_pub')
  ) {
    // 2. Multi-sheet Google Sheets crawling across every gid
    let sheetTabs: GoogleSheetTabInfo[] = [];
    const manifestUrl =
      detected.googleKind === 'spreadsheet_pub'
        ? buildGoogleCandidateUrl(
            `https://docs.google.com/spreadsheets/d/e/${detected.googleId}/pubhtml`,
            detected.preservedParams,
            { tab: null },
          )
        : buildGoogleCandidateUrl(
            `https://docs.google.com/spreadsheets/d/${detected.googleId}/htmlview`,
            detected.preservedParams,
            { tab: null },
          );

    try {
      const manifestRes = await safeFetchText(manifestUrl);
      if (manifestRes.status < 400) {
        sheetTabs = parseGoogleSheetTabsFromHtml(manifestRes.body);
      }
    } catch {
      // Fallback to single sheet already extracted
    }

    const buildSheetViewUrl = (gid: string, pageUrl?: string) =>
      pageUrl ||
      (detected.googleKind === 'spreadsheet_pub'
        ? `https://docs.google.com/spreadsheets/d/e/${detected.googleId}/pubhtml?gid=${gid}`
        : `https://docs.google.com/spreadsheets/d/${detected.googleId}/edit#gid=${gid}`);

    const initialGid = detected.initialGid || sheetTabs[0]?.gid || '0';
    const initialTabMeta = sheetTabs.find((t) => t.gid === initialGid);
    contributions.push({
      id: `gid-${initialGid}`,
      pageLabel: initialTabMeta ? initialTabMeta.name : 'Sheet 1',
      tabUrl: buildSheetViewUrl(initialGid, initialTabMeta?.pageUrl),
      links: selected.parsed.links,
      extractedText: selected.parsed.extractedText,
    });

    const otherTabs = sheetTabs
      .filter((t) => t.gid !== initialGid)
      .slice(0, MAX_DOC_TABS - 1);

    for (let i = 0; i < otherTabs.length; i += 3) {
      if (Date.now() - crawlStart >= CRAWL_TIME_BUDGET_MS) break;
      const batch = otherTabs.slice(i, i + 3);

      const batchResults = await Promise.all(
        batch.map(async (tab) => {
          const urls =
            detected.googleKind === 'spreadsheet_pub'
              ? [
                  ...(tab.pageUrl ? [tab.pageUrl] : []),
                  buildGoogleCandidateUrl(
                    `https://docs.google.com/spreadsheets/d/e/${detected.googleId}/pubhtml/sheet?gid=${tab.gid}`,
                    detected.preservedParams,
                    { tab: null },
                  ),
                ]
              : [
                  buildGoogleCandidateUrl(
                    `https://docs.google.com/spreadsheets/d/${detected.googleId}/htmlview/sheet?gid=${tab.gid}`,
                    detected.preservedParams,
                    { tab: null },
                  ),
                  buildGoogleCandidateUrl(
                    `https://docs.google.com/spreadsheets/d/${detected.googleId}/gviz/tq?tqx=out:html&gid=${tab.gid}`,
                    detected.preservedParams,
                    { tab: null },
                  ),
                  buildGoogleCandidateUrl(
                    `https://docs.google.com/spreadsheets/d/${detected.googleId}/export?format=csv&gid=${tab.gid}`,
                    detected.preservedParams,
                    { tab: null },
                  ),
                ];

          const tabRes = await tryFetchParsedUrls(urls, sourceType, parsedInput.hostname, {
            rejectSignature: seenSignatures,
          });
          return { tab, tabRes };
        }),
      );

      for (const { tab, tabRes } of batchResults) {
        if (!tabRes) continue;
        const sig = computePageSignature(tabRes.parsed.links, tabRes.parsed.extractedText);
        if (seenSignatures.has(sig)) continue;
        seenSignatures.add(sig);

        contributions.push({
          id: `gid-${tab.gid}`,
          pageLabel: tab.name,
          tabUrl: buildSheetViewUrl(tab.gid, tab.pageUrl),
          links: tabRes.parsed.links,
          extractedText: tabRes.parsed.extractedText,
        });
      }
    }
  } else if (sourceType === 'website') {
    // 3. Multi-page Google Sites & paginated/same-doc website crawling
    contributions.push({
      id: 'page-0',
      pageLabel:
        selected.parsed.title && selected.parsed.title !== parsedInput.hostname
          ? selected.parsed.title
          : parsedInput.pathname || 'Home',
      tabUrl: selected.fetched.finalUrl,
      links: selected.parsed.links,
      extractedText: selected.parsed.extractedText,
    });

    const maxPages = getGoogleSiteRootPrefix(parsedInput)
      ? MAX_GOOGLE_SITE_PAGES
      : MAX_WEB_SUBPAGES + 1;

    const visitedUrls = new Set<string>([
      parsedInput.toString().split('#')[0]!,
      selected.fetched.finalUrl.split('#')[0]!,
    ]);
    const queue = selected.parsed.sameOriginSubpages.filter((u) => !visitedUrls.has(u));
    let qIdx = 0;

    while (
      qIdx < queue.length &&
      visitedUrls.size < maxPages &&
      Date.now() - crawlStart < CRAWL_TIME_BUDGET_MS
    ) {
      const remainingSlots = maxPages - visitedUrls.size;
      const batch = queue.slice(qIdx, qIdx + Math.min(4, remainingSlots));
      qIdx += batch.length;

      const batchResults = await Promise.all(
        batch.map(async (subUrl) => {
          visitedUrls.add(subUrl);
          try {
            const res = await safeFetchText(subUrl);
            if (res.status >= 400) return null;
            const parsed = extractFromFetchedPayload(res, 'website', parsedInput.hostname, {
              rootUrl: parsedInput,
            });
            return { subUrl, res, parsed };
          } catch {
            return null;
          }
        }),
      );

      for (const entry of batchResults) {
        if (!entry) continue;
        const sig = computePageSignature(entry.parsed.links, entry.parsed.extractedText);
        if (!seenSignatures.has(sig)) {
          seenSignatures.add(sig);
          const pageUrlObj = new URL(entry.res.finalUrl);
          contributions.push({
            id: `page-${contributions.length}`,
            pageLabel:
              entry.parsed.title && entry.parsed.title !== parsedInput.hostname
                ? entry.parsed.title
                : pageUrlObj.pathname + pageUrlObj.search,
            tabUrl: entry.res.finalUrl,
            links: entry.parsed.links,
            extractedText: entry.parsed.extractedText,
          });
        }

        for (const nextSubUrl of entry.parsed.sameOriginSubpages) {
          if (!visitedUrls.has(nextSubUrl) && !queue.includes(nextSubUrl)) {
            queue.push(nextSubUrl);
          }
        }
      }
    }
  } else {
    contributions.push({
      id: 'main',
      pageLabel: selected.parsed.title || 'Document',
      tabUrl: selected.fetched.finalUrl,
      links: selected.parsed.links,
      extractedText: selected.parsed.extractedText,
    });
  }

  const merged = mergePageContributions(contributions);
  const tabs: ExtractedDocTab[] = contributions.map((c, index) => ({
    id: c.id,
    index,
    title: c.pageLabel,
    tabUrl: c.tabUrl,
    linksCount: c.links.length,
    urls: c.links.map((l) => l.url),
    extractedText: c.extractedText,
  }));

  return {
    title: selected.parsed.title,
    sourceType,
    sourceUrl: parsedInput.toString(),
    resolvedFetchUrl: selected.fetched.finalUrl,
    pagesScanned: Math.max(contributions.length, 1),
    totalFound: merged.links.length,
    links: merged.links,
    extractedText: merged.extractedText,
    tabs,
  };
}
