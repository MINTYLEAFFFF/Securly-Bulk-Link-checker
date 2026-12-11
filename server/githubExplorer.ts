import * as cheerio from 'cheerio';
import { assertSafePublicUrl } from './extractor.ts';

const API_TIMEOUT_MS = 5000;
const RAW_TIMEOUT_MS = 3800;
const MAX_API_BYTES = 750_000;
const MAX_FILE_BYTES = 250_000;
const MAX_REDIRECTS = 4;

const OWNER_RE = /^[a-zA-Z0-9](?:[a-zA-Z0-9_.-]{0,58}[a-zA-Z0-9])?$/;
const REPO_RE = /^[a-zA-Z0-9_.-]{1,100}$/;
const BRANCH_RE = /^[a-zA-Z0-9_./-]{1,80}$/;

const SKIP_LINK_RE =
  /(?:img\.shields\.io|shields\.io|badge\.fury\.io|badgen\.net|codecov\.io|travis-ci\.org|komarev\.com|github-readme-stats|skillicons\.dev|star-history\.com|contrib\.rocks|avatars\.githubusercontent\.com|user-images\.githubusercontent\.com|camo\.githubusercontent\.com|private-user-images\.githubusercontent\.com|w3\.org|schema\.org|ogp\.me|creativecommons\.org|opensource\.org\/licenses|fonts\.googleapis\.com|fonts\.gstatic\.com|heroku\.com\/deploy|render\.com\/deploy|vercel\.com\/new|app\.netlify\.com\/start|replit\.com\/github|glitch\.com\/edit|railway\.app\/template|github\.com|githubusercontent\.com|npmjs\.com)/i;

const STATIC_EXT_RE =
  /\.(?:svg|png|jpe?g|webp|gif|ico|woff2?|ttf|css|map|mp4|webm|mp3|pdf|zip|tar|gz|rar|7z|exe|apk|xml)(?:$|\?|#)/i;

export interface GitHubRepoCard {
  id: string;
  owner: string;
  name: string;
  fullName: string;
  description: string;
  htmlUrl: string;
  homepage: string | null;
  pagesUrl: string | null;
  hasPages: boolean;
  stars: number;
  forks: number;
  language: string | null;
  topics: string[];
  defaultBranch: string;
  updatedAt: string | null;
  isFork: boolean;
  archived: boolean;
  license: string | null;
  ownerAvatar: string | null;
  proxyTags: string[];
}

export interface GitHubUserCard {
  login: string;
  avatarUrl: string | null;
  htmlUrl: string;
  type: string;
}

export interface GitHubRepoSearchResponse {
  query: string;
  page: number;
  totalCount: number;
  usedFallback: boolean;
  items: GitHubRepoCard[];
}

export interface GitHubUserSearchResponse {
  query: string;
  page: number;
  totalCount: number;
  usedFallback: boolean;
  items: GitHubUserCard[];
}

export interface GitHubUserProfileResponse {
  login: string;
  name: string | null;
  avatarUrl: string | null;
  bio: string | null;
  blog: string | null;
  location: string | null;
  followers: number | null;
  following: number | null;
  publicRepos: number;
  htmlUrl: string;
  type: string;
  repos: GitHubRepoCard[];
}

export interface GitHubTreeEntry {
  name: string;
  path: string;
  type: 'dir' | 'file' | 'symlink' | 'submodule';
  size: number;
}

export interface GitHubExtractedLink {
  url: string;
  host: string;
  source: string;
}

export interface GitHubForkSummary {
  owner: string;
  name: string;
  fullName: string;
  htmlUrl: string;
  homepage: string | null;
  pagesUrl: string;
  stars: number;
  updatedAt: string | null;
}

export interface GitHubRepoDetailResponse {
  repo: GitHubRepoCard & {
    openIssues: number;
    watchers: number;
    parentFullName: string | null;
  };
  branch: string;
  path: string;
  entries: GitHubTreeEntry[];
  readme: string | null;
  extractedLinks: GitHubExtractedLink[];
  recentForks: GitHubForkSummary[];
}

export interface GitHubFileContentResponse {
  owner: string;
  repo: string;
  branch: string;
  path: string;
  name: string;
  size: number;
  truncated: boolean;
  isBinary: boolean;
  content: string;
  rawUrl: string;
}

export function isValidGitHubOwner(value: string): boolean {
  return OWNER_RE.test(value) && !value.includes('..');
}

export function isValidGitHubRepo(value: string): boolean {
  return REPO_RE.test(value) && !value.includes('..') && value !== '.' && value !== '..';
}

export function sanitizeGitHubBranch(value?: string): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!BRANCH_RE.test(trimmed) || trimmed.includes('..')) return null;
  return trimmed;
}

