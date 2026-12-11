import * as cheerio from 'cheerio';
import type { DiscoveredProxyItem, FindProxiesResponse } from '../src/types.ts';

const REQUEST_TIMEOUT_MS = 7500;
const MAX_RESULTS = 60;

const EXCLUDED_EXACT_HOSTS = new Set([
  'github.com',
  'gist.github.com',
  'raw.githubusercontent.com',
  'api.github.com',
  'gitlab.com',
  'discord.gg',
  'discord.com',
  'discordapp.com',
  'youtube.com',
  'www.youtube.com',
  'youtu.be',
  'twitter.com',
  'x.com',
  'reddit.com',
  'www.reddit.com',
  'npmjs.com',
  'www.npmjs.com',
  'vercel.com',
  'netlify.com',
  'railway.app',
  'render.com',
  'heroku.com',
  'dashboard.heroku.com',
  'cloudflare.com',
  'developers.cloudflare.com',
  'google.com',
  'www.google.com',
  'docs.google.com',
  'chrome.google.com',
  'chromewebstore.google.com',
  'shields.io',
  'img.shields.io',
  'badgen.net',
  'ko-fi.com',
  'patreon.com',
  'buymeacoffee.com',
  'opencollective.com',
  'okeyproxy.com',
  'www.okeyproxy.com',
  'oxylabs.io',
  'www.oxylabs.io',
  'brightdata.com',
  'smartproxy.com',
  'w3.org',
  'www.w3.org',
  'mozilla.org',
  'developer.mozilla.org',
  'nodejs.org',
  'example.com',
  'localhost',
  'contrib.rocks',
  'dcbadge.vercel.app',
  'app.netlify.com',
  'vercel.app',
  't.me',
  'telegram.me',
  'glitch.com',
  'replit.com',
  'codepen.io',
  // Exclude AI chatbot / LLM platforms so discovery focuses on proxies & games
  'openai.com',
  'chat.openai.com',
  'chatgpt.com',
  'claude.ai',
  'anthropic.com',
  'perplexity.ai',
  'www.perplexity.ai',
  'character.ai',
  'beta.character.ai',
  'poe.com',
  'huggingface.co',
  'gemini.google.com',
  'bard.google.com',
  'copilot.microsoft.com',
  'deepseek.com',
  'chat.deepseek.com',
  'grok.com',
  'midjourney.com',
  'phind.com',
  'blackbox.ai',
  'www.blackbox.ai',
  'janitorai.com',
  'you.com',
  'quillbot.com',
  'jasper.ai',
  'notebooklm.google.com',
]);

const AI_TEXT_OR_HOST_RE =
  /\b(chatgpt|openai|claude|anthropic|perplexity|character\.ai|janitorai|huggingface|deepseek|midjourney|copilot|gemini|llm|chatbot|ai[- ]?chat|ai[- ]?writer|ai[- ]?image|ai[- ]?generator|ai[- ]?assistant|gpt-?4|gpt-?3)\b/i;

const IGNORED_EXTENSIONS =
  /\.(css|js|mjs|png|jpe?g|gif|svg|webp|ico|woff2?|ttf|map|xml|json|pdf|zip|mp4|mp3)$/i;

interface GitHubRepoItem {
  full_name: string;
  name?: string;
  owner?: { login?: string };
  homepage?: string | null;
  description?: string | null;
  default_branch?: string;
  has_pages?: boolean;
}

const SERVICE_QUERIES: ReadonlyArray<{
  service: string;
  query: string;
  sort: 'stars' | 'updated';
}> = [
  { service: 'GitHub.io Games', query: 'github.io unblocked games', sort: 'stars' },
  { service: 'GitHub.io Proxies', query: 'github.io proxy unblocker', sort: 'updated' },
  {
    service: 'Rammerhead / Ultraviolet / Void / Fern',
    query: 'rammerhead OR ultraviolet OR "void network" OR "fern proxy" links',
    sort: 'updated',
  },
  { service: 'Interstellar / Nebula', query: 'interstellar nebula unblocker proxy', sort: 'stars' },
];

const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;
const githubSearchCache = new Map<string, { expiresAt: number; items: GitHubRepoItem[] }>();

