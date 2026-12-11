import * as cheerio from 'cheerio';
import type {
  CheckedLinkResult,
  GitHubAccountRepoSummary,
  GitHubAccountScanResponse,
} from '../src/types.ts';
import { detectHostProviderLabel } from '../src/constants/providers.ts';
import { categorizeLink } from './categorizer.ts';
import { assertSafePublicUrl } from './extractor.ts';
import {
  DEFAULT_EXTENSION_ID,
  DEFAULT_SECURLY_EMAIL,
  checkSecurlyFilter,
} from './securly.ts';

const FETCH_TIMEOUT_MS = 4500;
const RAW_TIMEOUT_MS = 2800;
const MAX_BODY_BYTES = 600_000;
const MAX_REDIRECTS = 4;
const MAX_REPOS_DEEP_SCAN = 45;
const MAX_TOTAL_LINKS = 220;
const REPO_SCAN_CONCURRENCY = 10;
const SECURLY_CONCURRENCY = 16;

const RESERVED_GITHUB_PATHS = new Set([
  'about',
  'account',
  'apps',
  'collections',
  'contact',
  'customer-stories',
  'enterprise',
  'events',
  'explore',
  'features',
  'gist',
  'issues',
  'join',
  'login',
  'logout',
  'marketplace',
  'new',
  'notifications',
  'orgs',
  'organizations',
  'pricing',
  'pulls',
  'readme',
  'search',
  'security',
  'sessions',
  'settings',
  'signup',
  'sponsors',
  'team',
  'topics',
  'trending',
  'users',
]);

const SKIP_URL_RE =
  /(?:img\.shields\.io|shields\.io|badge\.fury\.io|badgen\.net|codecov\.io|coveralls\.io|travis-ci\.org|circleci\.com|david-dm\.org|snyk\.io\/test|visitor-badge|komarev\.com|github-readme-stats|github-readme-streak|skillicons\.dev|star-history\.com|contrib\.rocks|opencollective\.com|buymeacoffee\.com|ko-fi\.com|patreon\.com|w3\.org|schema\.org|ogp\.me|creativecommons\.org|opensource\.org\/licenses|spdx\.org|fonts\.googleapis\.com|fonts\.gstatic\.com|gravatar\.com|avatars\.githubusercontent\.com|user-images\.githubusercontent\.com|camo\.githubusercontent\.com|private-user-images\.githubusercontent\.com|heroku\.com\/deploy|render\.com\/deploy|vercel\.com\/new|app\.netlify\.com\/start|replit\.com\/github|glitch\.com\/edit|railway\.app\/template|stackblitz\.com\/github|codesandbox\.io\/s\/github)/i;

const SKIP_HOSTS = new Set([
  'github.com',
  'www.github.com',
  'gist.github.com',
  'raw.githubusercontent.com',
  'objects.githubusercontent.com',
  'codeload.github.com',
  'api.github.com',
  'docs.github.com',
  'github.blog',
  'example.com',
  'www.example.com',
  'localhost',
  '127.0.0.1',
  '0.0.0.0',
  'npmjs.com',
  'www.npmjs.com',
  'registry.npmjs.org',
]);

const STATIC_ASSET_EXT_RE =
  /\.(?:svg|png|jpe?g|webp|gif|ico|bmp|tiff?|avif|woff2?|ttf|eot|otf|css|map|mp4|webm|mov|mp3|wav|ogg|pdf|zip|tar|gz|tgz|rar|7z|dmg|exe|apk|deb|rpm|xml|rss|atom)(?:$|\?|#)/i;

export function parseGitHubAccountInput(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed || trimmed.length > 200) return null;

  let candidate = trimmed;

  if (/^(?:https?:\/\/)?(?:www\.)?github\.com\//i.test(candidate)) {
    try {
      const withProto = /^https?:\/\//i.test(candidate) ? candidate : `https://${candidate}`;
      const parsed = new URL(withProto);
      if (parsed.hostname.toLowerCase().replace(/^www\./, '') !== 'github.com') return null;
      const segments = parsed.pathname.split('/').filter(Boolean);
      if (segments.length === 0) return null;
      candidate = segments[0] === 'orgs' && segments[1] ? segments[1] : segments[0]!;
    } catch {
      return null;
    }
  } else {
    candidate = candidate.replace(/^@+/, '').split('/')[0]?.trim() ?? '';
  }

  if (!/^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,38})$/.test(candidate)) return null;
  if (candidate.includes('--')) return null;
  if (RESERVED_GITHUB_PATHS.has(candidate.toLowerCase())) return null;

  return candidate;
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

