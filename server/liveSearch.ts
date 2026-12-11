import * as cheerio from 'cheerio';
import type {
  CheckedLinkResult,
  HostProviderFilter,
  LiveSearchFocus,
  LiveSearchResponse,
} from '../src/types.ts';
import {
  detectHostProviderLabel,
  formatHostProvidersLabel,
  getSelectedSearchDomains,
  matchesHostProviders,
  normalizeHostProviderList,
} from '../src/constants/providers.ts';
import { categorizeLink } from './categorizer.ts';
import { assertSafePublicUrl } from './extractor.ts';
import {
  DEFAULT_EXTENSION_ID,
  DEFAULT_SECURLY_EMAIL,
  checkSecurlyFilter,
} from './securly.ts';

const FETCH_TIMEOUT_MS = 6500;
const PROBE_TIMEOUT_MS = 4000;
const MAX_HTML_BYTES = 1_500_000;
const MAX_PROBE_BYTES = 512_000;
const MAX_REDIRECTS = 4;
const SECURlY_CONCURRENCY = 12;
const TARGET_RESULTS = 12;
const MAX_CANDIDATES_TO_CHECK = 85;
const MAX_README_TO_CRAWL = 8;
const TOTAL_TIME_BUDGET_MS = 20000;

const IGNORED_EXTENSIONS =
  /\.(css|js|mjs|cjs|png|jpe?g|gif|svg|webp|ico|woff2?|ttf|eot|otf|map|xml|json|pdf|docx?|xlsx?|pptx?|zip|tar|gz|mp3|mp4|wav|exe|dmg|apk)(\?|#|$)/i;

const NOISE_HOSTS = new Set([
  'bing.com',
  'www.bing.com',
  'google.com',
  'www.google.com',
  'docs.google.com',
  'accounts.google.com',
  'support.google.com',
  'chrome.google.com',
  'chromewebstore.google.com',
  'play.google.com',
  'duckduckgo.com',
  'search.yahoo.com',
  'github.com',
  'gist.github.com',
  'raw.githubusercontent.com',
  'api.github.com',
  'gitlab.com',
  'bitbucket.org',
  'sourceforge.net',
  'npmjs.com',
  'www.npmjs.com',
  'classic.yarnpkg.com',
  'pypi.org',
  'stackoverflow.com',
  'stackexchange.com',
  'reddit.com',
  'www.reddit.com',
  'quora.com',
  'www.quora.com',
  'en.wikipedia.org',
  'wikipedia.org',
  'wikimedia.org',
  'britannica.com',
  'www.britannica.com',
  'imdb.com',
  'www.imdb.com',
  'wikihow.com',
  'www.wikihow.com',
  'youtube.com',
  'www.youtube.com',
  'youtu.be',
  'tiktok.com',
  'www.tiktok.com',
  'instagram.com',
  'www.instagram.com',
  'facebook.com',
  'www.facebook.com',
  'twitter.com',
  'x.com',
  'discord.com',
  'discord.gg',
  't.me',
  'telegram.me',
  'amazon.com',
  'www.amazon.com',
  'ebay.com',
  'www.ebay.com',
  'apple.com',
  'apps.apple.com',
  'microsoft.com',
  'www.microsoft.com',
  'store.steampowered.com',
  'steampowered.com',
  'w3.org',
  'www.w3.org',
  'schema.org',
  'shields.io',
  'img.shields.io',
  'badgen.net',
  'patreon.com',
  'ko-fi.com',
  'buymeacoffee.com',
  'cloudflare.com',
  'developers.cloudflare.com',
  'vercel.com',
  'netlify.com',
  'heroku.com',
  'render.com',
  'railway.app',
  'replit.com',
  'glitch.com',
  'codepen.io',
  'medium.com',
  'linkedin.com',
  'www.linkedin.com',
  'pinterest.com',
  'www.pinterest.com',
  'moviesanywhere.com',
  'ghostarchive.org',
  'web.archive.org',
  'openai.com',
  'chat.openai.com',
  'chatgpt.com',
  'claude.ai',
  'anthropic.com',
  'perplexity.ai',
  'www.perplexity.ai',
  'character.ai',
  'janitorai.com',
  'huggingface.co',
  'gemini.google.com',
  'deepseek.com',
  'chat.deepseek.com',
  'copilot.microsoft.com',
  'poe.com',
  'nordvpn.com',
  'expressvpn.com',
  'surfshark.com',
  'protonvpn.com',
  'cyberghostvpn.com',
  'nordpass.com',
]);

const AI_NOISE_RE =
  /\b(openai|chatgpt|claude|anthropic|perplexity|character\.ai|huggingface|gemini|deepseek|copilot)\b/i;

const PROXY_CLASH_NOISE_RE =
  /\b(portswigger|burp|invisible-proxy|proxy-pattern|reverse-proxy|forward-proxy|haproxy|nginx|envoy|squid-cache)\b/i;

const GITHUB_PAGES_SHUTDOWN_TEXT_RE =
  /there isn\x27t a GitHub Pages site here\.|Site not found|For root URLs (like http:\/\/example.com\/), you must provide an index\.html file/i;

const GITHUB_PAGES_404_PATH_RE = /\/404\.html$/i;

const BING_GAME_QUERY_POOL = [
  'unblocked games github.io',
  'ubg games github.io',
  'html5 unblocked games github.io',
  'slope unblocked github.io',
  'retro bowl unblocked github.io',
  '3kh0 games github.io',
  'selenite unblocked games github.io',
  'unblocked games 66 ez github.io',
  'unblocked games pod github.io',
  'unblocked games premium github.io',
];

const BING_PROXY_QUERY_POOL = [
  'ultraviolet proxy github.io',
  'rammerhead proxy github.io',
  'interstellar proxy github.io',
  'shuttle proxy github.io',
  'nebula proxy github.io',
  'web proxy unblocker github.io',
  'scramjet proxy github.io',
  'unblocked web proxy github.io',
  'algebra proxy github.io',
];

const BING_ALL_QUERY_POOL = [
  'unblocked games github.io',
  'ultraviolet proxy github.io',
  'ubg github.io',
  'rammerhead github.io',
  'interstellar proxy github.io',
  'retro bowl unblocked github.io',
  '3kh0 games github.io',
  'shuttle proxy github.io',
  'selenite games github.io',
  'unblocked games 66 ez github.io',
];

const GITHUB_IO_GAME_GH_POOL = [
  'unblocked games github.io',
  'ubg github.io',
  '"github.io" "unblocked"',
  'html5 browser games github.io',
];

const GITHUB_IO_PROXY_GH_POOL = [
  'github.io proxy',
  'github.io unblocker',
  'ultraviolet proxy github.io',
  'rammerhead github.io',
];

const GITHUB_TOPIC_GAME_POOL = ['html5-games', 'browser-games'];
const GITHUB_TOPIC_PROXY_POOL = ['ultraviolet-proxy', 'web-proxy', 'rammerhead', 'unblocker'];

const HUB_OR_ARTICLE_HOST_RE =
  /(pushtolearn|symbaloo|wikihow|github\.io|sites\.google\.com|itch\.io|netlify\.app|vercel\.app|pages\.dev|weebly\.com|wixsite\.com|blogspot\.com|wordpress\.com|unblocked|proxy|rammerhead|ultraviolet|interstellar|nebula|selenite|hoodamath)/i;

interface SearchCandidate {
  url: string;
  host: string;
  label: string;
  source: string;
}

function decodeBingRedirectUrl(rawHref: string): string {
  try {
    const parsed = new URL(rawHref);
    if (
      (parsed.hostname === 'www.bing.com' || parsed.hostname === 'bing.com') &&
      parsed.pathname.startsWith('/ck/a')
    ) {
      const encoded = parsed.searchParams.get('u');
      if (encoded && encoded.startsWith('a1') && encoded.length > 2) {
        const decoded = Buffer.from(encoded.slice(2), 'base64url').toString('utf8');
        if (/^https?:\/\//i.test(decoded)) {
          return decoded;
        }
      }
    }
  } catch {
    // keep raw href
  }
  return rawHref;
}

function normalizeCandidate(
  rawUrl: string,
  allowAi: boolean,
  allowProxyInfraNoise: boolean,
): { url: string; host: string; exactKey: string } | null {
  const cleaned = decodeBingRedirectUrl(rawUrl.trim().replace(/[),.;'">\]]+$/g, ''));
  if (!/^https?:\/\//i.test(cleaned)) return null;

  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const rawHost = parsed.hostname.toLowerCase();
    if (!host || !host.includes('.')) return null;
    if (NOISE_HOSTS.has(rawHost) || NOISE_HOSTS.has(host)) return null;
    if (
      rawHost.endsWith('.github.com') ||
      rawHost.endsWith('.githubusercontent.com') ||
      rawHost.endsWith('.wikipedia.org') ||
      rawHost.endsWith('.google.com')
    ) {
      return null;
    }
    if (IGNORED_EXTENSIONS.test(parsed.pathname)) return null;
    if (!allowAi && AI_NOISE_RE.test(cleaned)) return null;
    if (!allowProxyInfraNoise && PROXY_CLASH_NOISE_RE.test(cleaned)) return null;

    parsed.hash = '';
    const cleanedPath = parsed.pathname.replace(/\/index(?:\.html?)?$/i, '').replace(/\/$/, '');
    const keepPath =
      cleanedPath && cleanedPath !== '/' && cleanedPath.length <= 80
        ? cleanedPath
        : '';
    const canonicalUrl = keepPath ? `${parsed.origin}${keepPath}` : parsed.origin;
    return {
      url: canonicalUrl,
      host: rawHost,
      exactKey: canonicalUrl.toLowerCase(),
    };
  } catch {
    return null;
  }
}

function getHostVariants(rawHost: string): string[] {
  const lower = rawHost.toLowerCase();
  const stripped = lower.replace(/^www\./, '');
  return lower === stripped ? [lower] : [lower, stripped];
}

async function fetchPublicText(
  initialUrl: string,
  headers?: Record<string, string>,
): Promise<{ finalUrl: string; body: string } | null> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let safeUrl: URL;
    try {
      safeUrl = await assertSafePublicUrl(currentUrl);
    } catch {
      return null;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    try {
      const response = await fetch(safeUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          'Accept-Language': 'en-US,en;q=0.9',
          ...headers,
        },
        signal: controller.signal,
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) return null;
        currentUrl = new URL(location, safeUrl).toString();
        continue;
      }

      if (!response.ok) return null;

      const contentLength = Number(response.headers.get('content-length') || '0');
      if (contentLength > MAX_HTML_BYTES) return null;

      const buffer = await response.arrayBuffer();
      if (buffer.byteLength > MAX_HTML_BYTES) return null;

      return {
        finalUrl: safeUrl.toString(),
        body: new TextDecoder('utf-8', { fatal: false }).decode(buffer),
      };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  return null;
}

const TRACKING_SCRIPT_RE =
  /(googletagmanager|google-analytics|gtag|clarity\.ms|cloudflareinsights|analytics\.js|plausible\.io|umami)/i;

const UNBUILT_SOURCE_SCRIPT_RE =
  /(?:^|\/)src\/[^?#]+\.(?:jsx|tsx|ts)(?:$|\?|#)/i;

const PLACEHOLDER_PAGE_TEXT_RE =
  /\b(new site|moved to|coming soon|under construction|domain parked|placeholder|hello world)\b/i;

function hasSiteSubstance(html: string): boolean {
  if (!/<(?:html|body|head|div|main|section|canvas)/i.test(html)) {
    return false;
  }

  const $ = cheerio.load(html);

  const extScripts = $('script[src]')
    .toArray()
    .map((el) => ($(el).attr('src') || '').trim())
    .filter((src) => src.length > 0 && !TRACKING_SCRIPT_RE.test(src));

  if (extScripts.some((src) => UNBUILT_SOURCE_SCRIPT_RE.test(src))) {
    return false;
  }

  const extCssHrefs = $('link[rel="stylesheet"]')
    .toArray()
    .map((el) => ($(el).attr('href') || '').trim())
    .filter((href) => href.length > 0);
  const extCss = extCssHrefs.length;

  const inlineCss = $('style')
    .toArray()
    .reduce((acc, el) => acc + ($(el).html() || '').trim().length, 0);

  const inlineJs = $('script:not([src])')
    .toArray()
    .reduce((acc, el) => acc + ($(el).html() || '').trim().length, 0);

  const layoutContainers = $(
    'div, main, section, nav, header, aside, article, table, ul, ol',
  ).length;
  const interactiveControls = $(
    'button, input, select, textarea, canvas, iframe, form, audio, video',
  ).length;
  const mediaCount = $('img, svg').length;
  const anchorCount = $('a').length;
  const visibleText = $('body').text().replace(/\s+/g, ' ').trim();

  if (
    visibleText.length < 300 &&
    PLACEHOLDER_PAGE_TEXT_RE.test(visibleText) &&
    interactiveControls === 0 &&
    layoutContainers < 4
  ) {
    return false;
  }

  const hasJekyllMeta =
    /<meta[^>]+name=["']generator["'][^>]+content=["'][^"']*Jekyll/i.test(html);
  const hasMarkdownBody = $('div.markdown-body').length > 0;
  const hasGithubThemeCss = extCssHrefs.some((h) =>
    /(?:^|\/)(?:assets\/css\/style\.css|stylesheets\/pygment_trac\.css)/i.test(h),
  );
  const hasGithubDownloadBox =
    /Download\s+ZIP\s+File/i.test(visibleText) && /View\s+On\s+GitHub/i.test(visibleText);

  if (
    (hasJekyllMeta || hasMarkdownBody || hasGithubThemeCss || hasGithubDownloadBox) &&
    interactiveControls === 0 &&
    layoutContainers < 20
  ) {
    return false;
  }

  const isBuiltSpa =
    $('#root, #app, #__next').length > 0 &&
    extCss >= 1 &&
    extScripts.length >= 1 &&
    ($('script[type="module"][src]').length > 0 ||
      extScripts.some((s) => /\/(?:assets|chunks|static|_next)\//i.test(s)));
  if (isBuiltSpa) {
    return true;
  }

  if (extCss === 0 && inlineCss < 300) {
    return false;
  }

  if (interactiveControls === 0 && extScripts.length === 0 && inlineJs < 1500) {
    return false;
  }

  if (interactiveControls === 0 && layoutContainers < 8 && inlineJs < 1500) {
    return false;
  }

  if (anchorCount >= 20 && interactiveControls === 0 && layoutContainers < 5) {
    return false;
  }

  let score = 0;
  if (extCss >= 1) score += 3;
  if (extCss >= 2) score += 2;
  if (inlineCss >= 350) score += 2;
  if (inlineCss >= 3000) score += 1;

  if (interactiveControls >= 1) score += 3;
  if (interactiveControls >= 3) score += 3;

  if (layoutContainers >= 6) score += 1;
  if (layoutContainers >= 8) score += 1;
  if (layoutContainers >= 20) score += 2;

  if (extScripts.length >= 1 || inlineJs >= 800) score += 2;
  if (extScripts.length >= 2 || inlineJs >= 2500) score += 2;
  if (extScripts.length >= 1 && inlineJs >= 1500) score += 1;

  if (mediaCount >= 2) score += 1;
  if (mediaCount >= 5) score += 1;

  return score >= 7;
}

type ProbeOutcome = 'ok' | 'shutdown' | 'low_substance' | 'wrong_provider';

async function verifySiteOnlineAndSubstantive(
  initialUrl: string,
  providers: HostProviderFilter[],
): Promise<{ outcome: ProbeOutcome; finalHost: string }> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let safeUrl: URL;
    try {
      safeUrl = await assertSafePublicUrl(currentUrl);
    } catch {
      return { outcome: 'shutdown', finalHost: '' };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);

    try {
      const response = await fetch(safeUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
        },
        signal: controller.signal,
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) return { outcome: 'shutdown', finalHost: safeUrl.hostname.toLowerCase() };
        const resolved = new URL(location, safeUrl);
        if (
          (resolved.hostname.toLowerCase() === 'github.com' ||
            resolved.hostname.toLowerCase() === 'www.github.com') &&
          GITHUB_PAGES_404_PATH_RE.test(resolved.pathname)
        ) {
          return { outcome: 'shutdown', finalHost: resolved.hostname.toLowerCase() };
        }
        currentUrl = resolved.toString();
        continue;
      }

      const finalHost = safeUrl.hostname.toLowerCase();

      if (response.status >= 400 || response.status === 204) {
        return { outcome: 'shutdown', finalHost };
      }

      if (!matchesHostProviders(finalHost, providers)) {
        return { outcome: 'wrong_provider', finalHost };
      }

      const body = await readBoundedText(response, MAX_PROBE_BYTES);
      const trimmed = body.trim();
      if (trimmed.length < 20) {
        return { outcome: 'shutdown', finalHost };
      }

      if (GITHUB_PAGES_SHUTDOWN_TEXT_RE.test(trimmed)) {
        return { outcome: 'shutdown', finalHost };
      }

      if (/\bpage not found\b/i.test(trimmed) && /github pages/i.test(trimmed)) {
        return { outcome: 'shutdown', finalHost };
      }

      if (
        /<title>[^<]*(404|site not found|page not found|suspended|disabled|taken down)[^<]*<\/title>/i.test(
          trimmed,
        )
      ) {
        return { outcome: 'shutdown', finalHost };
      }

      if (!hasSiteSubstance(trimmed)) {
        return { outcome: 'low_substance', finalHost };
      }

      return { outcome: 'ok', finalHost };
    } catch {
      return { outcome: 'shutdown', finalHost: safeUrl.hostname.toLowerCase() };
    } finally {
      clearTimeout(timer);
    }
  }

  return { outcome: 'shutdown', finalHost: '' };
}

async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) {
    return '';
  }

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
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(merged);
}