const RELEVANT_REPO_RE =
  /(github\.io|rammerhead|ultraviolet|\buv\b|void[- ]?network|fern|interstellar|nebula|unblock|byepass|bypass|proxy|incognito|croxy|metallic|helios|holyub|shuttle|doge|games?|arcade|ubg|selenite|3kh0|mario|run3|motox3m|basketball|crossy)/i;

async function fetchJsonWithTimeout<T>(url: string): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'SecurlyLinkInspector/1.0',
        Accept: 'application/vnd.github+json',
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchTextWithTimeout(url: string): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'SecurlyLinkInspector/1.0',
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const text = await res.text();
    return text.slice(0, 300_000);
  } catch {
    return null;
  }
}

function deriveGitHubPagesUrl(repo: GitHubRepoItem): string | null {
  if (!repo.has_pages) return null;
  const [ownerRaw, nameRaw] = repo.full_name.split('/');
  const owner = (repo.owner?.login ?? ownerRaw ?? '').toLowerCase();
  const name = repo.name ?? nameRaw ?? '';
  if (!owner || !name) return null;
  if (name.toLowerCase() === `${owner}.github.io`) {
    return `https://${owner}.github.io`;
  }
  return `https://${owner}.github.io/${name}`;
}

function inferServiceLabel(url: string, contextText: string, fallbackService: string): string {
  const combined = `${url} ${contextText}`.toLowerCase();
  if (combined.includes('rammerhead')) return 'Rammerhead';
  if (combined.includes('ultraviolet') || /\buv\b/.test(combined)) return 'Ultraviolet';
  if (combined.includes('voidnetwork') || combined.includes('void network') || combined.includes('vne.')) {
    return 'Void Network';
  }
  if (combined.includes('fern')) return 'Fern';
  if (combined.includes('interstellar')) return 'Interstellar';
  if (combined.includes('nebula')) return 'Nebula';
  if (combined.includes('holyub') || combined.includes('holy unblocker')) return 'Holy Unblocker';
  if (combined.includes('croxy')) return 'CroxyProxy';
  if (combined.includes('helios')) return 'Helios';
  if (combined.includes('metallic')) return 'Metallic';
  if (combined.includes('shuttle')) return 'Shuttle';
  if (combined.includes('doge')) return 'Doge Unblocker';
  if (/\b(game|games|arcade|ubg|3kh0|selenite|mario|run3|motox3m|basketball|crossy|poki|coolmath)\b/i.test(combined)) {
    return 'Games Hub';
  }
  return fallbackService;
}

function normalizeProxyCandidate(rawUrl: string): { originUrl: string; host: string } | null {
  const cleaned = rawUrl.trim().replace(/[),.;'">\]]+$/g, '');
  if (!/^https?:\/\//i.test(cleaned)) return null;
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (!host || !host.includes('.')) return null;
    if (EXCLUDED_EXACT_HOSTS.has(host)) return null;
    if (host.endsWith('.github.com') || host.endsWith('.githubusercontent.com')) return null;
    if (IGNORED_EXTENSIONS.test(parsed.pathname)) return null;

    const keepPath =
      host.endsWith('.github.io') || (parsed.pathname.length > 1 && parsed.pathname.length <= 48)
        ? parsed.pathname.replace(/\/$/, '')
        : '';
    const originUrl = keepPath ? `${parsed.origin}${keepPath}` : parsed.origin;
    return { originUrl, host };
  } catch {
    return null;
  }
}

function extractUrlsFromText(text: string): Array<{ url: string; label: string }> {
  const out: Array<{ url: string; label: string }> = [];

  // Process line-by-line to skip AI-focused sections/lines
  let inAiSection = false;
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (/^#{1,4}\s/.test(trimmed)) {
      inAiSection = /\b(ai|chatgpt|llm|artificial intelligence)\b/i.test(trimmed);
      continue;
    }
    if (inAiSection || AI_TEXT_OR_HOST_RE.test(trimmed)) continue;

    const mdRegex = /\[([^\]]{1,80})\]\((https?:\/\/[^)\s]+)\)/gi;
    for (const m of trimmed.matchAll(mdRegex)) {
      if (m[2]) out.push({ url: m[2], label: (m[1] ?? '').trim() });
    }

    const rawRegex = /https?:\/\/[^\s<>"'`()\[\]{}]+/gi;
    for (const m of trimmed.matchAll(rawRegex)) {
      if (m[0]) out.push({ url: m[0], label: '' });
    }
  }

  if (/<a\s/i.test(text)) {
    const $ = cheerio.load(text);
    $('a[href]').each((_, el) => {
      const href = $(el).attr('href');
      const anchorText = $(el).text().trim().slice(0, 80);
      if (href && /^https?:\/\//i.test(href) && !AI_TEXT_OR_HOST_RE.test(`${href} ${anchorText}`)) {
        out.push({ url: href, label: anchorText });
      }
    });
  }

  return out;
}

