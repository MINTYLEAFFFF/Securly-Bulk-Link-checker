import { createHash } from 'node:crypto';
import * as cheerio from 'cheerio';

export interface OriginalCodeFingerprint {
  sourceUrl: string;
  isUnbuiltSource: boolean;
  normalizedHtmlHash: string;
  rawByteLength: number;
  htmlShingles: Set<string>;
  domSignature: Set<string>;
  elementIds: Set<string>;
  assetFilenames: string[];
  hashedAssetFilenames: string[];
  inlineScriptHashes: Set<string>;
  inlineCodeTokens: Set<string>;
  exactTitle: string | null;
  exactMetaDesc: string | null;
  urlscanQueries: string[];
  webExactQueries: string[];
  signalsCount: number;
}

export interface CodeMatchEvaluation {
  matched: boolean;
  score: number;
  kind: 'exact' | 'identical_code' | 'clone' | 'none';
  label: string;
}

const FINGERPRINT_CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_FINGERPRINT_CACHE_ENTRIES = 100;
const MAX_SHINGLES = 650;

const fingerprintCache = new Map<
  string,
  { expiresAt: number; fp: OriginalCodeFingerprint | null }
>();

const UNBUILT_SOURCE_SCRIPT_RE = /(?:^|\/)src\/[^?#"'`\s]+\.(?:jsx|tsx|ts|svelte|vue)(?:$|\?|#)/i;
const UNBUILT_SVELTEKIT_RE = /%sveltekit\.(?:head|body)%/i;

const GENERIC_TITLES = new Set([
  'home',
  'index',
  'document',
  'untitled',
  'app',
  'web app',
  'vite app',
  'react app',
  'vite + react',
  'vite + react + ts',
  'next.js app',
  'svelte app',
  'google',
  'google classroom',
  'google drive',
  'google docs',
  'canvas',
  'dashboard',
  'clever',
  'classes',
  'login',
  'loading',
  'loading...',
  'redirecting',
  'redirecting...',
  '404',
  'not found',
  'new tab',
  'about:blank',
]);

const GENERIC_ASSET_NAMES = new Set([
  'index.js',
  'index.mjs',
  'index.css',
  'main.js',
  'main.mjs',
  'main.css',
  'app.js',
  'app.mjs',
  'app.css',
  'style.css',
  'styles.css',
  'script.js',
  'scripts.js',
  'bundle.js',
  'vendor.js',
  'common.js',
  'global.css',
  'globals.css',
  'reset.css',
  'normalize.css',
  'bootstrap.min.js',
  'bootstrap.min.css',
  'jquery.min.js',
  'jquery.js',
  'tailwind.min.css',
  'all.min.css',
  'fontawesome.min.css',
  'analytics.js',
  'gtag.js',
  'sw.js',
]);

const GENERIC_CDN_HOST_RE =
  /^https?:\/\/(?:www\.)?(?:googletagmanager\.com|google-analytics\.com|googlesyndication\.com|pagead2\.googlesyndication\.com|fonts\.googleapis\.com|fonts\.gstatic\.com|cdnjs\.cloudflare\.com|code\.jquery\.com|cdn\.tailwindcss\.com|plausible\.io|static\.cloudflareinsights\.com|arc\.io|kit\.fontawesome\.com|use\.fontawesome\.com|buttons\.github\.io)\b/i;

const ANALYTICS_INLINE_RE =
  /(?:gtag\(|googletagmanager|google-analytics|dataLayer\.push|adsbygoogle|plausible\(|cloudflareinsights|_paq\.push|clarity\.ms|mc\.yandex)/i;

const GENERIC_ELEMENT_IDS = new Set([
  'root',
  'app',
  '__next',
  'svelte',
  'main',
  'content',
  'header',
  'footer',
  'nav',
  'navbar',
  'sidebar',
  'menu',
  'container',
  'wrapper',
  'overlay',
  'modal',
  'loader',
  'loading',
  'search',
  'input',
  'button',
  'btn',
  'form',
  'frame',
  'iframe',
  'canvas',
  'title',
  'logo',
  'home',
  'settings',
  'error',
  'status',
]);

const GENERIC_CLASS_RE =
  /^(?:[mp][trblxy]?-|w-|h-|min-|max-|text-|bg-|border-|rounded|flex|grid|col-|row-|gap-|space-|items-|justify-|self-|place-|block|inline|hidden|relative|absolute|fixed|sticky|inset-|top-|right-|bottom-|left-|z-|overflow-|opacity-|shadow|ring-|transition|duration-|ease-|hover:|focus:|active:|disabled:|sm:|md:|lg:|xl:|2xl:|dark:|font-|leading-|tracking-|cursor-|select-|pointer-|sr-only|container|wrapper|active|open|close|show|hide|disabled|selected|btn|button|card|box|row|col|item|list|icon|link|title|label|badge|modal|header|footer|nav|main|content|section|inner|outer|left|right|center|top|bottom|fa|fas|far|fab|fa-)/i;

const HASHED_ASSET_RE =
  /(?:[-_.][a-zA-Z0-9]{6,16}|[a-f0-9]{8,20})\.(?:js|mjs|css)$/i;

const JS_STOP_TOKENS = new Set([
  'function',
  'return',
  'window',
  'document',
  'console',
  'navigator',
  'location',
  'localStorage',
  'sessionStorage',
  'addEventListener',
  'removeEventListener',
  'querySelector',
  'querySelectorAll',
  'getElementById',
  'createElement',
  'appendChild',
  'setAttribute',
  'getAttribute',
  'classList',
  'innerHTML',
  'textContent',
  'style',
  'fetch',
  'Promise',
  'Object',
  'Array',
  'String',
  'Number',
  'Boolean',
  'Error',
  'RegExp',
  'Date',
  'Math',
  'JSON',
  'URL',
  'URLSearchParams',
  'setTimeout',
  'setInterval',
  'clearTimeout',
  'clearInterval',
  'requestAnimationFrame',
  'DOMContentLoaded',
  'preventDefault',
  'stopPropagation',
  'serviceWorker',
  'register',
  'undefined',
  'prototype',
  'constructor',
  'toString',
  'valueOf',
  'forEach',
  'filter',
  'reduce',
  'includes',
  'indexOf',
  'replace',
  'split',
  'match',
  'length',
  'parent',
  'children',
  'target',
  'currentTarget',
  'value',
  'checked',
  'disabled',
  'dataset',
  'history',
  'replaceState',
  'pushState',
  'onClick',
  'onload',
  'onerror',
  'async',
  'await',
  'const',
  'export',
  'import',
  'default',
  'module',
  'switch',
  'break',
  'continue',
  'throw',
  'catch',
  'finally',
  'typeof',
  'instanceof',
  'delete',
  'while',
]);

function sha256Short(input: string, len = 16): string {
  return createHash('sha256').update(input).digest('hex').slice(0, len);
}

function sha256Full(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}

function normalizeHtmlForHash(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(
      /<script\b[^>]*src=["'][^"']*(?:googletagmanager|google-analytics|googlesyndication|cloudflareinsights|plausible\.io|arc\.io)[^"']*["'][^>]*>[\s\S]*?<\/script>/gi,
      ' ',
    )
    .replace(/<script\b[^>]*>([\s\S]*?)<\/script>/gi, (full, inner: string) =>
      ANALYTICS_INLINE_RE.test(inner) ? ' ' : full,
    )
    .replace(/\snonce=["'][^"']*["']/gi, '')
    .replace(/\sintegrity=["'][^"']*["']/gi, '')
    .replace(/\sdata-cf-[a-z0-9-]+=["'][^"']*["']/gi, '')
    .replace(/https?:\/\/[a-z0-9.-]+\.[a-z]{2,}(?::\d+)?/gi, '__ORIGIN__')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function buildCodeShingles(normalized: string): Set<string> {
  const out = new Set<string>();
  const tokens = normalized
    .replace(/<title[^>]*>[\s\S]*?<\/title>/gi, ' ')
    .replace(/<meta[^>]+(?:name|property)=["'](?:og:url|canonical|twitter:url)["'][^>]*>/gi, ' ')
    .split(/[^a-z0-9_#.-]+/)
    .filter((t) => t.length >= 2 && t !== '__origin__');

  if (tokens.length < 6) return out;
  const windowSize = 6;
  const step = tokens.length > MAX_SHINGLES ? Math.ceil((tokens.length - windowSize) / MAX_SHINGLES) : 1;

  for (let i = 0; i <= tokens.length - windowSize; i += step) {
    const gram = tokens.slice(i, i + windowSize).join(' ');
    out.add(sha256Short(gram, 12));
    if (out.size >= MAX_SHINGLES) break;
  }
  return out;
}

function extractAssetBasename(rawSrc: string): string | null {
  const cleaned = rawSrc.trim();
  if (!cleaned || cleaned.startsWith('data:') || cleaned.startsWith('blob:')) return null;
  if (GENERIC_CDN_HOST_RE.test(cleaned)) return null;
  const noQuery = cleaned.split(/[?#]/)[0] ?? '';
  const parts = noQuery.split('/').filter(Boolean);
  const last = parts[parts.length - 1];
  if (!last) return null;
  if (!/\.(?:js|mjs|css|wasm)$/i.test(last)) return null;
  if (last.length < 4 || last.length > 90) return null;
  if (GENERIC_ASSET_NAMES.has(last.toLowerCase())) return null;
  return last;
}

function extractInlineCodeTokens(text: string): string[] {
  const found: string[] = [];
  const fnRe = /\bfunction\s+([a-zA-Z_$][a-zA-Z0-9_$]{4,40})\b/g;
  for (const m of text.matchAll(fnRe)) {
    const tok = m[1];
    if (tok && !JS_STOP_TOKENS.has(tok)) found.push(tok);
  }
  const winRe = /\bwindow\.([a-zA-Z_$][a-zA-Z0-9_$]{4,40})\b/g;
  for (const m of text.matchAll(winRe)) {
    const tok = m[1];
    if (tok && !JS_STOP_TOKENS.has(tok)) found.push(`w:${tok}`);
  }
  const cssVarRe = /--([a-zA-Z][a-zA-Z0-9-]{4,36})\s*:/g;
  for (const m of text.matchAll(cssVarRe)) {
    const tok = m[1];
    if (tok && !/^(?:tw|bs|wp|chakra|mui|radix)-/i.test(tok)) found.push(`css:--${tok}`);
  }
  return found;
}

function sanitizeQuote(raw: string): string {
  return raw.replace(/["\\\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
}

export function extractCodeFingerprint(
  html: string,
  sourceUrl: string,
): OriginalCodeFingerprint | null {
  const trimmed = html.trim();
  if (trimmed.length < 80 || !/<(?:!doctype|html|head|body|div|script|canvas|iframe)/i.test(trimmed)) {
    return null;
  }

  const $ = cheerio.load(trimmed);
  const rawScriptSrcs = $('script[src]')
    .toArray()
    .map((el) => ($(el).attr('src') || '').trim())
    .filter(Boolean);
  const rawLinkHrefs = $('link[href]')
    .toArray()
    .filter((el) => {
      const rel = ($(el).attr('rel') || '').toLowerCase();
      return rel.includes('stylesheet') || rel.includes('modulepreload') || rel.includes('preload');
    })
    .map((el) => ($(el).attr('href') || '').trim())
    .filter(Boolean);

  const isUnbuiltSource =
    rawScriptSrcs.some((src) => UNBUILT_SOURCE_SCRIPT_RE.test(src)) ||
    UNBUILT_SVELTEKIT_RE.test(trimmed);

  const assetSet = new Set<string>();
  const hashedAssetSet = new Set<string>();
  for (const rawPath of [...rawScriptSrcs, ...rawLinkHrefs]) {
    const base = extractAssetBasename(rawPath);
    if (!base) continue;
    assetSet.add(base);
    if (HASHED_ASSET_RE.test(base) && !/^(?:jquery|bootstrap|react|vue|lodash|moment)/i.test(base)) {
      hashedAssetSet.add(base);
    }
  }

  const domSignature = new Set<string>();
  const elementIds = new Set<string>();
  $('*').each((_, el) => {
    if (domSignature.size >= 350) return false;
    const tag = (el as { tagName?: string }).tagName?.toLowerCase();
    if (!tag || tag === 'meta' || tag === 'link' || tag === 'br' || tag === 'hr' || tag === 'path') {
      return;
    }
    const id = ($(el).attr('id') || '').trim();
    if (id && id.length >= 2 && id.length <= 48 && !/^\d+$/.test(id)) {
      domSignature.add(`${tag}#${id.toLowerCase()}`);
      if (!GENERIC_ELEMENT_IDS.has(id.toLowerCase())) {
        elementIds.add(id.toLowerCase());
      }
    }
    const cls = ($(el).attr('class') || '').trim();
    if (cls) {
      const parts = cls.split(/\s+/).filter(Boolean);
      for (const c of parts) {
        if (c.length < 3 || c.length > 42) continue;
        if (GENERIC_CLASS_RE.test(c)) continue;
        domSignature.add(`${tag}.${c.toLowerCase()}`);
        if (domSignature.size >= 350) break;
      }
    }
    const dataAttrs = (el as { attribs?: Record<string, string> }).attribs;
    if (dataAttrs) {
      for (const key of Object.keys(dataAttrs)) {
        if (
          key.startsWith('data-') &&
          key.length >= 8 &&
          !/^data-(?:cf|ga|gtm|ad|testid|state|slot|radix|bs|tw|v-)/i.test(key)
        ) {
          domSignature.add(`${tag}[${key.toLowerCase()}]`);
        }
      }
    }
    return;
  });

  const inlineScriptHashes = new Set<string>();
  const inlineCodeTokens = new Set<string>();
  $('script:not([src]), style').each((_, el) => {
    const raw = ($(el).text() || '').trim();
    if (raw.length < 60) return;
    if (ANALYTICS_INLINE_RE.test(raw)) return;
    const normBlock = raw
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/https?:\/\/[a-z0-9.-]+\.[a-z]{2,}(?::\d+)?/gi, '__ORIGIN__')
      .replace(/\s+/g, ' ')
      .trim();
    if (normBlock.length >= 80) {
      inlineScriptHashes.add(sha256Short(normBlock, 20));
    }
    for (const tok of extractInlineCodeTokens(raw)) {
      inlineCodeTokens.add(tok);
      if (inlineCodeTokens.size >= 80) break;
    }
  });

  const rawTitle = sanitizeQuote($('title').first().text() || '');
  const exactTitle =
    rawTitle.length >= 4 &&
    rawTitle.length <= 80 &&
    !GENERIC_TITLES.has(rawTitle.toLowerCase()) &&
    !/^(?:404|403|500|502|522|error|just a moment|attention required)/i.test(rawTitle)
      ? rawTitle
      : null;

  const rawDesc = sanitizeQuote(
    $('meta[name="description"], meta[property="og:description"]').first().attr('content') || '',
  );
  const exactMetaDesc =
    rawDesc.length >= 18 &&
    rawDesc.length <= 160 &&
    !/^(?:web site created using create-react-app|contribute to .* on github)/i.test(rawDesc)
      ? rawDesc
      : null;

  const normalized = normalizeHtmlForHash(trimmed);
  const normalizedHtmlHash = sha256Full(normalized);
  const htmlShingles = buildCodeShingles(normalized);
  const assetFilenames = [...assetSet].slice(0, 16);
  const hashedAssetFilenames = [...hashedAssetSet].slice(0, 8);

  // Build targeted whole-web discovery queries from the actual code fingerprint
  const urlscanQueries: string[] = [];
  for (const hFile of hashedAssetFilenames.slice(0, 3)) {
    urlscanQueries.push(`filename:"${sanitizeQuote(hFile)}"`);
  }
  for (const file of assetFilenames) {
    if (hashedAssetSet.has(file)) continue;
    if (file.length >= 8 && !/^(?:uv\.bundle\.js|uv\.config\.js|uv\.handler\.js|uv\.sw\.js|baremux|scramjet)/i.test(file)) {
      urlscanQueries.push(`filename:"${sanitizeQuote(file)}"`);
      if (urlscanQueries.length >= 5) break;
    }
  }
  if (exactTitle && exactTitle.length >= 5) {
    urlscanQueries.push(`page.title:"${exactTitle}"`);
  }

  const webExactQueries: string[] = [];
  if (exactMetaDesc) {
    const snippet = exactMetaDesc.slice(0, 90).trim();
    if (snippet.length >= 18) {
      webExactQueries.push(`"${snippet}"`);
    }
  }
  if (exactTitle && exactTitle.length >= 6) {
    webExactQueries.push(`"${exactTitle}"`);
  }
  for (const hFile of hashedAssetFilenames.slice(0, 2)) {
    webExactQueries.push(`"${sanitizeQuote(hFile)}"`);
  }

  const signalsCount =
    hashedAssetFilenames.length +
    assetFilenames.length +
    inlineScriptHashes.size +
    elementIds.size +
    (exactTitle ? 1 : 0) +
    (exactMetaDesc ? 1 : 0);

  return {
    sourceUrl,
    isUnbuiltSource,
    normalizedHtmlHash,
    rawByteLength: trimmed.length,
    htmlShingles,
    domSignature,
    elementIds,
    assetFilenames,
    hashedAssetFilenames,
    inlineScriptHashes,
    inlineCodeTokens,
    exactTitle,
    exactMetaDesc,
    urlscanQueries: [...new Set(urlscanQueries)].slice(0, 6),
    webExactQueries: [...new Set(webExactQueries)].slice(0, 4),
    signalsCount,
  };
}

function setIntersectionCount<T>(a: Set<T>, b: Set<T>): number {
  if (a.size === 0 || b.size === 0) return 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  let count = 0;
  for (const v of small) {
    if (large.has(v)) count++;
  }
  return count;
}

export function compareHtmlToFingerprint(
  candidateHtml: string,
  original: OriginalCodeFingerprint,
  options?: { strict?: boolean },
): CodeMatchEvaluation {
  const strict = options?.strict ?? true;
  const candFp = extractCodeFingerprint(candidateHtml, 'candidate');
  if (!candFp) {
    return { matched: false, score: 0, kind: 'none', label: '' };
  }

  // 1. Exact byte-for-byte normalized HTML match
  if (candFp.normalizedHtmlHash === original.normalizedHtmlHash) {
    return {
      matched: true,
      score: 100,
      kind: 'exact',
      label: '100% Identical Code',
    };
  }

  // 2. Content-hashed bundle filename match (e.g. index-BuigefS6.js)
  const origHashedSet = new Set(original.hashedAssetFilenames.map((f) => f.toLowerCase()));
  const candAssetLower = new Set(candFp.assetFilenames.map((f) => f.toLowerCase()));
  let hashedHits = 0;
  for (const h of origHashedSet) {
    if (candAssetLower.has(h)) hashedHits++;
  }

  // 3. Distinctive non-generic asset filename overlap
  const origAssetSet = new Set(original.assetFilenames.map((f) => f.toLowerCase()));
  const assetHits = setIntersectionCount(origAssetSet, candAssetLower);
  const assetRatio =
    origAssetSet.size > 0 ? assetHits / Math.min(origAssetSet.size, Math.max(candAssetLower.size, 1)) : 0;

  // 4. Exact inline <script> / <style> block hash match
  const inlineHashHits = setIntersectionCount(
    original.inlineScriptHashes,
    candFp.inlineScriptHashes,
  );

  // 5. HTML code shingle similarity (blend containment & Jaccard so added analytics don't break clone detection)
  const shingleHits = setIntersectionCount(original.htmlShingles, candFp.htmlShingles);
  const minShingles = Math.min(original.htmlShingles.size, candFp.htmlShingles.size);
  const unionShingles = original.htmlShingles.size + candFp.htmlShingles.size - shingleHits;
  const shingleContainment = minShingles >= 6 ? shingleHits / minShingles : 0;
  const shingleJaccard = unionShingles >= 6 ? shingleHits / unionShingles : 0;
  const shingleSim = shingleContainment * 0.6 + shingleJaccard * 0.4;

  // 6. DOM structural signature & distinctive element IDs
  const idHits = setIntersectionCount(original.elementIds, candFp.elementIds);
  const idRatio = original.elementIds.size > 0 ? idHits / original.elementIds.size : 0;

  const domHits = setIntersectionCount(original.domSignature, candFp.domSignature);
  const minDom = Math.min(original.domSignature.size, candFp.domSignature.size);
  const domUnion = original.domSignature.size + candFp.domSignature.size - domHits;
  const domSim =
    minDom >= 4 ? (domHits / minDom) * 0.55 + (domHits / Math.max(domUnion, 1)) * 0.45 : 0;

  // 7. Inline code identifier tokens (function names, window globals, CSS vars)
  const tokenHits = setIntersectionCount(original.inlineCodeTokens, candFp.inlineCodeTokens);
  const tokenRatio =
    original.inlineCodeTokens.size >= 2 ? tokenHits / original.inlineCodeTokens.size : 0;

  // 8. Exact title / meta description bonuses
  const titleMatch =
    Boolean(original.exactTitle && candFp.exactTitle) &&
    original.exactTitle!.toLowerCase() === candFp.exactTitle!.toLowerCase();
  const descMatch =
    Boolean(original.exactMetaDesc && candFp.exactMetaDesc) &&
    original.exactMetaDesc!.toLowerCase() === candFp.exactMetaDesc!.toLowerCase();

  // Compute strong identical-build overrides first
  if (hashedHits >= 2) {
    const score = Math.min(99, Math.max(94, Math.round(shingleSim * 100)));
    return {
      matched: true,
      score,
      kind: 'identical_code',
      label: `${score}% Identical Build`,
    };
  }

  if (hashedHits === 1 && (domSim >= 0.35 || shingleSim >= 0.3 || titleMatch || descMatch || candFp.rawByteLength <= original.rawByteLength * 2.5)) {
    const score = Math.min(97, Math.max(88, Math.round(shingleSim * 100)));
    return {
      matched: true,
      score,
      kind: 'identical_code',
      label: `${score}% Identical Build`,
    };
  }

  if (inlineHashHits >= 2 || (inlineHashHits === 1 && (shingleSim >= 0.32 || domSim >= 0.4 || assetHits >= 1 || idHits >= 2))) {
    const score = Math.min(98, Math.max(85, Math.round(Math.max(shingleSim, domSim) * 100)));
    return {
      matched: true,
      score,
      kind: 'identical_code',
      label: `${score}% Identical Code`,
    };
  }

  // Weighted composite score across available signals
  let weightSum = 0;
  let weightedTotal = 0;
  let positiveSignals = 0;

  if (original.htmlShingles.size >= 6) {
    weightSum += 42;
    weightedTotal += shingleSim * 42;
    if (shingleSim >= 0.42) positiveSignals++;
  }
  if (original.domSignature.size >= 4) {
    weightSum += 22;
    weightedTotal += domSim * 22;
    if (domSim >= 0.45) positiveSignals++;
  }
  if (original.assetFilenames.length > 0) {
    weightSum += 18;
    weightedTotal += assetRatio * 18;
    if (assetHits >= 1 && assetRatio >= 0.4) positiveSignals++;
  }
  if (original.elementIds.size > 0) {
    weightSum += 12;
    weightedTotal += idRatio * 12;
    if (idHits >= 2 || (original.elementIds.size <= 2 && idHits >= 1)) positiveSignals++;
  }
  if (original.inlineCodeTokens.size >= 2) {
    weightSum += 14;
    weightedTotal += tokenRatio * 14;
    if (tokenHits >= 2 && tokenRatio >= 0.35) positiveSignals++;
  }

  let composite = weightSum > 0 ? Math.round((weightedTotal / weightSum) * 100) : 0;
  if (descMatch) {
    composite = Math.min(98, composite + 10);
    positiveSignals++;
  }
  if (titleMatch) {
    composite = Math.min(98, composite + 6);
  }

  // Direct high shingle match (e.g. exact clone with changed <title> or analytics)
  if (shingleSim >= (strict ? 0.56 : 0.42) && shingleHits >= 5) {
    const score = Math.min(99, Math.max(composite, Math.round(shingleSim * 100)));
    return {
      matched: true,
      score,
      kind: score >= 80 ? 'identical_code' : 'clone',
      label: score >= 80 ? `${score}% Identical Code` : `${score}% Code Match`,
    };
  }

  // Unbuilt original repo (only raw src/main.tsx available): allow matching compiled pages via IDs/meta/DOM/tokens
  if (original.isUnbuiltSource) {
    const unbuiltMatched =
      (descMatch && (titleMatch || domSim >= 0.35 || idHits >= 1)) ||
      (idHits >= 2 && idRatio >= 0.5) ||
      (tokenHits >= 3 && tokenRatio >= 0.4) ||
      (composite >= 50 && positiveSignals >= 2);
    if (unbuiltMatched) {
      const score = Math.min(92, Math.max(composite, descMatch ? 72 : 62));
      return {
        matched: true,
        score,
        kind: 'clone',
        label: `${score}% Code Match`,
      };
    }
    return { matched: false, score: composite, kind: 'none', label: '' };
  }

  const threshold = strict ? 60 : 45;
  if (composite >= threshold && positiveSignals >= 2) {
    return {
      matched: true,
      score: Math.min(98, composite),
      kind: composite >= 80 ? 'identical_code' : 'clone',
      label: composite >= 80 ? `${composite}% Identical Code` : `${composite}% Code Match`,
    };
  }

  if (assetHits >= 2 && assetRatio >= 0.6 && (domSim >= 0.3 || idHits >= 1 || titleMatch)) {
    const score = Math.min(94, Math.max(composite, 76));
    return {
      matched: true,
      score,
      kind: 'clone',
      label: `${score}% Code Match`,
    };
  }

  return { matched: false, score: composite, kind: 'none', label: '' };
}

export async function resolveOriginalSourceFingerprint(params: {
  cacheKey: string;
  primaryRepo: string;
  officialMirrorUrls: string[];
  fetchText: (url: string, headers?: Record<string, string>, timeoutMs?: number) => Promise<string | null>;
}): Promise<OriginalCodeFingerprint | null> {
  const now = Date.now();
  const cached = fingerprintCache.get(params.cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.fp;
  }

  const [owner, repo] = params.primaryRepo.split('/');
  if (!owner || !repo) return null;

  const ownerLower = owner.toLowerCase();
  const repoLower = repo.toLowerCase();
  const candidateLiveUrls: string[] = [...params.officialMirrorUrls];

  // Try GitHub Pages URL of original repo
  if (repoLower === `${ownerLower}.github.io` || repoLower.endsWith('.github.io')) {
    candidateLiveUrls.push(`https://${repoLower}`);
  } else {
    candidateLiveUrls.push(`https://${ownerLower}.github.io/${repo}`);
  }

  // Fetch GitHub repo API metadata briefly to discover official homepage URL
  const repoMetaBody = await params.fetchText(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
    { Accept: 'application/vnd.github+json' },
    2600,
  );
  let defaultBranch = 'main';
  if (repoMetaBody) {
    try {
      const json = JSON.parse(repoMetaBody) as {
        homepage?: string | null;
        default_branch?: string;
      };
      if (typeof json.homepage === 'string' && /^https?:\/\//i.test(json.homepage.trim())) {
        const hp = json.homepage.trim();
        if (!/^https?:\/\/(?:www\.)?(?:github\.com|discord\.gg|discord\.com)/i.test(hp)) {
          candidateLiveUrls.unshift(hp);
        }
      }
      if (typeof json.default_branch === 'string' && json.default_branch.trim()) {
        defaultBranch = json.default_branch.trim();
      }
    } catch {
      // ignore invalid JSON
    }
  }

  const uniqueLiveUrls = [...new Set(candidateLiveUrls)].slice(0, 4);
  const rawHtmlCandidates = [
    `https://raw.githubusercontent.com/${owner}/${repo}/${defaultBranch}/index.html`,
    `https://raw.githubusercontent.com/${owner}/${repo}/${defaultBranch}/public/index.html`,
    `https://raw.githubusercontent.com/${owner}/${repo}/${defaultBranch}/dist/index.html`,
    `https://raw.githubusercontent.com/${owner}/${repo}/${defaultBranch}/static/index.html`,
    `https://raw.githubusercontent.com/${owner}/${repo}/gh-pages/index.html`,
    ...(defaultBranch !== 'master'
      ? [`https://raw.githubusercontent.com/${owner}/${repo}/master/index.html`]
      : []),
  ];

  // Probe live deployed originals and raw repo index.html in parallel with short timeouts
  const htmlHeaders = { Accept: 'text/html,application/xhtml+xml,*/*;q=0.8' };
  const [liveResponses, rawResponses] = await Promise.all([
    Promise.all(
      uniqueLiveUrls.map(async (url) => ({
        url,
        body: await params.fetchText(url, htmlHeaders, 3200),
      })),
    ),
    Promise.all(
      rawHtmlCandidates.slice(0, 5).map(async (url) => ({
        url,
        body: await params.fetchText(url, { Accept: 'text/plain,*/*' }, 2800),
      })),
    ),
  ]);

  let bestBuilt: OriginalCodeFingerprint | null = null;
  let bestUnbuilt: OriginalCodeFingerprint | null = null;

  for (const entry of [...liveResponses, ...rawResponses]) {
    if (!entry.body) continue;
    const body = entry.body.trim();
    if (
      body.length < 100 ||
      /(?:there isn't a github pages site here|DEPLOYMENT_NOT_FOUND|404:\s*NOT_FOUND|Just a moment\.\.\.|Attention Required! \| Cloudflare)/i.test(
        body,
      )
    ) {
      continue;
    }
    const fp = extractCodeFingerprint(body, entry.url);
    if (!fp) continue;
    if (!fp.isUnbuiltSource) {
      if (
        !bestBuilt ||
        fp.hashedAssetFilenames.length > bestBuilt.hashedAssetFilenames.length ||
        (fp.hashedAssetFilenames.length === bestBuilt.hashedAssetFilenames.length &&
          fp.signalsCount + fp.htmlShingles.size >
            bestBuilt.signalsCount + bestBuilt.htmlShingles.size)
      ) {
        bestBuilt = fp;
      }
    } else if (!bestUnbuilt || fp.signalsCount > bestUnbuilt.signalsCount) {
      bestUnbuilt = fp;
    }
  }

  const chosen = bestBuilt ?? bestUnbuilt;

  if (fingerprintCache.size >= MAX_FINGERPRINT_CACHE_ENTRIES) {
    const oldestKey = fingerprintCache.keys().next().value;
    if (oldestKey) fingerprintCache.delete(oldestKey);
  }
  fingerprintCache.set(params.cacheKey, {
    expiresAt: now + FINGERPRINT_CACHE_TTL_MS,
    fp: chosen,
  });

  return chosen;
}