async function searchBingRss(
  searchQuery: string,
): Promise<Array<{ url: string; title: string; sourcePage: string }>> {
  const url = `https://www.bing.com/search?q=${encodeURIComponent(searchQuery)}&format=rss`;
  const fetched = await fetchPublicText(url);
  if (!fetched) return [];

  const results: Array<{ url: string; title: string; sourcePage: string }> = [];
  const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
  for (const match of fetched.body.matchAll(itemRegex)) {
    const block = match[1] ?? '';
    const titleMatch = block.match(/<title>([\s\S]*?)<\/title>/i);
    const linkMatch = block.match(/<link>([\s\S]*?)<\/link>/i);
    const rawLink = linkMatch?.[1]?.trim();
    if (!rawLink) continue;
    const rawTitle = (titleMatch?.[1] ?? '')
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .trim();
    results.push({
      url: rawLink,
      title: rawTitle,
      sourcePage: `Bing Search: ${searchQuery}`,
    });
  }
  return results;
}

async function searchBingHtml(
  searchQuery: string,
  firstOffset: number,
): Promise<Array<{ url: string; title: string; sourcePage: string }>> {
  const url = `https://www.bing.com/search?q=${encodeURIComponent(searchQuery)}&first=${firstOffset}`;
  const fetched = await fetchPublicText(url);
  if (!fetched) return [];

  const $ = cheerio.load(fetched.body);
  const results: Array<{ url: string; title: string; sourcePage: string }> = [];
  $('li.b_algo').each((_, el) => {
    const anchor = $(el).find('h2 a').first();
    const href = anchor.attr('href');
    if (!href) return;
    const decoded = decodeBingRedirectUrl(href);
    const title = anchor.text().replace(/\s+/g, ' ').trim();
    results.push({
      url: decoded,
      title,
      sourcePage: `Bing Web: ${searchQuery}`,
    });
  });
  return results;
}

