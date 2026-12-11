import * as cheerio from 'cheerio';
import type {
  CheckedLinkResult,
  DiscordChannelSummary,
  DiscordServerScanResponse,
} from '../src/types.ts';
import { detectHostProviderLabel } from '../src/constants/providers.ts';
import { categorizeLink } from './categorizer.ts';
import { assertSafePublicUrl } from './extractor.ts';
import {
  DEFAULT_EXTENSION_ID,
  DEFAULT_SECURLY_EMAIL,
  checkSecurlyFilter,
} from './securly.ts';

const DISCORD_API_BASE = 'https://discord.com/api/v10';
const FETCH_TIMEOUT_MS = 5000;
const RAW_TIMEOUT_MS = 3200;
const SCAN_DEADLINE_MS = 14000;
const MAX_BODY_BYTES = 550_000;
const MAX_REDIRECTS = 4;
const MAX_CHANNELS_TO_SCAN = 30;
const MAX_PAGES_PER_CHANNEL = 3;
const MAX_TOTAL_LINKS = 220;
const SECURLY_CONCURRENCY = 16;

const SKIP_HOSTS = new Set([
  'discord.com',
  'www.discord.com',
  'discordapp.com',
  'cdn.discordapp.com',
  'media.discordapp.net',
  'images-ext-1.discordapp.net',
  'images-ext-2.discordapp.net',
  'discord.gg',
  'ptb.discord.com',
  'canary.discord.com',
  'tenor.com',
  'media.tenor.com',
  'giphy.com',
  'media.giphy.com',
  'imgur.com',
  'i.imgur.com',
  'img.shields.io',
  'shields.io',
  'avatars.githubusercontent.com',
  'user-images.githubusercontent.com',
  'camo.githubusercontent.com',
  'private-user-images.githubusercontent.com',
  'raw.githubusercontent.com',
  'objects.githubusercontent.com',
  'codeload.github.com',
  'api.github.com',
  'fonts.googleapis.com',
  'fonts.gstatic.com',
  'www.w3.org',
  'schema.org',
  'ogp.me',
  'creativecommons.org',
  'example.com',
  'localhost',
  '127.0.0.1',
  '0.0.0.0',
  'bing.com',
  'www.bing.com',
  'duckduckgo.com',
  'www.google.com',
]);

const SKIP_URL_RE =
  /(?:img\.shields\.io|shields\.io|badge\.fury\.io|badgen\.net|codecov\.io|komarev\.com|github-readme-stats|skillicons\.dev|star-history\.com|contrib\.rocks|opencollective\.com|buymeacoffee\.com|ko-fi\.com|patreon\.com|heroku\.com\/deploy|render\.com\/deploy|vercel\.com\/new|app\.netlify\.com\/start|replit\.com\/github|glitch\.com\/edit|railway\.app\/template|tenor\.com\/view|giphy\.com\/gifs)/i;

const STATIC_ASSET_EXT_RE =
  /\.(?:svg|png|jpe?g|webp|gif|ico|bmp|tiff?|avif|woff2?|ttf|eot|otf|css|map|mp4|webm|mov|mp3|wav|ogg|pdf|zip|tar|gz|tgz|rar|7z|dmg|exe|apk|xml|rss|atom)(?:$|\?|#)/i;

export interface ParsedDiscordTarget {
  normalizedUrl: string;
  kind: 'invite' | 'channel' | 'guild';
  inviteCode?: string;
  guildId?: string;
  channelId?: string;
}

export function parseDiscordInput(rawInput: string): ParsedDiscordTarget | null {
  const trimmed = rawInput.trim();
  if (!trimmed || trimmed.length > 300) return null;

  // Raw 17-20 digit Discord server ID
  if (/^\d{17,20}$/.test(trimmed)) {
    return {
      normalizedUrl: `https://discord.com/channels/${trimmed}`,
      kind: 'guild',
      guildId: trimmed,
    };
  }

  // Try URL or host/path form
  const withProto = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : /^(?:discord\.gg|discord\.com|discordapp\.com|ptb\.discord\.com|canary\.discord\.com)\//i.test(
          trimmed,
        )
      ? `https://${trimmed}`
      : null;

  if (withProto) {
    try {
      const parsed = new URL(withProto);
      const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
      const segments = parsed.pathname.split('/').filter(Boolean);

      if (host === 'discord.gg') {
        const code = segments[0]?.replace(/[^a-zA-Z0-9_-]/g, '');
        if (!code || code.length < 2) return null;
        return {
          normalizedUrl: `https://discord.gg/${code}`,
          kind: 'invite',
          inviteCode: code,
        };
      }

      if (
        host === 'discord.com' ||
        host === 'discordapp.com' ||
        host === 'ptb.discord.com' ||
        host === 'canary.discord.com'
      ) {
        if (segments[0] === 'invite' && segments[1]) {
          const code = segments[1].replace(/[^a-zA-Z0-9_-]/g, '');
          if (!code || code.length < 2) return null;
          return {
            normalizedUrl: `https://discord.gg/${code}`,
            kind: 'invite',
            inviteCode: code,
          };
        }

        if (segments[0] === 'channels' && segments[1] && /^\d{17,20}$/.test(segments[1])) {
          const guildId = segments[1];
          const channelId =
            segments[2] && /^\d{17,20}$/.test(segments[2]) ? segments[2] : undefined;
          return {
            normalizedUrl: channelId
              ? `https://discord.com/channels/${guildId}/${channelId}`
              : `https://discord.com/channels/${guildId}`,
            kind: channelId ? 'channel' : 'guild',
            guildId,
            channelId,
          };
        }
      }
      return null;
    } catch {
      return null;
    }
  }

  // Raw invite code like "unblock" or "83RwyyW2"
  if (/^[a-zA-Z0-9_-]{2,40}$/.test(trimmed) && !trimmed.includes('..')) {
    return {
      normalizedUrl: `https://discord.gg/${trimmed}`,
      kind: 'invite',
      inviteCode: trimmed,
    };
  }

  return null;
}