export async function findProxiesOnInternet(customQuery?: string): Promise<FindProxiesResponse> {
  const queries = customQuery?.trim()
    ? [
        {
          service: customQuery.trim(),
          query: `${customQuery.trim()} proxy OR games github.io`,
          sort: 'stars' as const,
        },
        ...SERVICE_QUERIES.slice(0, 5),
      ]
    : SERVICE_QUERIES;

  const discovered = new Map<string, DiscoveredProxyItem>();
  const sourcesChecked: string[] = [];

  const addCandidate = (
    rawUrl: string,
    service: string,
    sourceName: string,
    extraContext = '',
  ) => {
    if (discovered.size >= MAX_RESULTS * 4) return;
    if (AI_TEXT_OR_HOST_RE.test(`${rawUrl} ${extraContext}`)) return;
    const norm = normalizeProxyCandidate(rawUrl);
    if (!norm) return;
    if (AI_TEXT_OR_HOST_RE.test(norm.host)) return;
    if (discovered.has(norm.host)) return;

    const detectedService = inferServiceLabel(
      norm.originUrl,
      `${extraContext} ${sourceName}`,
      service,
    );
    discovered.set(norm.host, {
      url: norm.originUrl,
      host: norm.host,
      service: detectedService,
      label: `${detectedService} (${sourceName})`,
      source: sourceName,
    });
  };

  // 1. Live GitHub Repository Search (with 5-min cache to respect unauthenticated rate limits)
  const searchResults = await Promise.all(
    queries.map(async (q) => {
      const cacheKey = `${q.query}::${q.sort}`;
      const cached = githubSearchCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        return { service: q.service, items: cached.items };
      }
      const data = await fetchJsonWithTimeout<{ items?: GitHubRepoItem[] }>(
        `https://api.github.com/search/repositories?q=${encodeURIComponent(q.query)}&sort=${q.sort}&per_page=12`,
      );
      const items = data?.items ?? [];
      if (items.length > 0) {
        githubSearchCache.set(cacheKey, {
          expiresAt: Date.now() + SEARCH_CACHE_TTL_MS,
          items,
        });
      }
      return { service: q.service, items };
    }),
  );

  const repoFilesToInspect: Array<{ repo: string; branch: string; service: string }> = [];

  for (const group of searchResults) {
    if (group.items.length > 0) {
      sourcesChecked.push(`GitHub Search: ${group.service}`);
    }
    for (const repo of group.items) {
      const repoText = `${repo.full_name} ${repo.description ?? ''} ${repo.homepage ?? ''}`;
      if (!RELEVANT_REPO_RE.test(repoText)) continue;
      if (AI_TEXT_OR_HOST_RE.test(repoText)) continue;

      // Derive github.io pages URL first when repo has GitHub Pages enabled
      const pagesUrl = deriveGitHubPagesUrl(repo);
      if (pagesUrl) {
        addCandidate(pagesUrl, group.service, repo.full_name, repo.description ?? '');
      }
      if (repo.homepage) {
        addCandidate(repo.homepage, group.service, repo.full_name, repo.description ?? '');
      }
      if (repoFilesToInspect.length < 8) {
        repoFilesToInspect.push({
          repo: repo.full_name,
          branch: repo.default_branch || 'main',
          service: group.service,
        });
      }
    }
  }

  // 2. Flagship github.io hubs, proxies & unblocked game domains
  const flagshipLinks: Array<{ url: string; service: string; source: string }> = [
    { url: 'https://3kh0.github.io', service: 'Games Hub', source: '3kh0 GitHub.io' },
    { url: 'https://monkeygg2.github.io', service: 'Games Hub', source: 'MonkeyGG2 GitHub.io' },
    { url: 'https://shsgames.github.io', service: 'Games Hub', source: 'SHSGames GitHub.io' },
    { url: 'https://selenite.cc', service: 'Games Hub', source: 'Selenite Games' },
    { url: 'https://rammerhead.org', service: 'Rammerhead', source: 'Rammerhead Official' },
    { url: 'https://nebulaproxy.io', service: 'Nebula', source: 'Nebula Official' },
    { url: 'https://metallic.eu.org', service: 'Metallic', source: 'Metallic Official' },
    { url: 'https://croxyproxy.com', service: 'CroxyProxy', source: 'CroxyProxy Official' },
    { url: 'https://coolmathgames.com', service: 'Games Hub', source: 'Coolmath Games' },
    { url: 'https://poki.com', service: 'Games Hub', source: 'Poki Games' },
  ];

  for (const item of flagshipLinks) {
    addCandidate(item.url, item.service, item.source, item.service);
  }

  // 3. Fetch community proxy & game mirror lists (skipping AI sections)
  const supplementalFiles = [
    {
      url: 'https://raw.githubusercontent.com/wea-f/ByePassHub/main/mainUnblockers.md',
      source: 'wea-f/ByePassHub Proxies',
      service: 'Proxy Hub',
    },
    {
      url: 'https://raw.githubusercontent.com/wea-f/ByePassHub/main/Games.md',
      source: 'wea-f/ByePassHub Games',
      service: 'Games Hub',
    },
    {
      url: 'https://raw.githubusercontent.com/NetworkingNexus/100-Working-Ultraviolet-Proxy-Links-2024/main/README.md',
      source: 'NetworkingNexus/Ultraviolet-Links',
      service: 'Ultraviolet',
    },
    {
      url: 'https://raw.githubusercontent.com/MonkeybeardG/rammerhead-links/main/index.html',
      source: 'MonkeybeardG/rammerhead-links',
      service: 'Rammerhead',
    },
  ];

  const fileFetches = [
    ...supplementalFiles,
    ...repoFilesToInspect.map((r) => ({
      url: `https://raw.githubusercontent.com/${r.repo}/${r.branch}/README.md`,
      source: r.repo,
      service: r.service,
    })),
  ];

  const fileContents = await Promise.all(
    fileFetches.map(async (entry) => ({
      ...entry,
      content: await fetchTextWithTimeout(entry.url),
    })),
  );

  // Interleave extracted links round-robin across sources so every service stays represented
  const extractedGroups: Array<{
    source: string;
    service: string;
    items: Array<{ url: string; label: string }>;
  }> = [];

  for (const file of fileContents) {
    if (!file.content) continue;
    sourcesChecked.push(file.source);
    const items = extractUrlsFromText(file.content);
    if (items.length > 0) {
      extractedGroups.push({
        source: file.source,
        service: file.service,
        items: items.slice(0, 40),
      });
    }
  }

  const maxGroupLen = extractedGroups.reduce((max, g) => Math.max(max, g.items.length), 0);
  for (let i = 0; i < maxGroupLen; i++) {
    for (const group of extractedGroups) {
      const item = group.items[i];
      if (!item) continue;
      addCandidate(item.url, group.service, group.source, item.label);
    }
  }

  // Sort so *.github.io links come FIRST, followed by interleaved proxies & games
  const sorted = [...discovered.values()]
    .sort((a, b) => {
      const aGh = a.host.endsWith('.github.io') ? 0 : 1;
      const bGh = b.host.endsWith('.github.io') ? 0 : 1;
      if (aGh !== bGh) return aGh - bGh;
      return 0;
    })
    .slice(0, MAX_RESULTS);

  return {
    query:
      customQuery?.trim() ||
      'GitHub.io Links, Proxies (Rammerhead, Ultraviolet, Void Network, Fern) & Unblocked Games',
    sourcesChecked: [...new Set(sourcesChecked)],
    totalFound: sorted.length,
    links: sorted,
  };
}