interface GitHubRepoSummary {
  full_name: string;
  name?: string;
  owner?: { login?: string };
  homepage?: string | null;
  description?: string | null;
  default_branch?: string;
  has_pages?: boolean;
}

const GITHUB_NAV_PREFIXES = new Set([
  'search',
  'features',
  'topics',
  'sponsors',
  'site',
  'about',
  'pricing',
  'login',
  'signup',
  'explore',
  'marketplace',
  'orgs',
  'apps',
  'solutions',
  'enterprise',
  'team',
  'security',
  'customer-stories',
  'readme',
  'collections',
  'events',
  'trending',
]);

function addRepoCandidates(
  fullName: string,
  desc: string,
  sourceTag: string,
  directLinks: Array<{ url: string; title: string; sourcePage: string }>,
  readmeUrls: Array<{ url: string; sourcePage: string }>,
  seenRepos: Set<string>,
  defaultBranch = 'HEAD',
  hasPagesFlag?: boolean,
  homepage?: string | null,
) {
  const parts = fullName.split('/');
  if (parts.length !== 2) return;
  const owner = (parts[0] ?? '').trim();
  const repoName = (parts[1] ?? '').trim();
  if (!owner || !repoName) return;
  const key = `${owner.toLowerCase()}/${repoName.toLowerCase()}`;
  if (seenRepos.has(key)) return;
  seenRepos.add(key);

  const lowerOwner = owner.toLowerCase();
  const lowerRepo = repoName.toLowerCase();

  if (lowerRepo.endsWith('.github.io')) {
    directLinks.push({
      url: `https://${lowerRepo}`,
      title: desc ? `${repoName} — ${desc.slice(0, 70)}` : `${fullName} (GitHub Pages)`,
      sourcePage: `${sourceTag}: ${fullName}`,
    });
  } else if (hasPagesFlag !== false) {
    directLinks.push({
      url: `https://${lowerOwner}.github.io/${repoName}`,
      title: desc ? `${repoName} — ${desc.slice(0, 70)}` : `${fullName} (GitHub Pages)`,
      sourcePage: `${sourceTag}: ${fullName}`,
    });
  }

  if (homepage && /^https?:\/\//i.test(homepage)) {
    directLinks.push({
      url: homepage,
      title: desc ? `${repoName} — ${desc.slice(0, 70)}` : fullName,
      sourcePage: `${sourceTag}: ${fullName}`,
    });
  }

  if (readmeUrls.length < MAX_README_TO_CRAWL) {
    readmeUrls.push({
      url: `https://raw.githubusercontent.com/${owner}/${repoName}/${defaultBranch || 'HEAD'}/README.md`,
      sourcePage: `GitHub README: ${fullName}`,
    });
  }
}