async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      const remaining = maxBytes - total;
      if (value.byteLength > remaining) {
        chunks.push(value.subarray(0, remaining));
        total += remaining;
        await reader.cancel().catch(() => {});
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } catch {
    // partial read ok
  }

  return new TextDecoder('utf-8', { fatal: false }).decode(Buffer.concat(chunks));
}

async function safeFetchText(
  initialUrl: string,
  options?: { timeoutMs?: number; headers?: Record<string, string> },
): Promise<{ status: number; finalUrl: string; text: string } | null> {
  let currentUrl = initialUrl;
  const timeoutMs = options?.timeoutMs ?? FETCH_TIMEOUT_MS;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let safeUrl: URL;
    try {
      safeUrl = await assertSafePublicUrl(currentUrl);
    } catch {
      return null;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(safeUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          Accept: 'text/html,application/json,text/plain,*/*;q=0.8',
          ...(options?.headers ?? {}),
        },
        signal: controller.signal,
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        clearTimeout(timer);
        if (!location) return null;
        currentUrl = new URL(location, safeUrl).toString();
        continue;
      }

      const text = await readBoundedText(response, MAX_BODY_BYTES);
      clearTimeout(timer);
      return {
        status: response.status,
        finalUrl: safeUrl.toString(),
        text,
      };
    } catch {
      clearTimeout(timer);
      return null;
    }
  }

  return null;
}

async function discordApiFetch<T>(
  path: string,
  authHeader?: string,
): Promise<{ status: number; data: T | null }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const headers: Record<string, string> = {
      'User-Agent': 'SecurlyLinkInspector/1.0',
      Accept: 'application/json',
    };
    if (authHeader) {
      headers.Authorization = authHeader;
    }
    const res = await fetch(`${DISCORD_API_BASE}${path}`, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });
    if (!res.ok) {
      return { status: res.status, data: null };
    }
    const data = (await res.json()) as T;
    return { status: res.status, data };
  } catch {
    return { status: 0, data: null };
  } finally {
    clearTimeout(timer);
  }
}

interface DiscoveredLinkEntry {
  url: string;
  host: string;
  label: string;
  sources: Set<string>;
}

