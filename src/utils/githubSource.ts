export interface ParsedGitHubRepo {
  id: string;
  owner: string;
  repo: string;
  fullName: string;
  repoUrl: string;
  defaultName: string;
  defaultTagline: string;
  defaultDescription: string;
}

const GITHUB_RESERVED_OWNERS = new Set([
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
  'issues',
  'login',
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
  'site',
  'solutions',
  'sponsors',
  'team',
  'topics',
  'trending',
  'users',
]);

export const GITHUB_OWNER_RE = /^[a-zA-Z0-9_.-]{1,60}$/;
export const GITHUB_REPO_RE = /^[a-zA-Z0-9_.-]{1,100}$/;
export const SOURCE_ID_RE = /^[a-z0-9][a-z0-9_-]{1,63}$/;
export const CANONICAL_GITHUB_URL_RE =
  /^https:\/\/github\.com\/[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/;

export function formatRepoDisplayName(repo: string): string {
  const cleaned = repo
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return repo.slice(0, 80);
  const titled = cleaned
    .split(' ')
    .map((word) => {
      if (word.length <= 2 || word === word.toUpperCase()) return word;
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(' ');
  return titled.slice(0, 80);
}

export function buildSourceIdFromRepo(owner: string, repo: string): string {
  const raw = `gh-${owner}-${repo}`
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[^a-z0-9]+/, '')
    .replace(/-+$/, '')
    .slice(0, 64);
  return raw.length >= 2 ? raw : 'gh-source';
}

export function parseGitHubRepoUrl(rawInput: string): ParsedGitHubRepo | null {
  const trimmed = rawInput.trim();
  if (!trimmed || trimmed.length > 300) return null;

  let candidate = trimmed;
  if (/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+(?:\.git)?\/?$/.test(candidate)) {
    candidate = `https://github.com/${candidate}`;
  } else if (/^(?:www\.)?github\.com\//i.test(candidate)) {
    candidate = `https://${candidate}`;
  } else if (!/^https?:\/\//i.test(candidate)) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  const host = parsed.hostname.toLowerCase();
  if (host !== 'github.com' && host !== 'www.github.com') return null;

  const segments = parsed.pathname
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);
  if (segments.length < 2) return null;

  const owner = segments[0]!;
  const repo = segments[1]!.replace(/\.git$/i, '');

  if (GITHUB_RESERVED_OWNERS.has(owner.toLowerCase())) return null;
  if (!GITHUB_OWNER_RE.test(owner) || !GITHUB_REPO_RE.test(repo)) return null;
  if (owner === '.' || owner === '..' || repo === '.' || repo === '..') return null;

  const repoUrl = `https://github.com/${owner}/${repo}`;
  if (repoUrl.length > 200 || !CANONICAL_GITHUB_URL_RE.test(repoUrl)) return null;

  const id = buildSourceIdFromRepo(owner, repo);
  if (!SOURCE_ID_RE.test(id)) return null;

  const fullName = `${owner}/${repo}`;
  const defaultName = formatRepoDisplayName(repo);
  const defaultTagline = `${fullName} · Custom GitHub Source`.slice(0, 140);
  const defaultDescription =
    `Pulls official links, README mirrors, active forks, and matching web deployments for ${fullName}.`.slice(
      0,
      400,
    );

  return {
    id,
    owner,
    repo,
    fullName,
    repoUrl,
    defaultName,
    defaultTagline,
    defaultDescription,
  };
}