export function sanitizeGitHubPath(value?: string): string {
  if (!value) return '';
  const cleaned = value
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .replace(/\/+$/, '');
  if (!cleaned) return '';
  const segments = cleaned.split('/').filter((s) => s.length > 0 && s !== '.');
  if (segments.some((s) => s === '..')) {
    throw new Error('Invalid repository path.');
  }
  return segments.join('/');
}

async function readBounded(
  response: Response,
  maxBytes: number,
): Promise<{ text: string; bytes: number; truncated: boolean; isBinary: boolean }> {
  if (!response.body) return { text: '', bytes: 0, truncated: false, isBinary: false };
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;

  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      const remaining = maxBytes - total;
      if (value.byteLength > remaining) {
        chunks.push(value.subarray(0, remaining));
        total += remaining;
        truncated = true;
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
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }

  // Detect null bytes in sample to identify binary files
  const sampleLen = Math.min(merged.byteLength, 2048);
  let isBinary = false;
  for (let i = 0; i < sampleLen; i++) {
    if (merged[i] === 0) {
      isBinary = true;
      break;
    }
  }

  return {
    text: isBinary ? '' : new TextDecoder('utf-8', { fatal: false }).decode(merged),
    bytes: total,
    truncated,
    isBinary,
  };
}

async function fetchSafe(
  initialUrl: string,
  headers?: Record<string, string>,
  timeoutMs = API_TIMEOUT_MS,
  maxBytes = MAX_API_BYTES,
): Promise<{ ok: boolean; status: number; text: string; bytes: number; truncated: boolean; isBinary: boolean } | null> {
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
      if (!response.ok) {
        return { ok: false, status: response.status, text: '', bytes: 0, truncated: false, isBinary: false };
      }
      const data = await readBounded(response, maxBytes);
      return { ok: true, status: response.status, ...data };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

function detectProxyTags(text: string): string[] {
  const lower = text.toLowerCase();
  const tags: string[] = [];
  if (/\bultraviolet\b|uv\.bundle|titaniumnetwork/.test(lower)) tags.push('Ultraviolet');
  if (/\bscramjet\b/.test(lower)) tags.push('Scramjet');
  if (/\brammerhead\b/.test(lower)) tags.push('Rammerhead');
  if (/\bwisp\b|bare-mux|epoxy|libcurl/.test(lower)) tags.push('Wisp');
  if (/\binterstellar\b/.test(lower)) tags.push('Interstellar');
  if (/\bdogeub\b|doge\s*unblocker/.test(lower)) tags.push('DogeUB');
  if (/\bshuttle\b/.test(lower)) tags.push('Shuttle');
  if (tags.length === 0 && /\b(proxy|unblocker|bypass|stealth|cloak)\b/.test(lower)) {
    tags.push('Proxy');
  }
  if (/\b(unblocked\s*games?|ubg|html5\s*games?|emulator|ruffle|flash\s*games?)\b/.test(lower)) {
    tags.push('Games');
  }
  return tags.slice(0, 3);
}

function computePagesUrl(owner: string, repo: string): string {
  const o = owner.toLowerCase();
  const r = repo.toLowerCase();
  if (r === `${o}.github.io` || r.endsWith('.github.io')) {
    return `https://${r}`;
  }
  return `https://${o}.github.io/${repo}`;
}

function normalizeHomepage(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!parsed.hostname.includes('.')) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

interface RawApiRepo {
  id?: number;
  name?: string;
  full_name?: string;
  description?: string | null;
  html_url?: string;
  homepage?: string | null;
  has_pages?: boolean;
  stargazers_count?: number;
  forks_count?: number;
  open_issues_count?: number;
  watchers_count?: number;
  language?: string | null;
  topics?: string[];
  default_branch?: string;
  updated_at?: string | null;
  pushed_at?: string | null;
  fork?: boolean;
  archived?: boolean;
  license?: { spdx_id?: string | null; name?: string | null } | null;
  owner?: { login?: string; avatar_url?: string | null };
  parent?: { full_name?: string | null } | null;
}

function mapApiRepo(raw: RawApiRepo): GitHubRepoCard | null {
  const owner = raw.owner?.login;
  const name = raw.name;
  if (!owner || !name) return null;
  const fullName = raw.full_name || `${owner}/${name}`;
  const description = (raw.description || '').trim();
  const topics = Array.isArray(raw.topics) ? raw.topics.slice(0, 8) : [];
  const homepage = normalizeHomepage(raw.homepage);
  const hasPages = Boolean(raw.has_pages) || name.toLowerCase().endsWith('.github.io');
  const pagesUrl = hasPages ? computePagesUrl(owner, name) : null;
  const combinedText = `${fullName} ${description} ${topics.join(' ')}`;

  return {
    id: String(raw.id ?? fullName),
    owner,
    name,
    fullName,
    description,
    htmlUrl: raw.html_url || `https://github.com/${fullName}`,
    homepage,
    pagesUrl,
    hasPages,
    stars: typeof raw.stargazers_count === 'number' ? raw.stargazers_count : 0,
    forks: typeof raw.forks_count === 'number' ? raw.forks_count : 0,
    language: raw.language || null,
    topics,
    defaultBranch: raw.default_branch || 'main',
    updatedAt: raw.pushed_at || raw.updated_at || null,
    isFork: Boolean(raw.fork),
    archived: Boolean(raw.archived),
    license:
      raw.license?.spdx_id && raw.license.spdx_id !== 'NOASSERTION'
        ? raw.license.spdx_id
        : raw.license?.name || null,
    ownerAvatar: raw.owner?.avatar_url || null,
    proxyTags: detectProxyTags(combinedText),
  };
}

function extractLiveLinks(sources: Array<{ text: string; label: string }>): GitHubExtractedLink[] {
  const out: GitHubExtractedLink[] = [];
  const seen = new Set<string>();

  for (const { text, label } of sources) {
    if (!text) continue;
    const matches = text.match(/https?:\/\/[a-zA-Z0-9.-]+\.[a-z]{2,}[^\s"'<>)\]`]*/gi) ?? [];
    for (const raw of matches) {
      const cleaned = raw.trim().replace(/[\s"'<>)\],.;\\`*]+$/g, '');
      if (SKIP_LINK_RE.test(cleaned)) continue;
      try {
        const parsed = new URL(cleaned);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
        const host = parsed.hostname.toLowerCase();
        if (!host.includes('.') || host === 'example.com' || host === 'localhost') continue;
        if (STATIC_EXT_RE.test(parsed.pathname)) continue;
        parsed.hash = '';
        const canonical = parsed.toString().replace(/\/$/, '');
        const key = canonical.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ url: canonical, host, source: label });
        if (out.length >= 60) return out;
      } catch {
        // skip invalid
      }
    }
  }
  return out;
}

export async function searchGitHubRepos(params: {
  query: string;
  sort?: 'best' | 'stars' | 'updated' | 'forks';
  language?: string;
  includeForks?: boolean;
  page?: number;
}): Promise<GitHubRepoSearchResponse> {
  const baseQuery = params.query.trim().slice(0, 180) || 'web proxy unblocker';
  const page = Math.max(1, Math.min(Math.floor(params.page ?? 1), 20));
  const language = (params.language ?? '').trim().slice(0, 32);
  const sort = params.sort ?? 'stars';

  let fullQuery = baseQuery;
  if (language && !/\blanguage:/i.test(fullQuery)) {
    fullQuery += ` language:${language}`;
  }
  if (params.includeForks && !/\bfork:/i.test(fullQuery)) {
    fullQuery += ' fork:true';
  }

  const sortParam = sort === 'best' ? '' : `&sort=${encodeURIComponent(sort)}&order=desc`;
  const apiUrl = `https://api.github.com/search/repositories?q=${encodeURIComponent(fullQuery)}&per_page=24&page=${page}${sortParam}`;
  const apiRes = await fetchSafe(apiUrl, { Accept: 'application/vnd.github+json' });

  if (apiRes?.ok) {
    try {
      const json = JSON.parse(apiRes.text) as {
        total_count?: number;
        items?: RawApiRepo[];
      };
      const items = (json.items ?? [])
        .map(mapApiRepo)
        .filter((r): r is GitHubRepoCard => r !== null);
      return {
        query: baseQuery,
        page,
        totalCount: typeof json.total_count === 'number' ? json.total_count : items.length,
        usedFallback: false,
        items,
      };
    } catch {
      // fall through to HTML fallback
    }
  }

  // HTML scraping fallback when GitHub API hits unauthenticated rate limit
  const ghSort = sort === 'best' ? '' : `&s=${encodeURIComponent(sort)}&o=desc`;
  const htmlUrl = `https://github.com/search?q=${encodeURIComponent(fullQuery)}&type=repositories&p=${page}${ghSort}`;
  const htmlRes = await fetchSafe(htmlUrl, { Accept: 'text/html,application/xhtml+xml' }, 5500);
  const fallbackItems: GitHubRepoCard[] = [];
  const seen = new Set<string>();

  if (htmlRes?.ok) {
    const $ = cheerio.load(htmlRes.text);
    const embeddedRaw = $('script[data-target="react-app.embeddedData"]').first().text();
    if (embeddedRaw) {
      try {
        const embedded = JSON.parse(embeddedRaw) as {
          payload?: {
            result_count?: number;
            results?: Array<{
              hl_name?: string;
              hl_trunc_description?: string | null;
              followers?: number;
              language?: string | null;
              topics?: string[];
              repo?: {
                repository?: {
                  owner_login?: string;
                  name?: string;
                  updated_at?: string;
                  fork?: boolean;
                  archived?: boolean;
                };
              };
            }>;
          };
        };
        for (const r of embedded.payload?.results ?? []) {
          const cleanName = (r.hl_name || '').replace(/<\/?em>/g, '').trim();
          const [ownerFromHl, repoFromHl] = cleanName.split('/');
          const owner = r.repo?.repository?.owner_login || ownerFromHl;
          const name = r.repo?.repository?.name || repoFromHl;
          if (!owner || !name) continue;
          const fullName = `${owner}/${name}`;
          if (seen.has(fullName.toLowerCase())) continue;
          seen.add(fullName.toLowerCase());
          const desc = (r.hl_trunc_description || '').replace(/<[^>]+>/g, '').trim();
          const topics = Array.isArray(r.topics) ? r.topics.slice(0, 8) : [];
          const hasPages = name.toLowerCase().endsWith('.github.io');
          fallbackItems.push({
            id: fullName,
            owner,
            name,
            fullName,
            description: desc,
            htmlUrl: `https://github.com/${fullName}`,
            homepage: null,
            pagesUrl: hasPages ? computePagesUrl(owner, name) : null,
            hasPages,
            stars: typeof r.followers === 'number' ? r.followers : 0,
            forks: 0,
            language: r.language || null,
            topics,
            defaultBranch: 'main',
            updatedAt: r.repo?.repository?.updated_at || null,
            isFork: Boolean(r.repo?.repository?.fork),
            archived: Boolean(r.repo?.repository?.archived),
            license: null,
            ownerAvatar: `https://github.com/${owner}.png?size=64`,
            proxyTags: detectProxyTags(`${fullName} ${desc} ${topics.join(' ')}`),
          });
        }
        if (fallbackItems.length > 0) {
          return {
            query: baseQuery,
            page,
            totalCount: embedded.payload?.result_count ?? fallbackItems.length,
            usedFallback: true,
            items: fallbackItems,
          };
        }
      } catch {
        // continue to anchor scan
      }
    }

    $('a[href]').each((_, el) => {
      if (fallbackItems.length >= 24) return false;
      const href = ($(el).attr('href') || '').trim();
      const match = href.match(/^\/([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+)$/);
      if (!match) return;
      const [, owner, name] = match;
      if (!owner || !name) return;
      if (
        ['features', 'explore', 'topics', 'sponsors', 'login', 'signup', 'settings', 'about', 'pricing', 'security', 'marketplace'].includes(
          owner.toLowerCase(),
        )
      ) {
        return;
      }
      const fullName = `${owner}/${name}`;
      if (seen.has(fullName.toLowerCase())) return;
      seen.add(fullName.toLowerCase());
      fallbackItems.push({
        id: fullName,
        owner,
        name,
        fullName,
        description: '',
        htmlUrl: `https://github.com/${fullName}`,
        homepage: null,
        pagesUrl: name.toLowerCase().endsWith('.github.io') ? computePagesUrl(owner, name) : null,
        hasPages: name.toLowerCase().endsWith('.github.io'),
        stars: 0,
        forks: 0,
        language: null,
        topics: [],
        defaultBranch: 'main',
        updatedAt: null,
        isFork: false,
        archived: false,
        license: null,
        ownerAvatar: `https://github.com/${owner}.png?size=64`,
        proxyTags: detectProxyTags(fullName),
      });
      return;
    });
  }

  return {
    query: baseQuery,
    page,
    totalCount: fallbackItems.length,
    usedFallback: true,
    items: fallbackItems,
  };
}

export async function searchGitHubUsers(params: {
  query: string;
  page?: number;
}): Promise<GitHubUserSearchResponse> {
  const q = params.query.trim().slice(0, 120);
  if (!q) {
    return { query: '', page: 1, totalCount: 0, usedFallback: false, items: [] };
  }
  const page = Math.max(1, Math.min(Math.floor(params.page ?? 1), 15));
  const apiRes = await fetchSafe(
    `https://api.github.com/search/users?q=${encodeURIComponent(q)}&per_page=24&page=${page}`,
    { Accept: 'application/vnd.github+json' },
  );

  if (apiRes?.ok) {
    try {
      const json = JSON.parse(apiRes.text) as {
        total_count?: number;
        items?: Array<{
          login?: string;
          avatar_url?: string | null;
          html_url?: string;
          type?: string;
        }>;
      };
      const items: GitHubUserCard[] = (json.items ?? [])
        .filter((u): u is { login: string; avatar_url?: string | null; html_url?: string; type?: string } => Boolean(u.login))
        .map((u) => ({
          login: u.login,
          avatarUrl: u.avatar_url || `https://github.com/${u.login}.png?size=64`,
          htmlUrl: u.html_url || `https://github.com/${u.login}`,
          type: u.type || 'User',
        }));
      return {
        query: q,
        page,
        totalCount: typeof json.total_count === 'number' ? json.total_count : items.length,
        usedFallback: false,
        items,
      };
    } catch {
      // fall through
    }
  }

  return {
    query: q,
    page,
    totalCount: 0,
    usedFallback: true,
    items: [],
  };
}

export async function getGitHubUserProfile(username: string): Promise<GitHubUserProfileResponse> {
  if (!isValidGitHubOwner(username)) {
    throw new Error('Invalid GitHub username.');
  }

  const ghHeaders = { Accept: 'application/vnd.github+json' };
  const [userRes, reposRes] = await Promise.all([
    fetchSafe(`https://api.github.com/users/${encodeURIComponent(username)}`, ghHeaders),
    fetchSafe(
      `https://api.github.com/users/${encodeURIComponent(username)}/repos?per_page=60&sort=updated&type=public`,
      ghHeaders,
    ),
  ]);

  let login = username;
  let name: string | null = null;
  let avatarUrl: string | null = `https://github.com/${username}.png?size=128`;
  let bio: string | null = null;
  let blog: string | null = null;
  let location: string | null = null;
  let followers: number | null = null;
  let following: number | null = null;
  let publicRepos = 0;
  let type = 'User';
  const repos: GitHubRepoCard[] = [];

  if (userRes?.ok) {
    try {
      const u = JSON.parse(userRes.text) as {
        login?: string;
        name?: string | null;
        avatar_url?: string | null;
        bio?: string | null;
        blog?: string | null;
        location?: string | null;
        followers?: number;
        following?: number;
        public_repos?: number;
        type?: string;
      };
      if (u.login) login = u.login;
      name = u.name || null;
      avatarUrl = u.avatar_url || avatarUrl;
      bio = u.bio || null;
      blog = normalizeHomepage(u.blog);
      location = u.location || null;
      followers = typeof u.followers === 'number' ? u.followers : null;
      following = typeof u.following === 'number' ? u.following : null;
      publicRepos = typeof u.public_repos === 'number' ? u.public_repos : 0;
      type = u.type || 'User';
    } catch {
      // ignore
    }
  }

  if (reposRes?.ok) {
    try {
      const list = JSON.parse(reposRes.text) as RawApiRepo[];
      if (Array.isArray(list)) {
        for (const r of list) {
          const mapped = mapApiRepo(r);
          if (mapped) repos.push(mapped);
        }
      }
    } catch {
      // ignore
    }
  }

  // HTML fallback for repos when rate-limited
  if (repos.length === 0) {
    const htmlRes = await fetchSafe(
      `https://github.com/${encodeURIComponent(username)}?tab=repositories`,
      { Accept: 'text/html,application/xhtml+xml' },
    );
    if (htmlRes?.ok) {
      const $ = cheerio.load(htmlRes.text);
      const seen = new Set<string>();
      const ownerLower = username.toLowerCase();
      $('a[itemprop="name codeRepository"], h3 a[href]').each((_, el) => {
        const href = ($(el).attr('href') || '').trim();
        const match = href.match(/^\/([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+)$/);
        if (!match) return;
        const [, own, repoName] = match;
        if (!own || !repoName || own.toLowerCase() !== ownerLower) return;
        const fullName = `${own}/${repoName}`;
        if (seen.has(fullName.toLowerCase())) return;
        seen.add(fullName.toLowerCase());
        const desc = $(el).closest('li').find('p[itemprop="description"]').text().trim();
        const lang = $(el).closest('li').find('[itemprop="programmingLanguage"]').text().trim() || null;
        const hasPages = repoName.toLowerCase().endsWith('.github.io');
        repos.push({
          id: fullName,
          owner: own,
          name: repoName,
          fullName,
          description: desc,
          htmlUrl: `https://github.com/${fullName}`,
          homepage: null,
          pagesUrl: hasPages ? computePagesUrl(own, repoName) : null,
          hasPages,
          stars: 0,
          forks: 0,
          language: lang,
          topics: [],
          defaultBranch: 'main',
          updatedAt: null,
          isFork: false,
          archived: false,
          license: null,
          ownerAvatar: avatarUrl,
          proxyTags: detectProxyTags(`${fullName} ${desc}`),
        });
      });
    }
  }

  return {
    login,
    name,
    avatarUrl,
    bio,
    blog,
    location,
    followers,
    following,
    publicRepos: Math.max(publicRepos, repos.length),
    htmlUrl: `https://github.com/${login}`,
    type,
    repos,
  };
}

export async function getGitHubRepoDetail(params: {
  owner: string;
  repo: string;
  branch?: string;
  path?: string;
}): Promise<GitHubRepoDetailResponse> {
  const { owner, repo } = params;
  if (!isValidGitHubOwner(owner) || !isValidGitHubRepo(repo)) {
    throw new Error('Invalid GitHub repository owner or name.');
  }

  const safePath = sanitizeGitHubPath(params.path);
  const requestedBranch = sanitizeGitHubBranch(params.branch);
  const ghHeaders = { Accept: 'application/vnd.github+json' };
  const htmlHeaders = { Accept: 'text/html,application/xhtml+xml' };
  const fullNameSlug = `${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

  const repoApiRes = await fetchSafe(`https://api.github.com/repos/${fullNameSlug}`, ghHeaders);
  let repoCard: GitHubRepoDetailResponse['repo'];

  if (repoApiRes?.ok) {
    const raw = JSON.parse(repoApiRes.text) as RawApiRepo;
    const mapped = mapApiRepo(raw);
    if (!mapped) throw new Error('Unable to parse repository metadata.');
    repoCard = {
      ...mapped,
      openIssues: typeof raw.open_issues_count === 'number' ? raw.open_issues_count : 0,
      watchers: typeof raw.watchers_count === 'number' ? raw.watchers_count : mapped.stars,
      parentFullName: raw.parent?.full_name || null,
    };
  } else {
    // Fallback metadata from GitHub HTML page
    const pageHtml = await fetchSafe(`https://github.com/${fullNameSlug}`, htmlHeaders);
    if (!pageHtml?.ok) {
      throw new Error(`Repository ${owner}/${repo} was not found or is private.`);
    }
    const $ = cheerio.load(pageHtml.text);
    const metaDesc = ($('meta[name="description"]').attr('content') || '').trim();
    const cleanedDesc = metaDesc
      .replace(new RegExp(`\\s*-\\s*${owner}/${repo}\\s*$`, 'i'), '')
      .trim();
    const sidebarLink = normalizeHomepage($('.BorderGrid-cell a[role="link"][href^="http"]').first().attr('href'));
    const hasPages = repo.toLowerCase().endsWith('.github.io');
    repoCard = {
      id: `${owner}/${repo}`,
      owner,
      name: repo,
      fullName: `${owner}/${repo}`,
      description: cleanedDesc,
      htmlUrl: `https://github.com/${owner}/${repo}`,
      homepage: sidebarLink,
      pagesUrl: hasPages ? computePagesUrl(owner, repo) : null,
      hasPages,
      stars: 0,
      forks: 0,
      language: null,
      topics: [],
      defaultBranch: 'main',
      updatedAt: null,
      isFork: false,
      archived: false,
      license: null,
      ownerAvatar: `https://github.com/${owner}.png?size=64`,
      proxyTags: detectProxyTags(`${owner}/${repo} ${cleanedDesc}`),
      openIssues: 0,
      watchers: 0,
      parentFullName: null,
    };
  }

  const branch = requestedBranch || repoCard.defaultBranch || 'main';
  const encodedPath = safePath
    ? '/' + safePath.split('/').map(encodeURIComponent).join('/')
    : '';
  const isRoot = safePath === '';

  const [contentsRes, readmeMainRes, readmeAltRes, linksMdRes, mirrorsMdRes, forksApiRes, forksHtmlRes] =
    await Promise.all([
      fetchSafe(
        `https://api.github.com/repos/${fullNameSlug}/contents${encodedPath}?ref=${encodeURIComponent(branch)}`,
        ghHeaders,
      ),
      isRoot
        ? fetchSafe(
            `https://raw.githubusercontent.com/${fullNameSlug}/${encodeURIComponent(branch)}/README.md`,
            undefined,
            RAW_TIMEOUT_MS,
            MAX_FILE_BYTES,
          )
        : Promise.resolve(null),
      isRoot && branch !== 'master'
        ? fetchSafe(
            `https://raw.githubusercontent.com/${fullNameSlug}/master/README.md`,
            undefined,
            2600,
            MAX_FILE_BYTES,
          )
        : Promise.resolve(null),
      isRoot
        ? fetchSafe(
            `https://raw.githubusercontent.com/${fullNameSlug}/${encodeURIComponent(branch)}/LINKS.md`,
            undefined,
            2200,
            120_000,
          )
        : Promise.resolve(null),
      isRoot
        ? fetchSafe(
            `https://raw.githubusercontent.com/${fullNameSlug}/${encodeURIComponent(branch)}/MIRRORS.md`,
            undefined,
            2200,
            120_000,
          )
        : Promise.resolve(null),
      isRoot
        ? fetchSafe(
            `https://api.github.com/repos/${fullNameSlug}/forks?sort=newest&per_page=15`,
            ghHeaders,
            3400,
          )
        : Promise.resolve(null),
      isRoot
        ? fetchSafe(
            `https://github.com/${fullNameSlug}/forks?include=active&page=1`,
            htmlHeaders,
            3600,
          )
        : Promise.resolve(null),
    ]);

  const entries: GitHubTreeEntry[] = [];
  if (contentsRes?.ok) {
    try {
      const parsed = JSON.parse(contentsRes.text) as unknown;
      if (Array.isArray(parsed)) {
        for (const item of parsed as Array<{
          name?: string;
          path?: string;
          type?: string;
          size?: number;
        }>) {
          if (!item.name || !item.path) continue;
          const kind =
            item.type === 'dir' || item.type === 'symlink' || item.type === 'submodule'
              ? item.type
              : 'file';
          entries.push({
            name: item.name,
            path: item.path,
            type: kind,
            size: typeof item.size === 'number' ? item.size : 0,
          });
        }
      }
    } catch {
      // ignore
    }
  }

  entries.sort((a, b) => {
    if (a.type === 'dir' && b.type !== 'dir') return -1;
    if (a.type !== 'dir' && b.type === 'dir') return 1;
    return a.name.localeCompare(b.name);
  });

  const readme = (readmeMainRes?.ok ? readmeMainRes.text : null) ?? (readmeAltRes?.ok ? readmeAltRes.text : null);

  const linkSources: Array<{ text: string; label: string }> = [];
  if (repoCard.homepage) linkSources.push({ text: repoCard.homepage, label: 'Homepage' });
  if (repoCard.pagesUrl) linkSources.push({ text: repoCard.pagesUrl, label: 'GitHub Pages' });
  if (repoCard.description) linkSources.push({ text: repoCard.description, label: 'Description' });
  if (readme) linkSources.push({ text: readme, label: 'README.md' });
  if (linksMdRes?.ok) linkSources.push({ text: linksMdRes.text, label: 'LINKS.md' });
  if (mirrorsMdRes?.ok) linkSources.push({ text: mirrorsMdRes.text, label: 'MIRRORS.md' });

  const extractedLinks = extractLiveLinks(linkSources);

  const recentForks: GitHubForkSummary[] = [];
  const seenForks = new Set<string>();
  if (forksApiRes?.ok) {
    try {
      const list = JSON.parse(forksApiRes.text) as RawApiRepo[];
      if (Array.isArray(list)) {
        for (const f of list) {
          if (!f.owner?.login || !f.name) continue;
          const fn = f.full_name || `${f.owner.login}/${f.name}`;
          if (seenForks.has(fn.toLowerCase())) continue;
          seenForks.add(fn.toLowerCase());
          recentForks.push({
            owner: f.owner.login,
            name: f.name,
            fullName: fn,
            htmlUrl: f.html_url || `https://github.com/${fn}`,
            homepage: normalizeHomepage(f.homepage),
            pagesUrl: computePagesUrl(f.owner.login, f.name),
            stars: typeof f.stargazers_count === 'number' ? f.stargazers_count : 0,
            updatedAt: f.pushed_at || f.updated_at || null,
          });
        }
      }
    } catch {
      // ignore
    }
  } else if (forksHtmlRes?.ok) {
    const $ = cheerio.load(forksHtmlRes.text);
    const ownerLower = owner.toLowerCase();
    $('a[href]').each((_, el) => {
      if (recentForks.length >= 15) return false;
      const href = ($(el).attr('href') || '').trim();
      const match = href.match(/^\/([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+)$/);
      if (!match) return;
      const [, fOwner, fRepo] = match;
      if (!fOwner || !fRepo || fOwner.toLowerCase() === ownerLower) return;
      if (
        ['features', 'explore', 'topics', 'sponsors', 'login', 'settings', 'about', 'pricing', 'security', 'marketplace'].includes(
          fOwner.toLowerCase(),
        )
      ) {
        return;
      }
      const fn = `${fOwner}/${fRepo}`;
      if (seenForks.has(fn.toLowerCase())) return;
      seenForks.add(fn.toLowerCase());
      recentForks.push({
        owner: fOwner,
        name: fRepo,
        fullName: fn,
        htmlUrl: `https://github.com/${fn}`,
        homepage: null,
        pagesUrl: computePagesUrl(fOwner, fRepo),
        stars: 0,
        updatedAt: null,
      });
      return;
    });
  }

  return {
    repo: repoCard,
    branch,
    path: safePath,
    entries,
    readme,
    extractedLinks,
    recentForks,
  };
}

export async function getGitHubFileContent(params: {
  owner: string;
  repo: string;
  branch?: string;
  path: string;
}): Promise<GitHubFileContentResponse> {
  const { owner, repo } = params;
  if (!isValidGitHubOwner(owner) || !isValidGitHubRepo(repo)) {
    throw new Error('Invalid GitHub repository owner or name.');
  }
  const safePath = sanitizeGitHubPath(params.path);
  if (!safePath) {
    throw new Error('Please specify a file path.');
  }
  const branch = sanitizeGitHubBranch(params.branch) || 'main';
  const encodedPath = safePath.split('/').map(encodeURIComponent).join('/');
  const rawUrl = `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(branch)}/${encodedPath}`;

  const res = await fetchSafe(rawUrl, { Accept: 'text/plain,*/*' }, RAW_TIMEOUT_MS, MAX_FILE_BYTES);
  if (!res?.ok) {
    throw new Error(`Unable to load file "${safePath}" from ${owner}/${repo}@${branch}.`);
  }

  const name = safePath.split('/').pop() || safePath;
  return {
    owner,
    repo,
    branch,
    path: safePath,
    name,
    size: res.bytes,
    truncated: res.truncated,
    isBinary: res.isBinary,
    content: res.text,
    rawUrl,
  };
}