async function fetchSafeText(
  initialUrl: string,
  headers?: Record<string, string>,
  timeoutMs = FETCH_TIMEOUT_MS,
): Promise<string | null> {
  let currentUrl = initialUrl;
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
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          'Accept-Language': 'en-US,en;q=0.9',
          ...headers,
        },
        signal: controller.signal,
      });
      if (response.status >= 300 && response.status < 400) {
        const loc = response.headers.get('location');
        if (!loc) return null;
        currentUrl = new URL(loc, safeUrl).toString();
        continue;
      }
      if (!response.ok) return null;
      return await readBoundedText(response, MAX_BODY_BYTES);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

function normalizeExtractedLink(rawUrl: string): { url: string; host: string; key: string } | null {
  const cleaned = rawUrl
    .trim()
    .replace(/^[("'<\[]+/, '')
    .replace(/[\s"'<>)\],.;\\`*]+$/g, '');
  if (!/^https?:\/\//i.test(cleaned)) return null;
  if (SKIP_URL_RE.test(cleaned)) return null;

  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (!host || !host.includes('.')) return null;
    if (SKIP_HOSTS.has(host) || host.endsWith('.githubusercontent.com')) return null;
    if (STATIC_ASSET_EXT_RE.test(parsed.pathname)) return null;

    parsed.hash = '';
    const pathname = parsed.pathname.replace(/\/$/, '');
    const canonical =
      pathname && pathname !== '/'
        ? `${parsed.origin}${pathname}${parsed.search}`
        : `${parsed.origin}${parsed.search}`;

    return {
      url: canonical,
      host,
      key: canonical.toLowerCase(),
    };
  } catch {
    return null;
  }
}

function extractUrlsFromText(text: string): string[] {
  const matches = text.match(/https?:\/\/[a-zA-Z0-9.-]+\.[a-z]{2,}[^\s"'<>)\]`]*/gi) ?? [];
  return matches;
}

interface DiscoveredRepo {
  owner: string;
  name: string;
  fullName: string;
  repoUrl: string;
  defaultBranch: string;
  homepage: string | null;
  description: string | null;
  hasPages: boolean;
}

interface AccountLinkEntry {
  url: string;
  host: string;
  key: string;
  repos: Set<string>;
  sources: Set<string>;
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
      results[idx] = await worker(items[idx]!, idx);
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, () => next());
  await Promise.all(workers);
  return results;
}

async function fetchAccountRepos(username: string): Promise<{
  resolvedUsername: string;
  profileUrls: string[];
  repos: DiscoveredRepo[];
}> {
  const ghApiHeaders = { Accept: 'application/vnd.github+json' };
  const htmlHeaders = { Accept: 'text/html,application/xhtml+xml' };
  const profileUrls: string[] = [];
  let resolvedUsername = username;

  const [userApiBody, reposApiPage1] = await Promise.all([
    fetchSafeText(
      `https://api.github.com/users/${encodeURIComponent(username)}`,
      ghApiHeaders,
      3600,
    ),
    fetchSafeText(
      `https://api.github.com/users/${encodeURIComponent(username)}/repos?per_page=100&sort=updated&type=public&page=1`,
      ghApiHeaders,
      4500,
    ),
  ]);

  if (userApiBody) {
    try {
      const u = JSON.parse(userApiBody) as {
        login?: string;
        blog?: string | null;
        bio?: string | null;
      };
      if (typeof u.login === 'string' && u.login.trim()) {
        resolvedUsername = u.login.trim();
      }
      if (typeof u.blog === 'string' && u.blog.trim()) {
        const blogUrl = /^https?:\/\//i.test(u.blog.trim())
          ? u.blog.trim()
          : `https://${u.blog.trim()}`;
        profileUrls.push(blogUrl);
      }
      if (typeof u.bio === 'string' && u.bio.trim()) {
        profileUrls.push(...extractUrlsFromText(u.bio));
      }
    } catch {
      // ignore invalid JSON
    }
  }

  const repos: DiscoveredRepo[] = [];
  const seenFullNames = new Set<string>();

  if (reposApiPage1) {
    try {
      const parsed = JSON.parse(reposApiPage1) as Array<{
        name?: string;
        full_name?: string;
        html_url?: string;
        default_branch?: string;
        homepage?: string | null;
        description?: string | null;
        has_pages?: boolean;
        owner?: { login?: string };
      }>;
      if (Array.isArray(parsed)) {
        for (const r of parsed) {
          if (!r.name || !r.owner?.login) continue;
          const fullName = r.full_name || `${r.owner.login}/${r.name}`;
          const key = fullName.toLowerCase();
          if (seenFullNames.has(key)) continue;
          seenFullNames.add(key);
          repos.push({
            owner: r.owner.login,
            name: r.name,
            fullName,
            repoUrl: r.html_url || `https://github.com/${fullName}`,
            defaultBranch: r.default_branch || 'main',
            homepage: typeof r.homepage === 'string' && r.homepage.trim() ? r.homepage.trim() : null,
            description:
              typeof r.description === 'string' && r.description.trim()
                ? r.description.trim()
                : null,
            hasPages: Boolean(r.has_pages),
          });
        }
      }
    } catch {
      // ignore invalid JSON
    }
  }

  // Fallback to HTML scraping if GitHub API was rate-limited or empty
  if (repos.length === 0) {
    const [profileHtml, repoTabPage1, repoTabPage2] = await Promise.all([
      fetchSafeText(`https://github.com/${encodeURIComponent(username)}`, htmlHeaders, 4500),
      fetchSafeText(
        `https://github.com/${encodeURIComponent(username)}?tab=repositories&page=1`,
        htmlHeaders,
        4500,
      ),
      fetchSafeText(
        `https://github.com/${encodeURIComponent(username)}?tab=repositories&page=2`,
        htmlHeaders,
        4500,
      ),
    ]);

    if (profileHtml) {
      const $ = cheerio.load(profileHtml);
      $('.vcard-details a[href^="http"], article.markdown-body a[href^="http"]').each((_, el) => {
        const href = ($(el).attr('href') || '').trim();
        if (href) profileUrls.push(href);
      });
    }

    const ownerLower = username.toLowerCase();
    for (const html of [repoTabPage1, repoTabPage2]) {
      if (!html) continue;
      const $ = cheerio.load(html);
      $('a[itemprop="name codeRepository"], h3 a[href]').each((_, el) => {
        const href = ($(el).attr('href') || '').trim();
        const match = href.match(/^\/([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+)$/);
        if (!match) return;
        const [, owner, repoName] = match;
        if (!owner || !repoName) return;
        if (owner.toLowerCase() !== ownerLower) return;
        const fullName = `${owner}/${repoName}`;
        const key = fullName.toLowerCase();
        if (seenFullNames.has(key)) return;
        seenFullNames.add(key);

        const descText = $(el)
          .closest('li')
          .find('p[itemprop="description"]')
          .text()
          .trim();

        repos.push({
          owner,
          name: repoName,
          fullName,
          repoUrl: `https://github.com/${fullName}`,
          defaultBranch: 'main',
          homepage: null,
          description: descText || null,
          hasPages: repoName.toLowerCase().endsWith('.github.io'),
        });
      });
    }
  }

  return { resolvedUsername, profileUrls, repos };
}

export async function runGitHubAccountScan(params: {
  account: string;
  useremail?: string;
  extensionId?: string;
}): Promise<GitHubAccountScanResponse> {
  const parsedAccount = parseGitHubAccountInput(params.account);
  if (!parsedAccount) {
    throw new Error(
      'Please enter a valid GitHub username or profile link (e.g. xorynix or https://github.com/xorynix).',
    );
  }

  const useremail =
    typeof params.useremail === 'string' && params.useremail.includes('@')
      ? params.useremail.trim()
      : DEFAULT_SECURLY_EMAIL;
  const extensionId =
    typeof params.extensionId === 'string' && params.extensionId.trim()
      ? params.extensionId.trim()
      : DEFAULT_EXTENSION_ID;

  const { resolvedUsername, profileUrls, repos } = await fetchAccountRepos(parsedAccount);
  const accountUrl = `https://github.com/${resolvedUsername}`;

  if (repos.length === 0 && profileUrls.length === 0) {
    throw new Error(
      `No public repositories or links were found for GitHub account "${parsedAccount}". Double-check the username or try again if GitHub is rate-limiting requests.`,
    );
  }

  const linkMap = new Map<string, AccountLinkEntry>();
  const repoMetaByFullName = new Map<string, { name: string; repoUrl: string }>();

  const recordLink = (rawUrl: string, repoFullName: string, sourceTag: string) => {
    const norm = normalizeExtractedLink(rawUrl);
    if (!norm) return;
    const existing = linkMap.get(norm.key);
    if (existing) {
      existing.repos.add(repoFullName);
      existing.sources.add(sourceTag);
      return;
    }
    if (linkMap.size >= MAX_TOTAL_LINKS) return;
    linkMap.set(norm.key, {
      ...norm,
      repos: new Set([repoFullName]),
      sources: new Set([sourceTag]),
    });
  };

  // Profile links
  const profileLabel = `@${resolvedUsername} (Profile)`;
  for (const rawUrl of profileUrls) {
    recordLink(rawUrl, profileLabel, 'Profile');
  }

  // Record metadata-level links for all repos immediately
  for (const repo of repos) {
    repoMetaByFullName.set(repo.fullName, { name: repo.name, repoUrl: repo.repoUrl });
    if (repo.homepage) {
      const hp = /^https?:\/\//i.test(repo.homepage)
        ? repo.homepage
        : `https://${repo.homepage}`;
      recordLink(hp, repo.fullName, 'Homepage');
    }
    if (repo.description) {
      for (const u of extractUrlsFromText(repo.description)) {
        recordLink(u, repo.fullName, 'Description');
      }
    }
    const repoLower = repo.name.toLowerCase();
    const ownerLower = repo.owner.toLowerCase();
    if (repo.hasPages || repoLower === `${ownerLower}.github.io` || repoLower.endsWith('.github.io')) {
      const pagesUrl =
        repoLower === `${ownerLower}.github.io` || repoLower.endsWith('.github.io')
          ? `https://${repoLower}`
          : `https://${ownerLower}.github.io/${repo.name}`;
      recordLink(pagesUrl, repo.fullName, 'GitHub Pages');
    }
  }

  // Deep scan README & common link files for the most recently updated repos
  const reposToDeepScan = repos.slice(0, MAX_REPOS_DEEP_SCAN);
  await runWithConcurrency(reposToDeepScan, REPO_SCAN_CONCURRENCY, async (repo) => {
    if (linkMap.size >= MAX_TOTAL_LINKS) return;
    const branch = repo.defaultBranch || 'main';
    const [readmePrimary, readmeFallback, linksMd, mirrorsMd] = await Promise.all([
      fetchSafeText(
        `https://raw.githubusercontent.com/${repo.fullName}/${encodeURIComponent(branch)}/README.md`,
        undefined,
        RAW_TIMEOUT_MS,
      ),
      branch !== 'master'
        ? fetchSafeText(
            `https://raw.githubusercontent.com/${repo.fullName}/master/README.md`,
            undefined,
            2200,
          )
        : Promise.resolve(null),
      fetchSafeText(
        `https://raw.githubusercontent.com/${repo.fullName}/${encodeURIComponent(branch)}/LINKS.md`,
        undefined,
        1800,
      ),
      fetchSafeText(
        `https://raw.githubusercontent.com/${repo.fullName}/${encodeURIComponent(branch)}/MIRRORS.md`,
        undefined,
        1800,
      ),
    ]);

    const readme = readmePrimary || readmeFallback;
    if (readme) {
      for (const u of extractUrlsFromText(readme)) {
        recordLink(u, repo.fullName, 'README.md');
      }
    }
    if (linksMd) {
      for (const u of extractUrlsFromText(linksMd)) {
        recordLink(u, repo.fullName, 'LINKS.md');
      }
    }
    if (mirrorsMd) {
      for (const u of extractUrlsFromText(mirrorsMd)) {
        recordLink(u, repo.fullName, 'MIRRORS.md');
      }
    }
  });

  const entries = [...linkMap.values()];

  // Check every discovered link through Securly and return ALL of them marked with their repo
  const checkedRows = await runWithConcurrency(
    entries,
    SECURLY_CONCURRENCY,
    async (entry, idx): Promise<CheckedLinkResult> => {
      const repoList = [...entry.repos];
      const sourceTags = [...entry.sources].slice(0, 2).join(', ');
      const primaryRepo = repoList[0] ?? profileLabel;
      const repoDisplay =
        repoList.length === 1
          ? primaryRepo
          : `${primaryRepo} (+${repoList.length - 1} more)`;
      const hostProviderLabel = detectHostProviderLabel(entry.host);

      try {
        const securly = await checkSecurlyFilter({
          useremail,
          host: entry.host,
          url: entry.url,
          extensionId,
        });

        const categorized = categorizeLink({
          url: entry.url,
          host: entry.host,
          label: `${repoList.join(' ')} ${sourceTags}`,
          securlyCategories: securly.categories,
        });

        return {
          id: `acct-${resolvedUsername.toLowerCase()}-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
          input: entry.url,
          url: entry.url,
          host: entry.host,
          label: `${repoDisplay} · ${sourceTags}`,
          status: securly.status,
          bucket: categorized.bucket,
          bucketReason: `Repo: ${repoList.join(', ')} · ${hostProviderLabel}`,
          securlyCategories: securly.categories,
          detail: securly.detail,
          matched: securly.matched,
          raw: securly.raw,
          checkedAt: new Date().toISOString(),
        };
      } catch {
        return {
          id: `acct-${resolvedUsername.toLowerCase()}-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
          input: entry.url,
          url: entry.url,
          host: entry.host,
          label: `${repoDisplay} · ${sourceTags}`,
          status: 'unknown',
          bucket: 'other',
          bucketReason: `Repo: ${repoList.join(', ')} · ${hostProviderLabel}`,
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
    },
  );

  // Build per-repo summary counts
  const repoStats = new Map<string, { linksCount: number; unblockedCount: number }>();
  entries.forEach((entry, idx) => {
    const row = checkedRows[idx];
    const isAllowed = row?.status === 'allowed';
    for (const repoFullName of entry.repos) {
      const current = repoStats.get(repoFullName) ?? { linksCount: 0, unblockedCount: 0 };
      current.linksCount++;
      if (isAllowed) current.unblockedCount++;
      repoStats.set(repoFullName, current);
    }
  });

  const reposSummary: GitHubAccountRepoSummary[] = [...repoStats.entries()]
    .map(([fullName, stats]) => {
      const meta = repoMetaByFullName.get(fullName);
      return {
        fullName,
        name: meta?.name ?? fullName,
        repoUrl: meta?.repoUrl ?? accountUrl,
        linksCount: stats.linksCount,
        unblockedCount: stats.unblockedCount,
      };
    })
    .sort((a, b) => b.linksCount - a.linksCount || a.name.localeCompare(b.name));

  // Sort results with Unblocked first, then grouped by repo name
  const statusOrder: Record<CheckedLinkResult['status'], number> = {
    allowed: 0,
    warned: 1,
    unknown: 2,
    blocked: 3,
  };
  checkedRows.sort(
    (a, b) =>
      statusOrder[a.status] - statusOrder[b.status] || a.label.localeCompare(b.label),
  );

  return {
    account: resolvedUsername,
    accountUrl,
    totalReposFound: repos.length,
    reposScanned: reposToDeepScan.length,
    totalLinks: checkedRows.length,
    unblockedCount: checkedRows.filter((r) => r.status === 'allowed').length,
    blockedCount: checkedRows.filter((r) => r.status === 'blocked' || r.status === 'warned').length,
    reposSummary,
    results: checkedRows,
    useremail,
    extensionId,
  };
}