async function searchGitHubLive(
  searchQuery: string,
  focus: LiveSearchFocus,
  page: number,
): Promise<{
  directLinks: Array<{ url: string; title: string; sourcePage: string }>;
  readmeUrls: Array<{ url: string; sourcePage: string }>;
}> {
  const directLinks: Array<{ url: string; title: string; sourcePage: string }> = [];
  const readmeUrls: Array<{ url: string; sourcePage: string }> = [];
  const seenRepos = new Set<string>();

  const topicPool =
    focus === 'games'
      ? GITHUB_TOPIC_GAME_POOL
      : focus === 'proxies'
        ? GITHUB_TOPIC_PROXY_POOL
        : [...GITHUB_TOPIC_PROXY_POOL, ...GITHUB_TOPIC_GAME_POOL];
  const chosenTopic = topicPool[page % topicPool.length]!;
  const topicPage = Math.floor(page / topicPool.length) + 1;

  const searchWebUrl = `https://github.com/search?q=${encodeURIComponent(searchQuery)}&type=repositories&p=${page + 1}`;
  const topicWebUrl = `https://github.com/topics/${encodeURIComponent(chosenTopic)}?page=${topicPage}`;

  const [searchHtmlFetched, topicHtmlFetched] = await Promise.all([
    fetchPublicText(searchWebUrl, { Accept: 'text/html,application/xhtml+xml' }),
    fetchPublicText(topicWebUrl, { Accept: 'text/html,application/xhtml+xml' }),
  ]);

  if (searchHtmlFetched) {
    const $ = cheerio.load(searchHtmlFetched.body);
    $('a[href]').each((_, el) => {
      const href = $(el).attr('href') || '';
      if (!/^\/[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(href)) return;
      const firstSeg = href.slice(1).split('/')[0]?.toLowerCase() ?? '';
      if (GITHUB_NAV_PREFIXES.has(firstSeg)) return;
      addRepoCandidates(
        href.slice(1),
        '',
        'GitHub Search',
        directLinks,
        readmeUrls,
        seenRepos,
      );
    });
  }

  if (topicHtmlFetched) {
    const $ = cheerio.load(topicHtmlFetched.body);
    $('article').each((_, art) => {
      const repoAnchor = $(art)
        .find('h3 a[href]')
        .toArray()
        .map((a) => $(a).attr('href') || '')
        .find((href) => /^\/[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(href));
      if (!repoAnchor) return;
      const fullName = repoAnchor.slice(1);
      const firstSeg = fullName.split('/')[0]?.toLowerCase() ?? '';
      if (GITHUB_NAV_PREFIXES.has(firstSeg)) return;

      const extHomepage = $(art)
        .find('a[href^="http"]')
        .toArray()
        .map((a) => $(a).attr('href') || '')
        .find((u) => !/^https?:\/\/(github\.com|www\.github\.com)\//i.test(u));

      const desc = $(art).find('p').first().text().replace(/\s+/g, ' ').trim();
      addRepoCandidates(
        fullName,
        desc,
        `GitHub Topic (${chosenTopic})`,
        directLinks,
        readmeUrls,
        seenRepos,
        'HEAD',
        true,
        extHomepage,
      );
    });
  }

  if (seenRepos.size < 4) {
    const apiUrl = `https://api.github.com/search/repositories?q=${encodeURIComponent(searchQuery)}&sort=updated&per_page=15&page=${page + 1}`;
    const fetched = await fetchPublicText(apiUrl, {
      Accept: 'application/vnd.github+json',
    });
    if (fetched) {
      try {
        const parsed = JSON.parse(fetched.body) as { items?: GitHubRepoSummary[] };
        for (const repo of parsed?.items ?? []) {
          const desc = (repo.description ?? '').trim();
          addRepoCandidates(
            repo.full_name,
            desc,
            'GitHub Pages',
            directLinks,
            readmeUrls,
            seenRepos,
            repo.default_branch || 'HEAD',
            repo.has_pages,
            repo.homepage,
          );
        }
      } catch {
        // ignore parse failure
      }
    }
  }

  return { directLinks, readmeUrls };
}

interface GitLabProjectSummary {
  path_with_namespace?: string;
  name?: string;
  description?: string | null;
}

async function searchGitLabLive(
  searchQuery: string,
  page: number,
): Promise<Array<{ url: string; title: string; sourcePage: string }>> {
  const apiUrl = `https://gitlab.com/api/v4/projects?search=${encodeURIComponent(searchQuery)}&per_page=12&page=${page + 1}`;
  const fetched = await fetchPublicText(apiUrl);
  if (!fetched) return [];

  let projects: GitLabProjectSummary[] = [];
  try {
    const parsed = JSON.parse(fetched.body) as unknown;
    if (Array.isArray(parsed)) {
      projects = parsed as GitLabProjectSummary[];
    }
  } catch {
    return [];
  }

  const out: Array<{ url: string; title: string; sourcePage: string }> = [];
  for (const proj of projects) {
    if (!proj.path_with_namespace) continue;
    const parts = proj.path_with_namespace.split('/');
    if (parts.length === 2) {
      const [ns, repoName] = parts;
      if (ns && repoName) {
        out.push({
          url: `https://${ns.toLowerCase()}.gitlab.io/${repoName}`,
          title: proj.description
            ? `${proj.name || repoName} — ${proj.description.slice(0, 70)}`
            : proj.path_with_namespace,
          sourcePage: `GitLab Pages: ${proj.path_with_namespace}`,
        });
      }
    }
  }
  return out;
}

function extractOutboundLinksFromPage(
  html: string,
  baseUrl: string,
  sourcePageTitle: string,
): Array<{ url: string; title: string; sourcePage: string }> {
  const $ = cheerio.load(html);
  const results: Array<{ url: string; title: string; sourcePage: string }> = [];

  $('a[href]').each((_, el) => {
    const href = ($(el).attr('href') || '').trim();
    if (!/^https?:\/\//i.test(href)) return;

    let targetUrl = href;
    try {
      const parsed = new URL(href, baseUrl);
      if (
        parsed.hostname.endsWith('google.com') &&
        (parsed.pathname === '/url' || parsed.pathname === '/search')
      ) {
        const q = parsed.searchParams.get('q') || parsed.searchParams.get('url');
        if (q && /^https?:\/\//i.test(q)) {
          targetUrl = q;
        }
      }
    } catch {
      // keep href
    }

    const linkText = $(el).text().replace(/\s+/g, ' ').trim();
    const title = linkText ? `${linkText} (via ${sourcePageTitle})` : sourcePageTitle;
    results.push({
      url: targetUrl,
      title,
      sourcePage: `Crawled Link: ${sourcePageTitle}`,
    });
  });

  return results;
}

const FREE_HOST_QUERY_DOMAINS = [
  'github.io',
  'vercel.app',
  'pages.dev',
  'netlify.app',
  'onrender.com',
  'wasmer.app',
  'gitlab.io',
];

function stripGithubIoToken(q: string): string {
  return q
    .replace(/"github\.io"/gi, '')
    .replace(/\bgithub\.io\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildQueriesForRound(
  userQuery: string,
  focus: LiveSearchFocus,
  page: number,
  providers: HostProviderFilter[],
): { bingQueries: string[]; githubQuery: string; gitlabQuery: string } {
  const isAll = providers.includes('all');
  const hasFree = providers.includes('free_hosts');
  const hasCustom = providers.includes('custom');
  const searchDomains = getSelectedSearchDomains(providers);

  if (userQuery) {
    const custom = userQuery.trim();
    if (searchDomains.length === 1) {
      const d = searchDomains[0]!;
      return {
        bingQueries: [`site:${d} ${custom}`, `${custom} ${d}`, `${custom} unblocked ${d}`],
        githubQuery: `${custom} ${d}`,
        gitlabQuery: custom,
      };
    }
    if (searchDomains.length > 1) {
      const d1 = searchDomains[page % searchDomains.length]!;
      const d2 = searchDomains[(page + 1) % searchDomains.length]!;
      const orClause = searchDomains
        .slice(0, 4)
        .map((d) => `site:${d}`)
        .join(' OR ');
      return {
        bingQueries: [`(${orClause}) ${custom}`, `${custom} ${d1}`, `${custom} ${d2}`],
        githubQuery: `${custom} ${d1}`,
        gitlabQuery: custom,
      };
    }
    if (hasFree) {
      const dom1 = FREE_HOST_QUERY_DOMAINS[page % FREE_HOST_QUERY_DOMAINS.length]!;
      const dom2 = FREE_HOST_QUERY_DOMAINS[(page + 1) % FREE_HOST_QUERY_DOMAINS.length]!;
      return {
        bingQueries: [`${custom} ${dom1}`, `${custom} ${dom2}`, `${custom} unblocked`],
        githubQuery: custom,
        gitlabQuery: custom,
      };
    }
    return {
      bingQueries: [custom, `${custom} unblocked proxy`, `${custom} game`],
      githubQuery: custom,
      gitlabQuery: custom,
    };
  }

  const bPool =
    focus === 'games'
      ? BING_GAME_QUERY_POOL
      : focus === 'proxies'
        ? BING_PROXY_QUERY_POOL
        : BING_ALL_QUERY_POOL;

  const ghPool =
    focus === 'games'
      ? GITHUB_IO_GAME_GH_POOL
      : focus === 'proxies'
        ? GITHUB_IO_PROXY_GH_POOL
        : [...GITHUB_IO_PROXY_GH_POOL, ...GITHUB_IO_GAME_GH_POOL];

  const rawQ1 = bPool[page % bPool.length]!;
  const rawQ2 = bPool[(page + 1) % bPool.length]!;
  const rawGhQ = ghPool[page % ghPool.length]!;

  const baseQ1 = stripGithubIoToken(rawQ1) || 'unblocked games';
  const baseQ2 = stripGithubIoToken(rawQ2) || 'web proxy unblocker';
  const baseGhQ = stripGithubIoToken(rawGhQ) || 'proxy unblocker';

  if (!isAll && searchDomains.length === 1) {
    const d = searchDomains[0]!;
    return {
      bingQueries: [`site:${d} ${baseQ1}`, `${baseQ1} ${d}`, `${baseQ2} ${d}`],
      githubQuery: `${baseGhQ} ${d}`,
      gitlabQuery: baseGhQ,
    };
  }

  if (!isAll && searchDomains.length > 1) {
    const d1 = searchDomains[page % searchDomains.length]!;
    const d2 = searchDomains[(page + 1) % searchDomains.length]!;
    const d3 = searchDomains[(page + 2) % searchDomains.length]!;
    return {
      bingQueries: [
        `site:${d1} ${baseQ1}`,
        `site:${d2} ${baseQ2}`,
        `${baseQ1} ${d3}`,
      ],
      githubQuery: `${baseGhQ} ${d1}`,
      gitlabQuery: baseGhQ,
    };
  }

  if (!isAll && hasFree) {
    const dom1 = FREE_HOST_QUERY_DOMAINS[page % FREE_HOST_QUERY_DOMAINS.length]!;
    const dom2 = FREE_HOST_QUERY_DOMAINS[(page + 2) % FREE_HOST_QUERY_DOMAINS.length]!;
    return {
      bingQueries: [`${baseQ1} ${dom1}`, `${baseQ2} ${dom2}`, rawQ1],
      githubQuery: rawGhQ,
      gitlabQuery: baseGhQ,
    };
  }

  if (!isAll && hasCustom) {
    return {
      bingQueries: [
        `${baseQ1} -site:github.io -site:vercel.app -site:pages.dev`,
        `${baseQ2} link mirror -site:github.io`,
      ],
      githubQuery: baseGhQ,
      gitlabQuery: baseGhQ,
    };
  }

  // 'all' — mix broad web queries and high-yield github.io/free-host queries
  return {
    bingQueries: [rawQ1, baseQ2],
    githubQuery: rawGhQ,
    gitlabQuery: baseGhQ,
  };
}

async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;

  async function next() {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx], idx);
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, () => next());
  await Promise.all(workers);
  return results;
}

export async function runLiveUnblockedSearch(params: {
  query?: string;
  focus?: LiveSearchFocus;
  provider?: HostProviderFilter;
  providers?: HostProviderFilter[];
  githubIoOnly?: boolean;
  showBlocked?: boolean;
  page?: number;
  excludeHosts?: string[];
  excludeUrls?: string[];
  useremail?: string;
  extensionId?: string;
}): Promise<LiveSearchResponse> {
  const startTime = Date.now();
  const query = (params.query ?? '').trim().slice(0, 160);
  const focus: LiveSearchFocus =
    params.focus === 'games' || params.focus === 'proxies' ? params.focus : 'all';
  const fallbackSingle =
    params.provider ?? (params.githubIoOnly === true ? 'github_io' : 'all');
  const providers = normalizeHostProviderList(params.providers, fallbackSingle);
  const provider: HostProviderFilter = providers.length === 1 ? providers[0]! : 'all';
  const githubIoOnly = providers.length === 1 && providers[0] === 'github_io';
  const showBlocked = params.showBlocked === true;
  const startPage =
    typeof params.page === 'number' && Number.isFinite(params.page) && params.page >= 0
      ? Math.min(Math.floor(params.page), 50)
      : 0;
  const useremail =
    typeof params.useremail === 'string' && params.useremail.includes('@')
      ? params.useremail.trim()
      : DEFAULT_SECURLY_EMAIL;
  const extensionId =
    typeof params.extensionId === 'string' && params.extensionId.trim()
      ? params.extensionId.trim()
      : DEFAULT_EXTENSION_ID;

  const allowAi = /\b(ai|chatgpt|claude|llm)\b/i.test(query);
  const allowProxyInfraNoise = PROXY_CLASH_NOISE_RE.test(query);

  const excludedHostsSet = new Set<string>();
  for (const h of params.excludeHosts ?? []) {
    if (typeof h === 'string' && h.trim()) {
      for (const variant of getHostVariants(h.trim())) {
        excludedHostsSet.add(variant);
      }
    }
  }
  const excludedUrlsSet = new Set<string>();
  for (const u of params.excludeUrls ?? []) {
    if (typeof u === 'string' && u.trim()) {
      excludedUrlsSet.add(u.trim().toLowerCase().replace(/\/$/, ''));
    }
  }

  const collectedResults: CheckedLinkResult[] = [];
  const allCheckedHosts = new Set<string>();
  const allCheckedUrls = new Set<string>();
  const sourcesChecked = new Set<string>();
  let totalScanned = 0;
  let totalFilteredOut = 0;
  let shutDownFilteredCount = 0;
  let lowSubstanceFilteredCount = 0;
  let lastUsedPage = startPage;

  const isAllProviders = providers.includes('all');
  const maxAttempts = isAllProviders ? 3 : 4;
  const shouldQueryGitLab =
    isAllProviders || providers.includes('gitlab_io') || providers.includes('free_hosts');

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (collectedResults.length >= TARGET_RESULTS) break;
    if (attempt > 0 && Date.now() - startTime > TOTAL_TIME_BUDGET_MS - 3500) break;

    const currentPage = startPage + attempt;
    lastUsedPage = currentPage;
    const { bingQueries, githubQuery, gitlabQuery } = buildQueriesForRound(
      query,
      focus,
      currentPage,
      providers,
    );

    const [bingRssGroups, bingHtmlGroup, ghResult, glResult] = await Promise.all([
      Promise.all(bingQueries.map((bq) => searchBingRss(bq))),
      searchBingHtml(bingQueries[0]!, currentPage * 10 + 1),
      searchGitHubLive(githubQuery, focus, currentPage),
      shouldQueryGitLab ? searchGitLabLive(gitlabQuery, currentPage) : Promise.resolve([]),
    ]);

    const rawEntries = [
      ...bingRssGroups.flat(),
      ...bingHtmlGroup,
      ...ghResult.directLinks,
      ...glResult,
    ];

    const pagesToCrawl: Array<{ url: string; sourcePage: string }> = [...ghResult.readmeUrls];
    for (const item of rawEntries) {
      if (pagesToCrawl.length >= 12) break;
      try {
        const u = new URL(decodeBingRedirectUrl(item.url));
        if (
          HUB_OR_ARTICLE_HOST_RE.test(u.hostname + u.pathname) &&
          !pagesToCrawl.some((p) => p.url === u.toString())
        ) {
          pagesToCrawl.push({ url: u.toString(), sourcePage: item.title || u.hostname });
        }
      } catch {
        // ignore invalid URL
      }
    }

    const crawledExtractions = await Promise.all(
      pagesToCrawl.slice(0, 10).map(async (pageEntry) => {
        const fetched = await fetchPublicText(pageEntry.url);
        if (!fetched) return [];
        sourcesChecked.add(pageEntry.sourcePage);
        return extractOutboundLinksFromPage(
          fetched.body,
          fetched.finalUrl,
          pageEntry.sourcePage,
        );
      }),
    );

    const combinedEntries = [...rawEntries, ...crawledExtractions.flat()];

    const unseenCandidates = new Map<string, SearchCandidate>();
    for (const entry of combinedEntries) {
      sourcesChecked.add(entry.sourcePage);
      const norm = normalizeCandidate(entry.url, allowAi, allowProxyInfraNoise);
      if (!norm) continue;
      if (!matchesHostProviders(norm.host, providers)) continue;

      const hostVariants = getHostVariants(norm.host);
      if (hostVariants.some((v) => excludedHostsSet.has(v))) continue;
      if (excludedUrlsSet.has(norm.exactKey)) continue;
      if (unseenCandidates.has(norm.exactKey)) continue;

      unseenCandidates.set(norm.exactKey, {
        url: norm.url,
        host: norm.host,
        label: entry.title || entry.sourcePage,
        source: entry.sourcePage,
      });

      if (unseenCandidates.size >= MAX_CANDIDATES_TO_CHECK * 2) break;
    }

    const scoreCandidate = (cand: SearchCandidate): number => {
      let score = 0;
      const cat = categorizeLink({ url: cand.url, host: cand.host, label: cand.label });
      if (cat.bucket === 'game' || cat.bucket === 'proxy') score += 4;
      if (
        cand.host.endsWith('.github.io') ||
        cand.host === 'sites.google.com' ||
        cand.host.endsWith('.gitlab.io') ||
        cand.host.endsWith('.vercel.app') ||
        cand.host.endsWith('.netlify.app') ||
        cand.host.endsWith('.pages.dev') ||
        cand.host.endsWith('.itch.io')
      ) {
        score += 3;
      }
      if (
        /(unblock|proxy|rammerhead|ultraviolet|interstellar|nebula|fern|game|arcade|ubg|3kh0|selenite|math)/i.test(
          `${cand.url} ${cand.label}`,
        )
      ) {
        score += 2;
      }
      return score;
    };

    const batch = [...unseenCandidates.values()]
      .sort((a, b) => scoreCandidate(b) - scoreCandidate(a))
      .slice(0, MAX_CANDIDATES_TO_CHECK);
    if (batch.length === 0) continue;

    for (const cand of batch) {
      for (const v of getHostVariants(cand.host)) {
        excludedHostsSet.add(v);
        allCheckedHosts.add(v);
      }
      const key = cand.url.toLowerCase().replace(/\/$/, '');
      excludedUrlsSet.add(key);
      allCheckedUrls.add(key);
    }

    const checkedBatch = await runWithConcurrency(
      batch,
      SECURlY_CONCURRENCY,
      async (cand, idx): Promise<CheckedLinkResult | null> => {
        try {
          const securly = await checkSecurlyFilter({
            useremail,
            host: cand.host,
            url: cand.url,
            extensionId,
          });
          totalScanned++;

          const isAllowed = securly.status === 'allowed';
          if (!isAllowed && !showBlocked) {
            totalFilteredOut++;
            return null;
          }
          if (!isAllowed) {
            totalFilteredOut++;
          }

          const probe = await verifySiteOnlineAndSubstantive(cand.url, providers);
          if (probe.outcome === 'wrong_provider') {
            return null;
          }
          if (probe.outcome === 'shutdown') {
            shutDownFilteredCount++;
            return null;
          }
          if (probe.outcome === 'low_substance') {
            lowSubstanceFilteredCount++;
            return null;
          }

          const resolvedHost = probe.finalHost || cand.host;
          const providerLabel = detectHostProviderLabel(resolvedHost);

          const categorized = categorizeLink({
            url: cand.url,
            host: cand.host,
            label: cand.label,
            securlyCategories: securly.categories,
          });

          return {
            id: `live-${Date.now()}-${attempt}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
            input: cand.url,
            url: cand.url,
            host: cand.host,
            label: cand.label,
            status: securly.status,
            bucket: categorized.bucket,
            bucketReason: `${categorized.reason} · ${providerLabel}`,
            securlyCategories: securly.categories,
            detail: securly.detail,
            matched: securly.matched,
            raw: securly.raw,
            checkedAt: new Date().toISOString(),
          };
        } catch {
          totalScanned++;
          totalFilteredOut++;
          return null;
        }
      },
    );

    for (const row of checkedBatch) {
      if (row) {
        if (row.status === 'allowed' || showBlocked) {
          collectedResults.push(row);
        }
      }
    }
  }

  const providerSummaryLabel = formatHostProvidersLabel(providers);
  const baseFocusLabel =
    focus === 'games'
      ? 'Unblocked Games'
      : focus === 'proxies'
        ? 'Proxies & Unblockers'
        : 'Unblocked Games & Proxies';
  const defaultLabel = isAllProviders
    ? baseFocusLabel
    : `${providerSummaryLabel} ${baseFocusLabel}`;

  return {
    query: query || defaultLabel,
    focus,
    provider,
    providers,
    githubIoOnly,
    page: lastUsedPage,
    results: collectedResults,
    scannedCount: totalScanned,
    filteredOutCount: totalFilteredOut,
    shutDownFilteredCount,
    lowSubstanceFilteredCount,
    checkedHosts: [...allCheckedHosts],
    checkedUrls: [...allCheckedUrls],
    sourcesChecked: [...sourcesChecked].slice(0, 12),
    useremail,
    extensionId,
  };
}