function normalizeExtractedUrl(raw: string): { url: string; host: string } | null {
  let cleaned = raw.trim().replace(/^[<("'`\[]+/, '').replace(/[>)"'`,.;:\]!?\\]+$/g, '');
  if (!cleaned) return null;
  if (/^git\+/i.test(cleaned)) cleaned = cleaned.slice(4);
  if (!/^https?:\/\//i.test(cleaned)) return null;

  let parsed: URL;
  try {
    parsed = new URL(cleaned);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  const host = parsed.hostname.toLowerCase();
  if (!host || !host.includes('.') || SKIP_HOSTS.has(host)) return null;
  if (SKIP_URL_RE.test(parsed.toString())) return null;
  if (STATIC_ASSET_EXT_RE.test(parsed.pathname)) return null;

  parsed.hash = '';
  return { url: parsed.toString(), host };
}

function extractUrlsFromText(text: string): Array<{ url: string; host: string; label: string }> {
  if (!text) return [];
  const results = new Map<string, { url: string; host: string; label: string }>();

  const push = (rawUrl: string, label: string) => {
    const norm = normalizeExtractedUrl(rawUrl);
    if (!norm) return;
    if (!results.has(norm.url)) {
      results.set(norm.url, {
        url: norm.url,
        host: norm.host,
        label: label.replace(/\s+/g, ' ').trim().slice(0, 80),
      });
    }
  };

  for (const m of text.matchAll(/\[([^\]\n]{1,80})\]\((https?:\/\/[^\s)<>]+)\)/gi)) {
    if (m[2]) push(m[2], m[1] ?? '');
  }

  for (const m of text.matchAll(/https?:\/\/[^\s<>"'`()\[\]{}|\\^]+/gi)) {
    if (m[0]) push(m[0], '');
  }

  return [...results.values()];
}

function addDiscoveredLink(
  map: Map<string, DiscoveredLinkEntry>,
  rawUrl: string,
  sourceTag: string,
  hintLabel = '',
) {
  const norm = normalizeExtractedUrl(rawUrl);
  if (!norm) return;

  const existing = map.get(norm.url);
  if (existing) {
    existing.sources.add(sourceTag);
    if (!existing.label && hintLabel) {
      existing.label = hintLabel.trim().slice(0, 80);
    }
    return;
  }

  if (map.size >= MAX_TOTAL_LINKS * 2) return;
  map.set(norm.url, {
    url: norm.url,
    host: norm.host,
    label: hintLabel.trim().slice(0, 80),
    sources: new Set([sourceTag]),
  });
}

interface DiscordInviteApi {
  code?: string;
  approximate_member_count?: number;
  channel?: { id?: string; name?: string } | null;
  guild?: {
    id?: string;
    name?: string;
    description?: string | null;
    icon?: string | null;
    vanity_url_code?: string | null;
    welcome_screen?: {
      description?: string | null;
      welcome_channels?: Array<{ channel_id?: string; description?: string }>;
    } | null;
  } | null;
}

interface DiscordWidgetApi {
  id?: string;
  name?: string;
  instant_invite?: string | null;
  channels?: Array<{ id?: string; name?: string }>;
  members?: Array<{ username?: string; game?: { name?: string } }>;
}

interface DiscordChannelApi {
  id: string;
  name?: string;
  type: number;
  topic?: string | null;
  position?: number;
}

interface DiscordMessageApi {
  id: string;
  content?: string;
  embeds?: Array<{
    title?: string;
    url?: string;
    description?: string;
    author?: { url?: string; name?: string };
    footer?: { text?: string };
    fields?: Array<{ name?: string; value?: string }>;
  }>;
  components?: Array<{
    components?: Array<{ url?: string; label?: string }>;
  }>;
}

const PRIORITY_CHANNEL_RE =
  /(?:link|mirror|proxy|proxies|url|site|website|game|deploy|announcement|notice|welcome|info|rule|resource|unblock|update|release)/i;

function isCompanionHubHost(host: string): boolean {
  const lower = host.toLowerCase();
  return (
    lower === 'linktr.ee' ||
    lower === 'guns.lol' ||
    lower === 'beacons.ai' ||
    lower.endsWith('.carrd.co') ||
    lower.endsWith('.gitbook.io') ||
    lower === 'rentry.co' ||
    lower === 'rentry.org' ||
    lower === 'pastebin.com' ||
    lower === 'docs.google.com' ||
    lower === 'sites.google.com'
  );
}

async function crawlCompanionPage(
  url: string,
  sourceTag: string,
  discovered: Map<string, DiscoveredLinkEntry>,
) {
  const res = await safeFetchText(url, { timeoutMs: RAW_TIMEOUT_MS });
  if (!res || res.status >= 400 || !res.text) return;

  const isHtml = /<html|<body|<a\s+/i.test(res.text.slice(0, 1500));
  if (isHtml) {
    const $ = cheerio.load(res.text);
    $('a[href]').each((_, el) => {
      const href = $(el).attr('href')?.trim();
      if (!href || !/^https?:\/\//i.test(href)) return;
      const text = $(el).text().replace(/\s+/g, ' ').trim();
      addDiscoveredLink(discovered, href, sourceTag, text);
    });
    const bodyText = $('body').text();
    for (const u of extractUrlsFromText(bodyText)) {
      addDiscoveredLink(discovered, u.url, sourceTag, u.label);
    }
  } else {
    for (const u of extractUrlsFromText(res.text)) {
      addDiscoveredLink(discovered, u.url, sourceTag, u.label);
    }
  }
}

async function crawlGitHubRepoLinks(
  fullName: string,
  discovered: Map<string, DiscoveredLinkEntry>,
) {
  const [owner, repo] = fullName.split('/');
  if (!owner || !repo) return;
  const tag = `GitHub: ${fullName}`;

  const apiMeta = await safeFetchText(`https://api.github.com/repos/${owner}/${repo}`, {
    timeoutMs: RAW_TIMEOUT_MS,
    headers: { Accept: 'application/vnd.github+json' },
  });
  let branch = 'main';
  if (apiMeta && apiMeta.status === 200) {
    try {
      const j = JSON.parse(apiMeta.text) as {
        homepage?: string;
        description?: string;
        default_branch?: string;
      };
      if (j.default_branch) branch = j.default_branch;
      if (j.homepage) addDiscoveredLink(discovered, j.homepage, tag, repo);
      if (j.description) {
        for (const u of extractUrlsFromText(j.description)) {
          addDiscoveredLink(discovered, u.url, tag, u.label);
        }
      }
    } catch {
      // ignore
    }
  }

  const candidateFiles = ['README.md', 'LINKS.md', 'MIRRORS.md', 'links.txt', 'mirrors.txt'];
  await Promise.all(
    candidateFiles.map(async (file) => {
      const raw = await safeFetchText(
        `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${file}`,
        { timeoutMs: RAW_TIMEOUT_MS },
      );
      if (!raw || raw.status !== 200 || !raw.text) return;
      for (const u of extractUrlsFromText(raw.text)) {
        addDiscoveredLink(discovered, u.url, tag, u.label);
      }
    }),
  );
}

async function runPublicDiscordDiscovery(params: {
  target: ParsedDiscordTarget;
  guildId?: string;
  guildName: string;
  inviteCode?: string;
  discovered: Map<string, DiscoveredLinkEntry>;
  onSourceActivity: (label: string) => void;
}) {
  const { target, guildId, guildName, inviteCode, discovered, onSourceActivity } = params;
  const companionUrls = new Set<string>();
  const githubRepos = new Set<string>();

  for (const entry of discovered.values()) {
    if (entry.host === 'github.com') {
      const segs = new URL(entry.url).pathname.split('/').filter(Boolean);
      if (segs.length >= 2) githubRepos.add(`${segs[0]}/${segs[1]}`);
    } else if (isCompanionHubHost(entry.host)) {
      companionUrls.add(entry.url);
    }
  }

  const searchTasks: Array<Promise<void>> = [];

  // 1. Public Discord directory pages (Top.gg / Discadia)
  if (guildId) {
    searchTasks.push(
      (async () => {
        const res = await safeFetchText(`https://top.gg/servers/${guildId}`, {
          timeoutMs: RAW_TIMEOUT_MS,
        });
        if (res && res.status === 200 && res.text) {
          onSourceActivity('Top.gg Directory');
          const $ = cheerio.load(res.text);
          $('a[href^="http"]').each((_, el) => {
            const href = $(el).attr('href')?.trim();
            if (!href) return;
            if (/top\.gg/i.test(href)) return;
            const txt = $(el).text().replace(/\s+/g, ' ').trim();
            addDiscoveredLink(discovered, href, 'Top.gg Listing', txt);
          });
          for (const u of extractUrlsFromText($('body').text())) {
            addDiscoveredLink(discovered, u.url, 'Top.gg Listing', u.label);
          }
        }
      })(),
    );
  }

  // 2. Search GitHub repositories referencing the invite code or server name
  const ghQueries: string[] = [];
  if (inviteCode) ghQueries.push(inviteCode);
  if (guildName && guildName !== 'Discord Server') ghQueries.push(`${guildName} links`);

  for (const q of ghQueries.slice(0, 2)) {
    searchTasks.push(
      (async () => {
        const res = await safeFetchText(
          `https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&per_page=6`,
          {
            timeoutMs: FETCH_TIMEOUT_MS,
            headers: { Accept: 'application/vnd.github+json' },
          },
        );
        if (!res || res.status !== 200) return;
        try {
          const parsed = JSON.parse(res.text) as {
            items?: Array<{
              full_name?: string;
              description?: string | null;
              homepage?: string | null;
            }>;
          };
          for (const item of parsed.items ?? []) {
            if (!item.full_name) continue;
            const blob = `${item.full_name} ${item.description || ''} ${item.homepage || ''}`.toLowerCase();
            const matchesCode = inviteCode ? blob.includes(inviteCode.toLowerCase()) : false;
            const matchesName =
              guildName && guildName !== 'Discord Server'
                ? blob.includes(guildName.toLowerCase())
                : false;
            if (matchesCode || matchesName) {
              githubRepos.add(item.full_name);
            }
          }
        } catch {
          // ignore
        }
      })(),
    );
  }

  // 3. Bing RSS & Web Search for Discord invite references + linked hubs/sites
  const bingQueries: string[] = [];
  if (inviteCode) {
    bingQueries.push(`"discord.gg/${inviteCode}"`);
    bingQueries.push(`"discord.com/invite/${inviteCode}"`);
  }
  if (guildName && guildName !== 'Discord Server') {
    bingQueries.push(`"${guildName}" discord links OR mirrors OR proxy`);
  } else if (target.guildId) {
    bingQueries.push(`"${target.guildId}" discord`);
  }

  for (const bq of bingQueries.slice(0, 3)) {
    searchTasks.push(
      (async () => {
        const res = await safeFetchText(
          `https://www.bing.com/search?format=rss&count=12&q=${encodeURIComponent(bq)}`,
          { timeoutMs: RAW_TIMEOUT_MS },
        );
        if (!res || res.status !== 200 || !res.text) return;
        onSourceActivity('Web Search References');
        const $ = cheerio.load(res.text, { xmlMode: true });
        $('item').each((_, el) => {
          const link = $(el).find('link').text().trim();
          const desc = $(el).find('description').text().trim();
          const title = $(el).find('title').text().trim();
          if (link) {
            const norm = normalizeExtractedUrl(link);
            if (norm) {
              if (norm.host === 'github.com') {
                const segs = new URL(norm.url).pathname.split('/').filter(Boolean);
                if (segs.length >= 2) githubRepos.add(`${segs[0]}/${segs[1]}`);
              } else {
                addDiscoveredLink(discovered, norm.url, 'Web Reference', title);
                if (isCompanionHubHost(norm.host)) companionUrls.add(norm.url);
              }
            }
          }
          for (const u of extractUrlsFromText(desc)) {
            addDiscoveredLink(discovered, u.url, 'Web Reference', u.label);
            if (isCompanionHubHost(u.host)) companionUrls.add(u.url);
          }
        });
      })(),
    );
  }

  await Promise.all(searchTasks);

  // Crawl discovered GitHub repos & companion link hubs
  const crawlTasks: Array<Promise<void>> = [];
  for (const fullName of [...githubRepos].slice(0, 5)) {
    onSourceActivity(`GitHub (${fullName})`);
    crawlTasks.push(crawlGitHubRepoLinks(fullName, discovered));
  }
  for (const hubUrl of [...companionUrls].slice(0, 5)) {
    let hubHost = 'Companion Hub';
    try {
      hubHost = new URL(hubUrl).hostname;
    } catch {
      // ignore
    }
    onSourceActivity(hubHost);
    crawlTasks.push(crawlCompanionPage(hubUrl, `Hub: ${hubHost}`, discovered));
  }
  await Promise.all(crawlTasks);
}

export async function runDiscordServerScan(params: {
  input: string;
  token?: string;
  useremail?: string;
  extensionId?: string;
}): Promise<DiscordServerScanResponse> {
  const target = parseDiscordInput(params.input);
  if (!target) {
    throw new Error(
      'Please enter a valid Discord invite link (discord.gg/...), server/channel URL (discord.com/channels/...), or Server ID.',
    );
  }

  const useremail = params.useremail?.trim() || DEFAULT_SECURLY_EMAIL;
  const extensionId = params.extensionId?.trim() || DEFAULT_EXTENSION_ID;
  const rawToken = params.token?.trim() || '';
  const discovered = new Map<string, DiscoveredLinkEntry>();

  let guildId = target.guildId;
  let guildName = 'Discord Server';
  let guildDescription: string | null = null;
  let guildIconUrl: string | null = null;
  let memberCount: number | null = null;
  let inviteCode = target.inviteCode;

  // Step 1: Resolve invite metadata if we have an invite code
  if (inviteCode) {
    const inv = await discordApiFetch<DiscordInviteApi>(
      `/invites/${encodeURIComponent(inviteCode)}?with_counts=true&with_expiration=true`,
    );
    if (inv.data?.guild) {
      const g = inv.data.guild;
      guildId = g.id || guildId;
      guildName = g.name || guildName;
      guildDescription = g.description ?? null;
      memberCount =
        typeof inv.data.approximate_member_count === 'number'
          ? inv.data.approximate_member_count
          : null;
      if (g.id && g.icon) {
        guildIconUrl = `https://cdn.discordapp.com/icons/${g.id}/${g.icon}.png?size=128`;
      }
      if (g.vanity_url_code && !inviteCode) {
        inviteCode = g.vanity_url_code;
      }

      if (guildDescription) {
        for (const u of extractUrlsFromText(guildDescription)) {
          addDiscoveredLink(discovered, u.url, 'Server Description', u.label);
        }
      }
      if (g.welcome_screen?.description) {
        for (const u of extractUrlsFromText(g.welcome_screen.description)) {
          addDiscoveredLink(discovered, u.url, 'Welcome Screen', u.label);
        }
      }
      for (const wc of g.welcome_screen?.welcome_channels ?? []) {
        if (wc.description) {
          for (const u of extractUrlsFromText(wc.description)) {
            addDiscoveredLink(discovered, u.url, 'Welcome Screen', u.label);
          }
        }
      }
    }
  }

  // Step 2: Check Server Widget (publicly accessible when enabled on guild)
  if (guildId) {
    const widget = await discordApiFetch<DiscordWidgetApi>(`/guilds/${guildId}/widget.json`);
    if (widget.data) {
      if (widget.data.name && guildName === 'Discord Server') {
        guildName = widget.data.name;
      }
      if (widget.data.instant_invite) {
        const invMatch = widget.data.instant_invite.match(/discord\.(?:gg|com\/invite)\/([a-zA-Z0-9_-]+)/i);
        if (invMatch?.[1] && !inviteCode) inviteCode = invMatch[1];
      }
      for (const ch of widget.data.channels ?? []) {
        if (ch.name) {
          for (const u of extractUrlsFromText(ch.name)) {
            addDiscoveredLink(discovered, u.url, `#${ch.name}`, u.label);
          }
        }
      }
      for (const mem of widget.data.members ?? []) {
        if (mem.username) {
          for (const u of extractUrlsFromText(mem.username)) {
            addDiscoveredLink(discovered, u.url, 'Server Widget', u.label);
          }
        }
        if (mem.game?.name) {
          for (const u of extractUrlsFromText(mem.game.name)) {
            addDiscoveredLink(discovered, u.url, 'Server Widget', u.label);
          }
        }
      }
    }
  }

  let channelsScanned = 0;
  let messagesScanned = 0;
  let usedToken = false;
  let scanNote: string | null = null;

  // Step 3: If user supplied a Discord token, walk channels + messages directly inside the server
  if (rawToken && guildId) {
    const authCandidates = rawToken.startsWith('Bot ')
      ? [rawToken]
      : [`Bot ${rawToken}`, rawToken];

    let workingAuth: string | null = null;
    let channels: DiscordChannelApi[] = [];

    for (const candidateAuth of authCandidates) {
      const chRes = await discordApiFetch<DiscordChannelApi[]>(
        `/guilds/${guildId}/channels`,
        candidateAuth,
      );
      if (chRes.data && Array.isArray(chRes.data)) {
        workingAuth = candidateAuth;
        channels = chRes.data;
        break;
      }
    }

    if (workingAuth) {
      usedToken = true;
      // Fetch guild metadata if we didn't have an invite
      if (guildName === 'Discord Server') {
        const gMeta = await discordApiFetch<{
          name?: string;
          description?: string | null;
          icon?: string | null;
          approximate_member_count?: number;
        }>(`/guilds/${guildId}?with_counts=true`, workingAuth);
        if (gMeta.data) {
          guildName = gMeta.data.name || guildName;
          guildDescription = gMeta.data.description ?? guildDescription;
          if (gMeta.data.icon) {
            guildIconUrl = `https://cdn.discordapp.com/icons/${guildId}/${gMeta.data.icon}.png?size=128`;
          }
          if (typeof gMeta.data.approximate_member_count === 'number') {
            memberCount = gMeta.data.approximate_member_count;
          }
          if (guildDescription) {
            for (const u of extractUrlsFromText(guildDescription)) {
              addDiscoveredLink(discovered, u.url, 'Server Description', u.label);
            }
          }
        }
      }

      // Include active threads too
      const activeThreads = await discordApiFetch<{ threads?: DiscordChannelApi[] }>(
        `/guilds/${guildId}/threads/active`,
        workingAuth,
      );
      if (activeThreads.data?.threads) {
        channels.push(...activeThreads.data.threads);
      }

      // Readable text/announcement/thread channels (0=text, 5=announcement, 10/11/12=threads)
      const textChannels = channels.filter((c) =>
        c.type === 0 || c.type === 5 || c.type === 10 || c.type === 11 || c.type === 12,
      );

      // Extract URLs from all channel topics
      for (const ch of textChannels) {
        if (ch.topic) {
          const chTag = `#${ch.name || ch.id}`;
          for (const u of extractUrlsFromText(ch.topic)) {
            addDiscoveredLink(discovered, u.url, chTag, u.label);
          }
        }
      }

      // Sort priority channels first (or targeted channelId first)
      textChannels.sort((a, b) => {
        if (target.channelId) {
          if (a.id === target.channelId) return -1;
          if (b.id === target.channelId) return 1;
        }
        const aPrio = PRIORITY_CHANNEL_RE.test(a.name || '') ? 1 : 0;
        const bPrio = PRIORITY_CHANNEL_RE.test(b.name || '') ? 1 : 0;
        if (aPrio !== bPrio) return bPrio - aPrio;
        return (a.position ?? 999) - (b.position ?? 999);
      });

      const deadline = Date.now() + SCAN_DEADLINE_MS;
      const targets = textChannels.slice(0, MAX_CHANNELS_TO_SCAN);

      // Scan channels in small parallel batches of 4 within deadline
      for (let i = 0; i < targets.length; i += 4) {
        if (Date.now() > deadline) break;
        const batch = targets.slice(i, i + 4);
        await Promise.all(
          batch.map(async (ch) => {
            const chTag = `#${ch.name || ch.id}`;
            let beforeId: string | undefined;
            let gotAny = false;

            for (let page = 0; page < MAX_PAGES_PER_CHANNEL; page++) {
              if (Date.now() > deadline) break;
              const qs = beforeId ? `?limit=100&before=${encodeURIComponent(beforeId)}` : '?limit=100';
              const msgRes = await discordApiFetch<DiscordMessageApi[]>(
                `/channels/${ch.id}/messages${qs}`,
                workingAuth!,
              );
              if (!msgRes.data || !Array.isArray(msgRes.data) || msgRes.data.length === 0) {
                break;
              }

              gotAny = true;
              messagesScanned += msgRes.data.length;
              for (const msg of msgRes.data) {
                if (msg.content) {
                  for (const u of extractUrlsFromText(msg.content)) {
                    addDiscoveredLink(discovered, u.url, chTag, u.label);
                  }
                }
                for (const emb of msg.embeds ?? []) {
                  if (emb.url) addDiscoveredLink(discovered, emb.url, chTag, emb.title || '');
                  if (emb.author?.url) {
                    addDiscoveredLink(discovered, emb.author.url, chTag, emb.author.name || '');
                  }
                  if (emb.description) {
                    for (const u of extractUrlsFromText(emb.description)) {
                      addDiscoveredLink(discovered, u.url, chTag, u.label || emb.title || '');
                    }
                  }
                  if (emb.footer?.text) {
                    for (const u of extractUrlsFromText(emb.footer.text)) {
                      addDiscoveredLink(discovered, u.url, chTag, u.label);
                    }
                  }
                  for (const field of emb.fields ?? []) {
                    const combined = `${field.name || ''} ${field.value || ''}`;
                    for (const u of extractUrlsFromText(combined)) {
                      addDiscoveredLink(discovered, u.url, chTag, field.name || u.label);
                    }
                  }
                }
                for (const row of msg.components ?? []) {
                  for (const comp of row.components ?? []) {
                    if (comp.url) addDiscoveredLink(discovered, comp.url, chTag, comp.label || '');
                  }
                }
              }

              if (msgRes.data.length < 100) break;
              beforeId = msgRes.data[msgRes.data.length - 1]?.id;
              if (!beforeId) break;
            }

            if (gotAny) channelsScanned++;
          }),
        );
      }
    } else {
      scanNote =
        'Discord rejected that token for reading server channels, so public invite, widget, linked GitHub repos, and companion hubs were scanned instead.';
    }
  }

  // Step 4: Public Discovery across linked websites, directories, GitHub & web references
  const publicSources = new Set<string>();
  await runPublicDiscordDiscovery({
    target,
    guildId,
    guildName,
    inviteCode,
    discovered,
    onSourceActivity: (lbl) => publicSources.add(lbl),
  });

  if (!usedToken && !scanNote) {
    scanNote =
      'Discord blocks reading private server channel messages without a bot/member token, so public invite metadata, server widgets, linked companion hubs, and associated GitHub repos were scanned. Add an optional Discord Token to read inside all server channels directly.';
  }

  // Step 5: Check all discovered links against Securly
  const entries = [...discovered.values()].slice(0, MAX_TOTAL_LINKS);
  const checkedResults: CheckedLinkResult[] = new Array(entries.length);

  let cursor = 0;
  async function worker() {
    while (true) {
      const idx = cursor++;
      if (idx >= entries.length) break;
      const entry = entries[idx]!;
      const sourceTags = [...entry.sources].slice(0, 2).join(', ');
      const providerLabel = detectHostProviderLabel(entry.url);
      const label = entry.label ? `${sourceTags} · ${entry.label}` : sourceTags;

      try {
        const securly = await checkSecurlyFilter({
          useremail,
          host: entry.host,
          url: entry.url,
          extensionId,
        });
        const cat = categorizeLink({
          url: entry.url,
          host: entry.host,
          label: entry.label,
          securlyCategories: securly.categories,
        });

        checkedResults[idx] = {
          id: `discord-${idx}-${entry.host}`,
          input: entry.url,
          url: entry.url,
          host: entry.host,
          label,
          status: securly.status,
          bucket: cat.bucket,
          bucketReason: `${sourceTags} · ${providerLabel}`,
          securlyCategories: securly.categories,
          detail: securly.detail,
          matched: securly.matched,
          raw: securly.raw,
          checkedAt: new Date().toISOString(),
        };
      } catch {
        const cat = categorizeLink({
          url: entry.url,
          host: entry.host,
          label: entry.label,
        });
        checkedResults[idx] = {
          id: `discord-${idx}-${entry.host}`,
          input: entry.url,
          url: entry.url,
          host: entry.host,
          label,
          status: 'unknown',
          bucket: cat.bucket,
          bucketReason: `${sourceTags} · ${providerLabel}`,
          securlyCategories: [],
          detail: 'Unable to check with Securly broker',
          matched: [],
          raw: {
            decision: 'ERROR',
            clusterUrl: null,
            extensionId,
            extensionVersion: null,
            policyId: '-1',
            categoryId: '-1',
            bitLabels: [],
            rawResponse: 'ERROR',
            cacheable: false,
          },
          checkedAt: new Date().toISOString(),
        };
      }
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(SECURLY_CONCURRENCY, Math.max(1, entries.length)) }, () =>
      worker(),
    ),
  );

  // Build channel/source summary counts
  const channelCounts = new Map<string, { linksCount: number; unblockedCount: number }>();
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    const checked = checkedResults[i];
    const isUnblocked = checked?.status === 'allowed';
    for (const src of entry.sources) {
      const existing = channelCounts.get(src) ?? { linksCount: 0, unblockedCount: 0 };
      existing.linksCount++;
      if (isUnblocked) existing.unblockedCount++;
      channelCounts.set(src, existing);
    }
  }

  const channelsSummary: DiscordChannelSummary[] = [...channelCounts.entries()]
    .map(([channelName, counts]) => ({
      channelName,
      linksCount: counts.linksCount,
      unblockedCount: counts.unblockedCount,
    }))
    .sort((a, b) => b.linksCount - a.linksCount);

  const statusOrder: Record<CheckedLinkResult['status'], number> = {
    allowed: 0,
    warned: 1,
    unknown: 2,
    blocked: 3,
  };
  checkedResults.sort((a, b) => statusOrder[a.status] - statusOrder[b.status]);

  const unblockedCount = checkedResults.filter((r) => r.status === 'allowed').length;
  const blockedCount = checkedResults.filter(
    (r) => r.status === 'blocked' || r.status === 'warned',
  ).length;

  return {
    discordUrl: target.normalizedUrl,
    inviteCode,
    guildId,
    guildName,
    guildDescription,
    guildIconUrl,
    memberCount,
    usedToken,
    scanMode: usedToken ? 'token_api' : 'public_discovery',
    channelsScanned: usedToken ? channelsScanned : publicSources.size,
    messagesScanned,
    totalLinks: checkedResults.length,
    unblockedCount,
    blockedCount,
    channelsSummary,
    results: checkedResults,
    note: scanNote,
    useremail,
    extensionId,
  };
}
