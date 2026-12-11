import type { Request, Response } from 'express';
import { JSDELIVR_MIRROR_HOSTS } from '../src/constants/providers.ts';

const OWNER_RE = /^[a-zA-Z0-9-]{1,39}$/;
const REPO_RE = /^[a-zA-Z0-9._-]{1,100}$/;
const GITLAB_SEGMENT_RE = /^[a-zA-Z0-9._-]{1,120}$/;
const BRANCH_RE = /^[a-zA-Z0-9._/-]{1,160}$/;
const MAX_ASSET_BYTES = 25 * 1024 * 1024;
const MAX_TEXT_FILE_BYTES = 1.5 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 10000;

export type BuilderProvider = 'github' | 'gitlab';

export type BuilderFileKind =
  | 'html'
  | 'json'
  | 'js'
  | 'ts'
  | 'cpp'
  | 'rust'
  | 'python'
  | 'go'
  | 'java'
  | 'css'
  | 'markdown'
  | 'svg'
  | 'other';

export interface BuilderCodeRunResult {
  language: string;
  compiler: string;
  stdout: string;
  stderr: string;
  compilerMessage: string;
  exitCode: number;
  durationMs: number;
}

export interface RepoFileItem {
  path: string;
  kind: BuilderFileKind;
  ext: string;
  size?: number;
}

export interface BuiltMirrorLink {
  id: string;
  label: string;
  group: 'app' | 'pages' | 'jsdelivr' | 'cdn';
  host: string;
  url: string;
}

export interface GitHubBuildResult {
  id: string;
  provider?: BuilderProvider;
  projectPath?: string;
  owner: string;
  repo: string;
  name: string;
  description: string;
  repoUrl: string;
  branch: string;
  defaultBranch: string;
  entryPath: string;
  entryOptions: string[];
  files?: RepoFileItem[];
  hasStaticEntry: boolean;
  isUnbuiltSource: boolean;
  hasPages: boolean;
  homepageUrl: string | null;
  stars: number;
  language: string | null;
  previewUrl: string;
  mirrors: BuiltMirrorLink[];
  builtAt: string;
}

export interface BuilderFileContentResult {
  provider: BuilderProvider;
  projectPath: string;
  branch: string;
  path: string;
  ext: string;
  kind: BuilderFileKind;
  size: number;
  truncated: boolean;
  isBinary: boolean;
  content: string;
  formattedJson?: string;
  jsonError?: string;
  transpiledJs?: string;
  transpileError?: string;
}

const MIME_BY_EXT: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  xhtml: 'application/xhtml+xml; charset=utf-8',
  css: 'text/css; charset=utf-8',
  scss: 'text/plain; charset=utf-8',
  less: 'text/plain; charset=utf-8',
  js: 'application/javascript; charset=utf-8',
  mjs: 'application/javascript; charset=utf-8',
  cjs: 'application/javascript; charset=utf-8',
  jsx: 'text/plain; charset=utf-8',
  ts: 'text/plain; charset=utf-8',
  tsx: 'text/plain; charset=utf-8',
  mts: 'text/plain; charset=utf-8',
  cts: 'text/plain; charset=utf-8',
  json: 'application/json; charset=utf-8',
  jsonc: 'application/json; charset=utf-8',
  geojson: 'application/geo+json; charset=utf-8',
  map: 'application/json; charset=utf-8',
  cpp: 'text/plain; charset=utf-8',
  cc: 'text/plain; charset=utf-8',
  cxx: 'text/plain; charset=utf-8',
  'c++': 'text/plain; charset=utf-8',
  c: 'text/plain; charset=utf-8',
  h: 'text/plain; charset=utf-8',
  hpp: 'text/plain; charset=utf-8',
  hh: 'text/plain; charset=utf-8',
  hxx: 'text/plain; charset=utf-8',
  rs: 'text/plain; charset=utf-8',
  toml: 'text/plain; charset=utf-8',
  yaml: 'text/plain; charset=utf-8',
  yml: 'text/plain; charset=utf-8',
  py: 'text/plain; charset=utf-8',
  go: 'text/plain; charset=utf-8',
  java: 'text/plain; charset=utf-8',
  sh: 'text/plain; charset=utf-8',
  bat: 'text/plain; charset=utf-8',
  ps1: 'text/plain; charset=utf-8',
  xml: 'application/xml; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  ico: 'image/x-icon',
  bmp: 'image/bmp',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  eot: 'application/vnd.ms-fontobject',
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  flac: 'audio/flac',
  mp4: 'video/mp4',
  webm: 'video/webm',
  wasm: 'application/wasm',
  swf: 'application/x-shockwave-flash',
  unityweb: 'application/octet-stream',
  data: 'application/octet-stream',
  bin: 'application/octet-stream',
  pck: 'application/octet-stream',
  br: 'application/octet-stream',
  gz: 'application/gzip',
  zip: 'application/zip',
  pdf: 'application/pdf',
  txt: 'text/plain; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
  markdown: 'text/markdown; charset=utf-8',
  csv: 'text/csv; charset=utf-8',
  glsl: 'text/plain; charset=utf-8',
  frag: 'text/plain; charset=utf-8',
  vert: 'text/plain; charset=utf-8',
};

const BINARY_EXTS = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'avif',
  'ico',
  'bmp',
  'woff',
  'woff2',
  'ttf',
  'otf',
  'eot',
  'mp3',
  'ogg',
  'wav',
  'm4a',
  'flac',
  'mp4',
  'webm',
  'wasm',
  'swf',
  'unityweb',
  'data',
  'bin',
  'pck',
  'br',
  'gz',
  'zip',
  'pdf',
  'exe',
  'dll',
  'so',
  'dylib',
  'o',
  'a',
]);

export function extForPath(filePath: string): string {
  const clean = filePath.split('?')[0]?.split('#')[0] ?? '';
  const base = clean.split('/').pop() ?? '';
  const dotIdx = base.lastIndexOf('.');
  if (dotIdx === -1) return '';
  return base.slice(dotIdx + 1).toLowerCase();
}

export function classifyFileKind(filePath: string): BuilderFileKind {
  const ext = extForPath(filePath);
  if (ext === 'html' || ext === 'htm' || ext === 'xhtml') return 'html';
  if (ext === 'json' || ext === 'jsonc' || ext === 'geojson' || ext === 'map') return 'json';
  if (ext === 'js' || ext === 'mjs' || ext === 'cjs' || ext === 'jsx') return 'js';
  if (ext === 'ts' || ext === 'tsx' || ext === 'mts' || ext === 'cts') return 'ts';
  if (
    ext === 'cpp' ||
    ext === 'cc' ||
    ext === 'cxx' ||
    ext === 'c++' ||
    ext === 'c' ||
    ext === 'h' ||
    ext === 'hpp' ||
    ext === 'hh' ||
    ext === 'hxx'
  ) {
    return 'cpp';
  }
  if (ext === 'rs') return 'rust';
  if (ext === 'py') return 'python';
  if (ext === 'go') return 'go';
  if (ext === 'java') return 'java';
  if (ext === 'css' || ext === 'scss' || ext === 'less') return 'css';
  if (ext === 'md' || ext === 'markdown') return 'markdown';
  if (ext === 'svg') return 'svg';
  return 'other';
}

export function mimeForPath(filePath: string): string {
  const ext = extForPath(filePath);
  if (!ext) return 'text/plain; charset=utf-8';
  return MIME_BY_EXT[ext] || 'text/plain; charset=utf-8';
}

export function isValidBranch(branch: string): boolean {
  if (!branch || !BRANCH_RE.test(branch)) return false;
  if (branch.startsWith('/') || branch.endsWith('/') || branch.includes('..')) return false;
  return true;
}

export function isValidGitLabProjectPath(projectPath: string): boolean {
  const segments = projectPath.split('/').filter(Boolean);
  if (segments.length < 2 || segments.length > 10) return false;
  return segments.every(
    (seg) => seg !== '.' && seg !== '..' && GITLAB_SEGMENT_RE.test(seg),
  );
}

export function sanitizeRelPath(raw: string): string | null {
  const decoded = raw
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .trim();
  if (!decoded) return null;
  const segments = decoded.split('/').filter(Boolean);
  if (segments.length === 0) return null;
  for (const seg of segments) {
    if (seg === '.' || seg === '..' || /[\0\r\n]/.test(seg)) {
      return null;
    }
  }
  return segments.join('/');
}

export function encodeProjectB64(projectPath: string): string {
  return Buffer.from(projectPath, 'utf-8').toString('base64url');
}

function decodeProjectB64(raw: string): string | null {
  if (!raw || !/^[A-Za-z0-9_-]{3,400}$/.test(raw)) return null;
  try {
    const decoded = Buffer.from(raw, 'base64url').toString('utf-8');
    return isValidGitLabProjectPath(decoded) ? decoded : null;
  } catch {
    return null;
  }
}

export interface ParsedGitRepoUrl {
  provider: BuilderProvider;
  projectPath: string;
  owner: string;
  repo: string;
  branch?: string;
  subPath?: string;
  subPathIsDirectory?: boolean;
}

export function parseFlexibleGitUrl(raw: string): ParsedGitRepoUrl | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Support gitlab:owner/repo or gitlab:group/sub/repo shorthand
  if (/^gitlab:/i.test(trimmed)) {
    const rest = trimmed.slice('gitlab:'.length).replace(/\.git$/i, '').replace(/^\/+|\/+$/g, '');
    if (isValidGitLabProjectPath(rest)) {
      const parts = rest.split('/');
      const repo = parts[parts.length - 1]!;
      const owner = parts.slice(0, -1).join('/');
      return { provider: 'gitlab', projectPath: rest, owner, repo };
    }
    return null;
  }

  // Support shorthand owner/repo (defaults to GitHub)
  if (/^[a-zA-Z0-9-]{1,39}\/[a-zA-Z0-9._-]{1,100}$/.test(trimmed)) {
    const [owner, rawRepo] = trimmed.split('/');
    const repo = rawRepo!.replace(/\.git$/i, '');
    if (owner && repo && OWNER_RE.test(owner) && REPO_RE.test(repo)) {
      return {
        provider: 'github',
        projectPath: `${owner}/${repo}`,
        owner,
        repo,
      };
    }
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  const parts = parsed.pathname.split('/').filter(Boolean);

  // Support GitHub URLs: https://github.com/owner/repo(/tree|blob/branch/...)
  if (host === 'github.com' && parts.length >= 2) {
    const owner = parts[0]!;
    const repo = parts[1]!.replace(/\.git$/i, '');
    if (!OWNER_RE.test(owner) || !REPO_RE.test(repo)) return null;
    if ((parts[2] === 'blob' || parts[2] === 'tree') && parts[3] && isValidBranch(parts[3])) {
      const branch = parts[3];
      const rest = parts.slice(4).join('/');
      const subPath = rest ? sanitizeRelPath(rest) ?? undefined : undefined;
      return {
        provider: 'github',
        projectPath: `${owner}/${repo}`,
        owner,
        repo,
        branch,
        subPath,
        subPathIsDirectory: parts[2] === 'tree',
      };
    }
    return {
      provider: 'github',
      projectPath: `${owner}/${repo}`,
      owner,
      repo,
    };
  }

  // Support GitHub raw URLs: https://raw.githubusercontent.com/owner/repo/branch/path
  if (host === 'raw.githubusercontent.com' && parts.length >= 3) {
    const owner = parts[0]!;
    const repo = parts[1]!;
    const branch = parts[2]!;
    if (!OWNER_RE.test(owner) || !REPO_RE.test(repo) || !isValidBranch(branch)) return null;
    const rest = parts.slice(3).join('/');
    return {
      provider: 'github',
      projectPath: `${owner}/${repo}`,
      owner,
      repo,
      branch,
      subPath: rest ? sanitizeRelPath(rest) ?? undefined : undefined,
      subPathIsDirectory: false,
    };
  }

  // Support GitHub Pages URLs: https://owner.github.io(/repo/...)
  if (host.endsWith('.github.io')) {
    const owner = host.slice(0, -'.github.io'.length);
    if (!OWNER_RE.test(owner)) return null;
    const repo = parts.length >= 1 && REPO_RE.test(parts[0]!) ? parts[0]! : `${owner}.github.io`;
    return {
      provider: 'github',
      projectPath: `${owner}/${repo}`,
      owner,
      repo,
    };
  }

  // Support GitLab URLs: https://gitlab.com/group(/subgroup)/repo(/-/blob|tree|raw/branch/path)
  if (host === 'gitlab.com' && parts.length >= 2) {
    const dashIdx = parts.indexOf('-');
    const projectSegments = dashIdx >= 2 ? parts.slice(0, dashIdx) : parts;
    const cleanedSegments = [...projectSegments];
    const lastIdx = cleanedSegments.length - 1;
    cleanedSegments[lastIdx] = cleanedSegments[lastIdx]!.replace(/\.git$/i, '');

    const projectPath = cleanedSegments.join('/');
    if (!isValidGitLabProjectPath(projectPath)) return null;

    const repo = cleanedSegments[cleanedSegments.length - 1]!;
    const owner = cleanedSegments.slice(0, -1).join('/');

    if (dashIdx >= 2 && parts.length > dashIdx + 2) {
      const action = parts[dashIdx + 1];
      const branch = parts[dashIdx + 2]!;
      if (
        (action === 'blob' || action === 'tree' || action === 'raw') &&
        isValidBranch(branch)
      ) {
        const rest = parts.slice(dashIdx + 3).join('/');
        const subPath = rest ? sanitizeRelPath(rest) ?? undefined : undefined;
        return {
          provider: 'gitlab',
          projectPath,
          owner,
          repo,
          branch,
          subPath,
          subPathIsDirectory: action === 'tree',
        };
      }
    }

    return {
      provider: 'gitlab',
      projectPath,
      owner,
      repo,
    };
  }

  // Support GitLab Pages URLs: https://group.gitlab.io(/repo/...)
  if (host.endsWith('.gitlab.io')) {
    const owner = host.slice(0, -'.gitlab.io'.length);
    if (!GITLAB_SEGMENT_RE.test(owner)) return null;
    const repo =
      parts.length >= 1 && GITLAB_SEGMENT_RE.test(parts[0]!) ? parts[0]! : `${owner}.gitlab.io`;
    const projectPath = `${owner}/${repo}`;
    if (!isValidGitLabProjectPath(projectPath)) return null;
    return {
      provider: 'gitlab',
      projectPath,
      owner,
      repo,
    };
  }

  return null;
}

export function buildPreviewPath(params: {
  provider: BuilderProvider;
  projectPath: string;
  owner: string;
  repo: string;
  branch: string;
  entryPath: string;
}): string {
  const { provider, projectPath, owner, repo, branch, entryPath } = params;
  const encodedPath = entryPath
    .split('/')
    .map(encodeURIComponent)
    .join('/');
  if (provider === 'gitlab') {
    return `/api/github-builder/gl/${encodeProjectB64(projectPath)}/${encodeURIComponent(branch)}/${encodedPath}`;
  }
  return `/api/github-builder/run/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(branch)}/${encodedPath}`;
}

export function buildMirrorList(params: {
  provider: BuilderProvider;
  projectPath: string;
  owner: string;
  repo: string;
  branch: string;
  entryPath: string;
  homepageUrl: string | null;
}): BuiltMirrorLink[] {
  const { provider, projectPath, owner, repo, branch, entryPath, homepageUrl } = params;
  const previewUrl = buildPreviewPath({
    provider,
    projectPath,
    owner,
    repo,
    branch,
    entryPath,
  });

  if (provider === 'gitlab') {
    const topNamespace = projectPath.split('/')[0]?.toLowerCase() ?? owner.toLowerCase();
    const repoLower = repo.toLowerCase();
    const glPagesUrl =
      repoLower === `${topNamespace}.gitlab.io` || repoLower.endsWith('.gitlab.io')
        ? `https://${repoLower}/`
        : `https://${topNamespace}.gitlab.io/${repo}/`;

    const mirrors: BuiltMirrorLink[] = [
      {
        id: 'in-app',
        label: 'In-Site Built Preview',
        group: 'app',
        host: 'this site',
        url: previewUrl,
      },
      {
        id: 'gitlab-pages',
        label: 'GitLab Pages',
        group: 'pages',
        host: new URL(glPagesUrl).hostname,
        url: glPagesUrl,
      },
    ];

    if (homepageUrl) {
      try {
        const hp = new URL(homepageUrl);
        if (hp.protocol === 'https:' || hp.protocol === 'http:') {
          mirrors.push({
            id: 'homepage',
            label: 'Repo Homepage',
            group: 'pages',
            host: hp.hostname,
            url: hp.toString(),
          });
        }
      } catch {
        // ignore invalid homepage
      }
    }

    mirrors.push(
      {
        id: 'gitlab-raw',
        label: 'GitLab Direct Raw',
        group: 'cdn',
        host: 'gitlab.com',
        url: `https://gitlab.com/${projectPath}/-/raw/${branch}/${entryPath}`,
      },
      {
        id: 'gl-githack',
        label: 'RawGitHack GitLab (Live)',
        group: 'cdn',
        host: 'gl.githack.com',
        url: `https://gl.githack.com/${projectPath}/-/raw/${branch}/${entryPath}`,
      },
      {
        id: 'glcdn-githack',
        label: 'RawGitHack GitLab (CDN)',
        group: 'cdn',
        host: 'glcdn.githack.com',
        url: `https://glcdn.githack.com/${projectPath}/-/raw/${branch}/${entryPath}`,
      },
      {
        id: 'statically-gl',
        label: 'Statically CDN (GitLab)',
        group: 'cdn',
        host: 'cdn.statically.io',
        url: `https://cdn.statically.io/gl/${projectPath}/${branch}/${entryPath}`,
      },
    );

    return mirrors;
  }

  const ownerLower = owner.toLowerCase();
  const repoLower = repo.toLowerCase();
  const ghPagesUrl =
    repoLower === `${ownerLower}.github.io` || repoLower.endsWith('.github.io')
      ? `https://${repoLower}/`
      : `https://${ownerLower}.github.io/${repo}/`;

  const mirrors: BuiltMirrorLink[] = [
    {
      id: 'in-app',
      label: 'In-Site Built Preview',
      group: 'app',
      host: 'this site',
      url: previewUrl,
    },
    {
      id: 'github-pages',
      label: 'GitHub Pages',
      group: 'pages',
      host: new URL(ghPagesUrl).hostname,
      url: ghPagesUrl,
    },
  ];

  if (homepageUrl) {
    try {
      const hp = new URL(homepageUrl);
      if (hp.protocol === 'https:' || hp.protocol === 'http:') {
        mirrors.push({
          id: 'homepage',
          label: 'Repo Homepage',
          group: 'pages',
          host: hp.hostname,
          url: hp.toString(),
        });
      }
    } catch {
      // ignore invalid homepage
    }
  }

  for (const m of JSDELIVR_MIRROR_HOSTS) {
    mirrors.push({
      id: m.id,
      label: m.label,
      group: 'jsdelivr',
      host: m.host,
      url: `https://${m.host}/gh/${owner}/${repo}@${branch}/${entryPath}`,
    });
  }

  mirrors.push(
    {
      id: 'raw-githack',
      label: 'RawGitHack (Live)',
      group: 'cdn',
      host: 'raw.githack.com',
      url: `https://raw.githack.com/${owner}/${repo}/${branch}/${entryPath}`,
    },
    {
      id: 'rawcdn-githack',
      label: 'RawGitHack (CDN)',
      group: 'cdn',
      host: 'rawcdn.githack.com',
      url: `https://rawcdn.githack.com/${owner}/${repo}/${branch}/${entryPath}`,
    },
    {
      id: 'statically',
      label: 'Statically CDN',
      group: 'cdn',
      host: 'cdn.statically.io',
      url: `https://cdn.statically.io/gh/${owner}/${repo}/${branch}/${entryPath}`,
    },
  );

  return mirrors;
}

async function rawFileExists(
  provider: BuilderProvider,
  projectPath: string,
  branch: string,
  relPath: string,
): Promise<{ exists: boolean; sampleHtml?: string }> {
  const encodedPath = relPath.split('/').map(encodeURIComponent).join('/');
  const url =
    provider === 'gitlab'
      ? `https://gitlab.com/${projectPath}/-/raw/${encodeURIComponent(branch)}/${encodedPath}`
      : `https://raw.githubusercontent.com/${projectPath}/${encodeURIComponent(branch)}/${encodedPath}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const isHtml = /\.html?$/i.test(relPath);
    const res = await fetch(url, {
      method: isHtml ? 'GET' : 'HEAD',
      headers: {
        'User-Agent': 'SecurlyLinkInspector/1.0',
        ...(isHtml ? { Range: 'bytes=0-4095' } : {}),
      },
      signal: controller.signal,
    });
    if (!res.ok && res.status !== 206) return { exists: false };
    const sampleHtml = isHtml ? (await res.text()).slice(0, 4096) : undefined;
    return { exists: true, sampleHtml };
  } catch {
    return { exists: false };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchGitHubTree(
  owner: string,
  repo: string,
  branch: string,
): Promise<RepoFileItem[]> {
  const items: RepoFileItem[] = [];
  const seen = new Set<string>();

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    const treeRes = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
      {
        headers: {
          'User-Agent': 'SecurlyLinkInspector/1.0',
          Accept: 'application/vnd.github+json',
        },
        signal: controller.signal,
      },
    );
    clearTimeout(timer);

    if (treeRes.ok) {
      const json = (await treeRes.json()) as {
        tree?: Array<{ path?: string; type?: string; size?: number }>;
      };
      if (Array.isArray(json.tree)) {
        for (const node of json.tree) {
          if (node.type === 'blob' && node.path && !seen.has(node.path)) {
            seen.add(node.path);
            items.push({
              path: node.path,
              kind: classifyFileKind(node.path),
              ext: extForPath(node.path),
              size: typeof node.size === 'number' ? node.size : undefined,
            });
          }
        }
        return items;
      }
    }
  } catch {
    // fallback to root contents below
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    const dirRes = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents?ref=${encodeURIComponent(branch)}`,
      {
        headers: {
          'User-Agent': 'SecurlyLinkInspector/1.0',
          Accept: 'application/vnd.github+json',
        },
        signal: controller.signal,
      },
    );
    clearTimeout(timer);
    if (dirRes.ok) {
      const list = (await dirRes.json()) as Array<{
        type?: string;
        path?: string;
        size?: number;
      }>;
      if (Array.isArray(list)) {
        for (const entry of list) {
          if (entry.type === 'file' && entry.path && !seen.has(entry.path)) {
            seen.add(entry.path);
            items.push({
              path: entry.path,
              kind: classifyFileKind(entry.path),
              ext: extForPath(entry.path),
              size: typeof entry.size === 'number' ? entry.size : undefined,
            });
          }
        }
      }
    }
  } catch {
    // ignore
  }

  return items;
}

export async function fetchGitLabTree(projectPath: string, branch: string): Promise<RepoFileItem[]> {
  const items: RepoFileItem[] = [];
  const seen = new Set<string>();
  const encodedId = encodeURIComponent(projectPath);

  const pushNode = (node: { path?: string; type?: string }) => {
    if (node.type === 'blob' && node.path && !seen.has(node.path)) {
      seen.add(node.path);
      items.push({
        path: node.path,
        kind: classifyFileKind(node.path),
        ext: extForPath(node.path),
      });
    }
  };

  const fetchTreePage = async (opts: { path?: string; recursive?: boolean; page?: number }) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const params = new URLSearchParams({
        ref: branch,
        per_page: '100',
        page: String(opts.page ?? 1),
      });
      if (opts.recursive) params.set('recursive', 'true');
      if (opts.path) params.set('path', opts.path);
      const res = await fetch(
        `https://gitlab.com/api/v4/projects/${encodedId}/repository/tree?${params.toString()}`,
        {
          headers: { 'User-Agent': 'SecurlyLinkInspector/1.0' },
          signal: controller.signal,
        },
      );
      if (!res.ok) return { nodes: [] as Array<{ path?: string; type?: string }>, nextPage: '' };
      const nodes = (await res.json()) as Array<{ path?: string; type?: string }>;
      const nextPage = res.headers.get('x-next-page') || '';
      return { nodes: Array.isArray(nodes) ? nodes : [], nextPage };
    } catch {
      return { nodes: [] as Array<{ path?: string; type?: string }>, nextPage: '' };
    } finally {
      clearTimeout(timer);
    }
  };

  // 1. Always fetch root directory non-recursively first (GitLab recursive puts all folders before files)
  const root = await fetchTreePage({ recursive: false, page: 1 });
  const rootDirs: string[] = [];
  for (const node of root.nodes) {
    if (node.type === 'tree' && node.path) {
      rootDirs.push(node.path);
    } else {
      pushNode(node);
    }
  }

  // 2. Scan key source/web directories recursively in parallel (plus fallback to repo recursive pages)
  const priorityDirs = rootDirs
    .filter((d) =>
      /^(src|app|lib|include|public|docs|dist|build|web|assets|pages|scripts|examples|tests?)$/i.test(
        d,
      ),
    )
    .slice(0, 6);

  const dirsToScan = priorityDirs.length > 0 ? priorityDirs : rootDirs.slice(0, 4);
  await Promise.all(
    dirsToScan.map(async (dir) => {
      const sub = await fetchTreePage({ path: dir, recursive: true, page: 1 });
      for (const node of sub.nodes) pushNode(node);
      if (sub.nodes.every((n) => n.type === 'tree') && sub.nextPage) {
        const page2 = await fetchTreePage({ path: dir, recursive: true, page: Number(sub.nextPage) });
        for (const node of page2.nodes) pushNode(node);
      }
    }),
  );

  // 3. If still sparse (< 15 files), scan recursive pages 1..5 at repo root
  if (items.length < 15) {
    for (let page = 1; page <= 5; page++) {
      const res = await fetchTreePage({ recursive: true, page });
      if (res.nodes.length === 0) break;
      for (const node of res.nodes) pushNode(node);
      if (!res.nextPage || items.length >= 150) break;
    }
  }

  return items;
}

function prioritizeRepoFiles(files: RepoFileItem[], maxFiles = 300): RepoFileItem[] {
  const rankKind = (item: RepoFileItem): number => {
    const base = item.path.split('/').pop()?.toLowerCase() ?? '';
    if (item.path === 'index.html') return 0;
    if (item.kind === 'html') return 1;
    if (
      base === 'package.json' ||
      base === 'cargo.toml' ||
      base === 'tsconfig.json' ||
      base === 'cmakelists.txt'
    ) {
      return 2;
    }
    if (item.kind === 'ts' || item.kind === 'js') return 3;
    if (item.kind === 'rust' || item.kind === 'cpp') return 4;
    if (item.kind === 'json') return 5;
    if (base === 'readme.md') return 6;
    return 7;
  };

  return [...files]
    .sort((a, b) => {
      const ra = rankKind(a);
      const rb = rankKind(b);
      if (ra !== rb) return ra - rb;
      const depthA = a.path.split('/').length;
      const depthB = b.path.split('/').length;
      if (depthA !== depthB) return depthA - depthB;
      return a.path.localeCompare(b.path);
    })
    .slice(0, maxFiles);
}

function pickDefaultFileFromTree(
  files: RepoFileItem[],
  preferredSubPath?: string,
  subPathIsDirectory?: boolean,
): string | null {
  if (preferredSubPath && !subPathIsDirectory) {
    const exact = files.find((f) => f.path === preferredSubPath);
    if (exact) return exact.path;
  }

  const scoped =
    preferredSubPath && subPathIsDirectory
      ? files.filter((f) => f.path.startsWith(`${preferredSubPath.replace(/\/+$/, '')}/`))
      : files;

  const pool = scoped.length > 0 ? scoped : files;
  if (pool.length === 0) return null;

  const preferredPaths = [
    'index.html',
    'dist/index.html',
    'build/index.html',
    'public/index.html',
    'docs/index.html',
    'src/main.rs',
    'src/lib.rs',
    'main.cpp',
    'src/main.cpp',
    'main.c',
    'src/main.c',
    'src/index.ts',
    'src/main.ts',
    'index.ts',
    'main.ts',
    'app.ts',
    'src/App.tsx',
    'src/index.js',
    'src/main.js',
    'index.js',
    'main.js',
    'app.js',
    'package.json',
    'Cargo.toml',
    'tsconfig.json',
  ];

  for (const candidate of preferredPaths) {
    const found = pool.find((f) => f.path.toLowerCase() === candidate.toLowerCase());
    if (found) return found.path;
  }

  const firstHtml = pool.find((f) => f.kind === 'html');
  if (firstHtml) return firstHtml.path;

  const firstCodeOrJson = pool.find(
    (f) =>
      f.kind === 'ts' ||
      f.kind === 'js' ||
      f.kind === 'cpp' ||
      f.kind === 'rust' ||
      f.kind === 'json',
  );
  if (firstCodeOrJson) return firstCodeOrJson.path;

  return pool[0]!.path;
}

export async function buildGitHubLinkBundle(rawUrl: string): Promise<GitHubBuildResult> {
  const parsed = parseFlexibleGitUrl(rawUrl);
  if (!parsed) {
    throw new Error(
      'Please paste a valid GitHub or GitLab link (e.g. https://github.com/owner/repo, https://gitlab.com/group/repo, owner/repo, or a file URL).',
    );
  }

  const { provider, projectPath, owner, repo } = parsed;
  const repoUrl =
    provider === 'gitlab'
      ? `https://gitlab.com/${projectPath}`
      : `https://github.com/${owner}/${repo}`;

  let defaultBranch = parsed.branch || 'main';
  let description = '';
  let homepageUrl: string | null = null;
  let hasPages = false;
  let stars = 0;
  let language: string | null = null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5500);
    if (provider === 'gitlab') {
      const metaRes = await fetch(
        `https://gitlab.com/api/v4/projects/${encodeURIComponent(projectPath)}`,
        {
          headers: { 'User-Agent': 'SecurlyLinkInspector/1.0' },
          signal: controller.signal,
        },
      );
      clearTimeout(timer);
      if (metaRes.status === 404) {
        throw new Error(`GitLab project ${projectPath} was not found or is private.`);
      }
      if (metaRes.ok) {
        const meta = (await metaRes.json()) as {
          default_branch?: string;
          description?: string | null;
          star_count?: number;
        };
        if (meta.default_branch && isValidBranch(meta.default_branch)) {
          defaultBranch = meta.default_branch;
        }
        if (typeof meta.description === 'string') {
          description = meta.description.trim().slice(0, 280);
        }
        stars = typeof meta.star_count === 'number' ? meta.star_count : 0;
      }
    } else {
      const metaRes = await fetch(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
        {
          headers: {
            'User-Agent': 'SecurlyLinkInspector/1.0',
            Accept: 'application/vnd.github+json',
          },
          signal: controller.signal,
        },
      );
      clearTimeout(timer);
      if (metaRes.status === 404) {
        throw new Error(`Repository ${owner}/${repo} was not found or is private.`);
      }
      if (metaRes.ok) {
        const meta = (await metaRes.json()) as {
          default_branch?: string;
          description?: string | null;
          homepage?: string | null;
          has_pages?: boolean;
          stargazers_count?: number;
          language?: string | null;
        };
        if (meta.default_branch && isValidBranch(meta.default_branch)) {
          defaultBranch = meta.default_branch;
        }
        if (typeof meta.description === 'string') {
          description = meta.description.trim().slice(0, 280);
        }
        if (typeof meta.homepage === 'string' && /^https?:\/\//i.test(meta.homepage.trim())) {
          homepageUrl = meta.homepage.trim();
        }
        hasPages = Boolean(meta.has_pages);
        stars = typeof meta.stargazers_count === 'number' ? meta.stargazers_count : 0;
        language = typeof meta.language === 'string' ? meta.language : null;
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('not found')) {
      throw err;
    }
    // Continue gracefully on rate limit / timeout
  }

  const candidateSpecs: Array<{ branch: string; path: string }> = [];
  const hasExplicitFile = Boolean(parsed.subPath && !parsed.subPathIsDirectory);

  if (parsed.branch && parsed.subPath) {
    if (parsed.subPathIsDirectory) {
      candidateSpecs.push({
        branch: parsed.branch,
        path: `${parsed.subPath.replace(/\/+$/, '')}/index.html`,
      });
    } else {
      candidateSpecs.push({ branch: parsed.branch, path: parsed.subPath });
    }
  }
  if (parsed.branch && !hasExplicitFile) {
    candidateSpecs.push({ branch: parsed.branch, path: 'index.html' });
  }
  if (!hasExplicitFile) {
    if (provider === 'github') {
      candidateSpecs.push({ branch: 'gh-pages', path: 'index.html' });
    }
    candidateSpecs.push(
      { branch: defaultBranch, path: 'index.html' },
      { branch: defaultBranch, path: 'docs/index.html' },
      { branch: defaultBranch, path: 'dist/index.html' },
      { branch: defaultBranch, path: 'build/index.html' },
      { branch: defaultBranch, path: 'public/index.html' },
    );
    if (defaultBranch !== 'master') {
      candidateSpecs.push({ branch: 'master', path: 'index.html' });
    }
  }

  const seenSpecs = new Set<string>();
  const uniqueSpecs = candidateSpecs.filter((s) => {
    const k = `${s.branch}::${s.path}`;
    if (seenSpecs.has(k)) return false;
    seenSpecs.add(k);
    return true;
  });

  const checks = await Promise.all(
    uniqueSpecs.map(async (spec) => ({
      spec,
      result: await rawFileExists(provider, projectPath, spec.branch, spec.path),
    })),
  );

  const found = checks.filter((c) => c.result.exists);
  const unbuiltRe = /(?:^|\/)src\/[^?#"'`\s]+\.(?:jsx|tsx|ts|svelte)(?:$|\?|#)/i;

  const exactExplicitFound = hasExplicitFile
    ? found.find(
        (c) => c.spec.branch === (parsed.branch || defaultBranch) && c.spec.path === parsed.subPath,
      )
    : null;
  const bestBuiltHtml = found.find(
    (c) =>
      /\.html?$/i.test(c.spec.path) &&
      (!c.result.sampleHtml || !unbuiltRe.test(c.result.sampleHtml)),
  );
  const chosenHtmlOrExplicit = exactExplicitFound ?? bestBuiltHtml ?? found[0] ?? null;

  const chosenBranch = chosenHtmlOrExplicit?.spec.branch || parsed.branch || defaultBranch;

  // Fetch full recursive file tree for the active branch so HTML, JSON, JS, TS, C++, Rust all open cleanly
  const rawTreeFiles =
    provider === 'gitlab'
      ? await fetchGitLabTree(projectPath, chosenBranch)
      : await fetchGitHubTree(owner, repo, chosenBranch);

  const files = prioritizeRepoFiles(rawTreeFiles, 320);

  let chosenEntry: string;
  if (exactExplicitFound) {
    chosenEntry = exactExplicitFound.spec.path;
  } else if (hasExplicitFile && parsed.subPath) {
    chosenEntry = parsed.subPath;
  } else if (bestBuiltHtml) {
    chosenEntry = bestBuiltHtml.spec.path;
  } else {
    const fromTree = pickDefaultFileFromTree(files, parsed.subPath, parsed.subPathIsDirectory);
    chosenEntry = fromTree || chosenHtmlOrExplicit?.spec.path || 'index.html';
  }

  // Ensure chosenEntry is always in files & entryOptions
  const fileMap = new Map<string, RepoFileItem>();
  for (const f of files) {
    fileMap.set(f.path, f);
  }
  if (!fileMap.has(chosenEntry)) {
    fileMap.set(chosenEntry, {
      path: chosenEntry,
      kind: classifyFileKind(chosenEntry),
      ext: extForPath(chosenEntry),
    });
  }
  const mergedFiles = prioritizeRepoFiles([...fileMap.values()], 320);

  const entryOptionsSet = new Set<string>([chosenEntry]);
  for (const c of found) {
    if (c.spec.branch === chosenBranch) {
      entryOptionsSet.add(c.spec.path);
    }
  }
  for (const f of mergedFiles) {
    entryOptionsSet.add(f.path);
  }

  const entryOptions = [...entryOptionsSet].slice(0, 120);
  const chosenIsHtml = /\.html?$/i.test(chosenEntry);
  const hasStaticEntry = mergedFiles.some((f) => f.kind === 'html') || Boolean(chosenHtmlOrExplicit);
  const isUnbuiltSource = Boolean(
    chosenIsHtml &&
      chosenHtmlOrExplicit?.result.sampleHtml &&
      unbuiltRe.test(chosenHtmlOrExplicit.result.sampleHtml),
  );

  // Infer repo language if API omitted it (e.g. GitLab / rate limit)
  if (!language) {
    if (mergedFiles.some((f) => f.kind === 'rust')) language = 'Rust';
    else if (mergedFiles.some((f) => f.kind === 'cpp')) language = 'C++';
    else if (mergedFiles.some((f) => f.kind === 'ts')) language = 'TypeScript';
    else if (mergedFiles.some((f) => f.kind === 'js')) language = 'JavaScript';
    else if (mergedFiles.some((f) => f.kind === 'html')) language = 'HTML';
    else if (mergedFiles.some((f) => f.kind === 'json')) language = 'JSON';
  }

  const previewUrl = buildPreviewPath({
    provider,
    projectPath,
    owner,
    repo,
    branch: chosenBranch,
    entryPath: chosenEntry,
  });

  const mirrors = buildMirrorList({
    provider,
    projectPath,
    owner,
    repo,
    branch: chosenBranch,
    entryPath: chosenEntry,
    homepageUrl,
  });

  const formattedName = repo
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
    .slice(0, 80);

  return {
    id: `${provider === 'gitlab' ? 'glb' : 'ghb'}-${projectPath.toLowerCase().replace(/\//g, '-')}`,
    provider,
    projectPath,
    owner,
    repo,
    name: formattedName || repo,
    description:
      description ||
      `Built links & multi-language preview for ${projectPath} (${provider === 'gitlab' ? 'GitLab' : 'GitHub'})`,
    repoUrl,
    branch: chosenBranch,
    defaultBranch,
    entryPath: chosenEntry,
    entryOptions,
    files: mergedFiles,
    hasStaticEntry,
    isUnbuiltSource,
    hasPages,
    homepageUrl,
    stars,
    language,
    previewUrl,
    mirrors,
    builtAt: new Date().toISOString(),
  };
}

function getMountPrefix(
  provider: BuilderProvider,
  projectPath: string,
  owner: string,
  repo: string,
  branch: string,
): string {
  if (provider === 'gitlab') {
    return `/api/github-builder/gl/${encodeProjectB64(projectPath)}/${encodeURIComponent(branch)}`;
  }
  return `/api/github-builder/run/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(branch)}`;
}

function rewriteHtmlForBuilder(
  html: string,
  provider: BuilderProvider,
  projectPath: string,
  owner: string,
  repo: string,
  branch: string,
  relPath: string,
): string {
  const mountRoot = getMountPrefix(provider, projectPath, owner, repo, branch);
  const slashIdx = relPath.lastIndexOf('/');
  const dirPrefix =
    slashIdx >= 0
      ? `${relPath
          .slice(0, slashIdx)
          .split('/')
          .map(encodeURIComponent)
          .join('/')}/`
      : '';
  const baseHref = `${mountRoot}/${dirPrefix}`;

  let out = html;

  out = out.replace(
    /(\b(?:src|href|action|poster)\s*=\s*["'])\/(?!\/)/gi,
    `$1${mountRoot}/`,
  );

  if (!/<base\b/i.test(out)) {
    const baseTag = `<base href="${baseHref}">`;
    if (/<head\b[^>]*>/i.test(out)) {
      out = out.replace(/<head\b[^>]*>/i, (match) => `${match}\n${baseTag}`);
    } else if (/<html\b[^>]*>/i.test(out)) {
      out = out.replace(/<html\b[^>]*>/i, (match) => `${match}\n<head>${baseTag}</head>`);
    } else {
      out = `${baseTag}\n${out}`;
    }
  }

  return out;
}

export function buildRawUpstreamUrls(
  provider: BuilderProvider,
  projectPath: string,
  branch: string,
  encodedPath: string,
): string[] {
  if (provider === 'gitlab') {
    const encodedProject = encodeURIComponent(projectPath);
    const encodedFileParam = encodeURIComponent(decodeURIComponent(encodedPath));
    return [
      `https://gitlab.com/${projectPath}/-/raw/${encodeURIComponent(branch)}/${encodedPath}`,
      `https://gitlab.com/api/v4/projects/${encodedProject}/repository/files/${encodedFileParam}/raw?ref=${encodeURIComponent(branch)}`,
    ];
  }
  return [
    `https://raw.githubusercontent.com/${projectPath}/${encodeURIComponent(branch)}/${encodedPath}`,
    `https://cdn.jsdelivr.net/gh/${projectPath}@${encodeURIComponent(branch)}/${encodedPath}`,
  ];
}

export async function fetchUpstreamBuffer(
  upstreamUrls: string[],
): Promise<{ ok: true; buf: Buffer } | { ok: false; status: number; message: string }> {
  let saw404 = false;
  for (const targetUrl of upstreamUrls) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const upstream = await fetch(targetUrl, {
        method: 'GET',
        headers: {
          'User-Agent': 'SecurlyLinkInspector/1.0',
        },
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (upstream.status === 404) {
        saw404 = true;
        continue;
      }
      if (!upstream.ok) {
        continue;
      }

      const contentLength = Number(upstream.headers.get('content-length') || '0');
      if (Number.isFinite(contentLength) && contentLength > MAX_ASSET_BYTES) {
        return { ok: false, status: 413, message: 'Asset exceeds maximum preview size limit.' };
      }

      const buf = Buffer.from(await upstream.arrayBuffer());
      if (buf.byteLength > MAX_ASSET_BYTES) {
        return { ok: false, status: 413, message: 'Asset exceeds maximum preview size limit.' };
      }

      return { ok: true, buf };
    } catch {
      clearTimeout(timer);
    }
  }

  return {
    ok: false,
    status: saw404 ? 404 : 502,
    message: saw404 ? 'File not found in repository branch.' : 'Unable to fetch file from host.',
  };
}

export async function fetchBuilderFileContent(params: {
  provider: BuilderProvider;
  projectPath: string;
  branch: string;
  path: string;
  transpile?: boolean;
}): Promise<BuilderFileContentResult> {
  const { provider, projectPath, branch, transpile } = params;
  const relPath = sanitizeRelPath(params.path);
  if (!relPath) {
    throw new Error('Invalid file path.');
  }
  if (!isValidBranch(branch)) {
    throw new Error('Invalid branch name.');
  }
  if (provider === 'gitlab') {
    if (!isValidGitLabProjectPath(projectPath)) {
      throw new Error('Invalid GitLab project path.');
    }
  } else {
    const [owner = '', repo = ''] = projectPath.split('/');
    if (!OWNER_RE.test(owner) || !REPO_RE.test(repo) || projectPath.split('/').length !== 2) {
      throw new Error('Invalid GitHub repository.');
    }
  }

  const encodedPath = relPath.split('/').map(encodeURIComponent).join('/');
  const upstreamUrls = buildRawUpstreamUrls(provider, projectPath, branch, encodedPath);
  const fetched = await fetchUpstreamBuffer(upstreamUrls);
  if (!fetched.ok) {
    throw new Error(fetched.message);
  }

  const ext = extForPath(relPath);
  const kind = classifyFileKind(relPath);
  const size = fetched.buf.byteLength;
  const checkSlice = fetched.buf.subarray(0, 4096);
  const hasNullByte = checkSlice.includes(0);
  const isBinary = BINARY_EXTS.has(ext) || hasNullByte;

  if (isBinary) {
    return {
      provider,
      projectPath,
      branch,
      path: relPath,
      ext,
      kind,
      size,
      truncated: false,
      isBinary: true,
      content: '',
    };
  }

  const truncated = size > MAX_TEXT_FILE_BYTES;
  const textSlice = truncated ? fetched.buf.subarray(0, MAX_TEXT_FILE_BYTES) : fetched.buf;
  const content = textSlice.toString('utf-8');

  let formattedJson: string | undefined;
  let jsonError: string | undefined;
  if (kind === 'json') {
    try {
      const parsed = JSON.parse(content) as unknown;
      formattedJson = JSON.stringify(parsed, null, 2);
    } catch (err) {
      jsonError = err instanceof Error ? err.message : 'Invalid JSON syntax';
    }
  }

  let transpiledJs: string | undefined;
  let transpileError: string | undefined;
  if (transpile && (kind === 'js' || kind === 'ts')) {
    try {
      const esbuild = await import('esbuild');
      const loader =
        ext === 'tsx'
          ? 'tsx'
          : ext === 'ts' || ext === 'mts' || ext === 'cts'
            ? 'ts'
            : ext === 'jsx'
              ? 'jsx'
              : 'js';

      // Attempt multi-file bundling across sibling repo files first
      const vfsCache = new Map<string, string>();
      vfsCache.set(relPath, content);
      let fetchedCount = 0;

      const resolveRepoImport = async (spec: string, importerRel: string): Promise<string | null> => {
        if (fetchedCount >= 35) return null;
        const cleanSpec = spec.split('?')[0]?.split('#')[0] ?? '';
        if (!cleanSpec.startsWith('./') && !cleanSpec.startsWith('../') && !cleanSpec.startsWith('/')) {
          return null;
        }
        const baseDirParts = importerRel.split('/').slice(0, -1);
        const joinedParts = cleanSpec.startsWith('/')
          ? cleanSpec.slice(1).split('/')
          : [...baseDirParts, ...cleanSpec.split('/')];

        const resolvedParts: string[] = [];
        for (const part of joinedParts) {
          if (!part || part === '.') continue;
          if (part === '..') {
            resolvedParts.pop();
          } else {
            resolvedParts.push(part);
          }
        }
        const basePath = sanitizeRelPath(resolvedParts.join('/'));
        if (!basePath) return null;

        const candidates = [
          basePath,
          `${basePath}.ts`,
          `${basePath}.tsx`,
          `${basePath}.js`,
          `${basePath}.jsx`,
          `${basePath}.mjs`,
          `${basePath}.json`,
          `${basePath}/index.ts`,
          `${basePath}/index.tsx`,
          `${basePath}/index.js`,
        ];

        for (const cand of candidates) {
          if (vfsCache.has(cand)) return cand;
          const enc = cand.split('/').map(encodeURIComponent).join('/');
          const res = await fetchUpstreamBuffer(
            buildRawUpstreamUrls(provider, projectPath, branch, enc),
          );
          if (res.ok && res.buf.byteLength <= MAX_TEXT_FILE_BYTES) {
            fetchedCount++;
            vfsCache.set(cand, res.buf.toString('utf-8'));
            return cand;
          }
        }
        return null;
      };

      try {
        const bundled = await esbuild.build({
          stdin: {
            contents: content,
            resolveDir: '/',
            sourcefile: relPath,
            loader,
          },
          bundle: true,
          write: false,
          format: 'iife',
          target: 'es2020',
          plugins: [
            {
              name: 'repo-vfs',
              setup(build) {
                build.onResolve({ filter: /.*/ }, async (args) => {
                  if (args.kind === 'entry-point') return undefined;
                  const importer =
                    args.importer && args.importer !== '<stdin>'
                      ? args.importer.replace(/^repo-vfs:/, '')
                      : relPath;
                  const foundPath = await resolveRepoImport(args.path, importer);
                  if (foundPath) {
                    return { path: foundPath, namespace: 'repo-vfs' };
                  }
                  if (
                    !args.path.startsWith('./') &&
                    !args.path.startsWith('../') &&
                    !args.path.startsWith('/')
                  ) {
                    return { path: `https://esm.sh/${args.path}`, external: true };
                  }
                  return undefined;
                });

                build.onLoad({ filter: /.*/, namespace: 'repo-vfs' }, (args) => {
                  const source = vfsCache.get(args.path) ?? '';
                  const fileExt = extForPath(args.path);
                  const fileLoader =
                    fileExt === 'tsx'
                      ? 'tsx'
                      : fileExt === 'ts' || fileExt === 'mts' || fileExt === 'cts'
                        ? 'ts'
                        : fileExt === 'jsx'
                          ? 'jsx'
                          : fileExt === 'json'
                            ? 'json'
                            : fileExt === 'css'
                              ? 'text'
                              : 'js';
                  return { contents: source, loader: fileLoader };
                });
              },
            },
          ],
        });
        transpiledJs = bundled.outputFiles?.[0]?.text;
      } catch {
        // Fallback cleanly to single-file transpile if complex external dependencies cannot bundle
        const result = await esbuild.transform(content, {
          loader,
          format: 'iife',
          target: 'es2020',
        });
        transpiledJs = result.code;
      }
    } catch (err) {
      transpileError = err instanceof Error ? err.message : 'Failed to compile JS/TS';
    }
  }

  return {
    provider,
    projectPath,
    branch,
    path: relPath,
    ext,
    kind,
    size,
    truncated,
    isBinary: false,
    content,
    formattedJson,
    jsonError,
    transpiledJs,
    transpileError,
  };
}

const REMOTE_COMPILER_BY_EXT: Record<
  string,
  {
    language: string;
    godboltLang?: string;
    godboltCompiler?: string;
    godboltArgs?: string;
    wandboxCompiler: string;
    wandboxOptions?: string;
  }
> = {
  cpp: {
    language: 'C++',
    godboltLang: 'c++',
    godboltCompiler: 'g142',
    godboltArgs: '-std=c++20 -O2',
    wandboxCompiler: 'gcc-head',
    wandboxOptions: 'warning,gnu++20',
  },
  cc: {
    language: 'C++',
    godboltLang: 'c++',
    godboltCompiler: 'g142',
    godboltArgs: '-std=c++20 -O2',
    wandboxCompiler: 'gcc-head',
    wandboxOptions: 'warning,gnu++20',
  },
  cxx: {
    language: 'C++',
    godboltLang: 'c++',
    godboltCompiler: 'g142',
    godboltArgs: '-std=c++20 -O2',
    wandboxCompiler: 'gcc-head',
    wandboxOptions: 'warning,gnu++20',
  },
  'c++': {
    language: 'C++',
    godboltLang: 'c++',
    godboltCompiler: 'g142',
    godboltArgs: '-std=c++20 -O2',
    wandboxCompiler: 'gcc-head',
    wandboxOptions: 'warning,gnu++20',
  },
  c: {
    language: 'C',
    godboltLang: 'c',
    godboltCompiler: 'cg142',
    godboltArgs: '-O2',
    wandboxCompiler: 'gcc-head-c',
    wandboxOptions: 'warning',
  },
  rs: {
    language: 'Rust',
    wandboxCompiler: 'rust-1.100.0',
  },
  py: {
    language: 'Python',
    godboltLang: 'python',
    godboltCompiler: 'python313',
    wandboxCompiler: 'cpython-3.13.18',
  },
  go: {
    language: 'Go',
    godboltLang: 'go',
    godboltCompiler: 'gl12413',
    wandboxCompiler: 'go-1.27.4',
  },
  java: {
    language: 'Java',
    godboltLang: 'java',
    godboltCompiler: 'java2101',
    wandboxCompiler: 'openjdk-jdk-22+36',
  },
};

function joinGodboltLines(lines: Array<{ text?: string }> | undefined): string {
  if (!Array.isArray(lines)) return '';
  return lines
    .map((entry) => (typeof entry?.text === 'string' ? entry.text : ''))
    .join('\n');
}

async function runViaRustPlayground(
  code: string,
): Promise<BuilderCodeRunResult> {
  const start = Date.now();
  const res = await fetch('https://play.rust-lang.org/execute', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'SecurlyLinkInspector/1.0',
    },
    body: JSON.stringify({
      channel: 'stable',
      mode: 'debug',
      edition: '2021',
      crateType: 'bin',
      tests: false,
      code,
    }),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) {
    throw new Error(`Rust Playground returned HTTP ${res.status}.`);
  }
  const data = (await res.json()) as {
    success?: boolean;
    exitDetail?: string;
    stdout?: string;
    stderr?: string;
  };
  return {
    language: 'Rust',
    compiler: 'rustc (Rust Playground)',
    stdout: typeof data.stdout === 'string' ? data.stdout : '',
    stderr: '',
    compilerMessage: typeof data.stderr === 'string' ? data.stderr : '',
    exitCode: data.success ? 0 : 1,
    durationMs: Date.now() - start,
  };
}

async function runViaGodbolt(
  language: string,
  compilerId: string,
  lang: string,
  userArguments: string | undefined,
  code: string,
  stdin: string,
): Promise<BuilderCodeRunResult> {
  const start = Date.now();
  const res = await fetch(
    `https://godbolt.org/api/compiler/${encodeURIComponent(compilerId)}/compile`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': 'SecurlyLinkInspector/1.0',
      },
      body: JSON.stringify({
        source: code,
        lang,
        options: {
          userArguments: userArguments ?? '',
          executeParameters: { args: '', stdin },
          compilerOptions: { executorRequest: true },
        },
      }),
      signal: AbortSignal.timeout(20000),
    },
  );
  if (!res.ok) {
    throw new Error(`Compiler sandbox returned HTTP ${res.status}.`);
  }
  const data = (await res.json()) as {
    code?: number;
    timedOut?: boolean;
    didExecute?: boolean;
    stdout?: Array<{ text?: string }>;
    stderr?: Array<{ text?: string }>;
    buildResult?: {
      code?: number;
      stdout?: Array<{ text?: string }>;
      stderr?: Array<{ text?: string }>;
    };
  };

  const buildErr = [
    joinGodboltLines(data.buildResult?.stdout),
    joinGodboltLines(data.buildResult?.stderr),
  ]
    .filter((s) => s.trim().length > 0)
    .join('\n');

  const stdout = joinGodboltLines(data.stdout);
  const stderr = joinGodboltLines(data.stderr);
  const exitCode =
    typeof data.code === 'number'
      ? data.code
      : typeof data.buildResult?.code === 'number'
        ? data.buildResult.code
        : 0;

  return {
    language,
    compiler: `${compilerId} (Godbolt)`,
    stdout,
    stderr: data.timedOut ? `${stderr}\nExecution timed out.` : stderr,
    compilerMessage: buildErr,
    exitCode,
    durationMs: Date.now() - start,
  };
}

async function runViaWandbox(
  language: string,
  compiler: string,
  options: string | undefined,
  code: string,
  stdin: string,
): Promise<BuilderCodeRunResult> {
  const start = Date.now();
  const payload: Record<string, string> = { compiler, code, stdin };
  if (options) payload.options = options;

  const res = await fetch('https://wandbox.org/api/compile.json', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'SecurlyLinkInspector/1.0',
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) {
    throw new Error(`Remote sandbox returned HTTP ${res.status}.`);
  }
  const data = (await res.json()) as {
    status?: string | number;
    compiler_output?: string;
    compiler_error?: string;
    program_output?: string;
    program_error?: string;
    signal?: string;
  };
  const compilerMessage = [data.compiler_output, data.compiler_error]
    .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
    .join('\n')
    .trim();
  const stdout = typeof data.program_output === 'string' ? data.program_output : '';
  const stderr = [
    data.program_error,
    data.signal ? `Terminated by signal: ${data.signal}` : '',
  ]
    .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
    .join('\n');
  const exitCode = Number.isFinite(Number(data.status))
    ? Number(data.status)
    : compilerMessage && !stdout
      ? 1
      : 0;

  return {
    language,
    compiler,
    stdout,
    stderr,
    compilerMessage,
    exitCode,
    durationMs: Date.now() - start,
  };
}

export async function executeBuilderRemoteCode(params: {
  provider: BuilderProvider;
  projectPath: string;
  branch: string;
  path: string;
  stdin?: string;
}): Promise<BuilderCodeRunResult> {
  const { provider, projectPath, branch, stdin } = params;
  const relPath = sanitizeRelPath(params.path);
  if (!relPath) {
    throw new Error('Invalid file path.');
  }
  if (!isValidBranch(branch)) {
    throw new Error('Invalid branch name.');
  }
  if (provider === 'gitlab') {
    if (!isValidGitLabProjectPath(projectPath)) {
      throw new Error('Invalid GitLab project path.');
    }
  } else {
    const [owner = '', repo = ''] = projectPath.split('/');
    if (!OWNER_RE.test(owner) || !REPO_RE.test(repo) || projectPath.split('/').length !== 2) {
      throw new Error('Invalid GitHub repository.');
    }
  }

  const ext = extForPath(relPath);
  if (ext === 'h' || ext === 'hpp' || ext === 'hh' || ext === 'hxx') {
    return {
      language: 'C/C++ Header',
      compiler: 'gcc-head',
      stdout: '',
      stderr: '',
      compilerMessage:
        'Header files (.h / .hpp) declare types and signatures without an entry main() function. Select the corresponding .cpp or .c source file in the file bar to compile and run.',
      exitCode: 1,
      durationMs: 0,
    };
  }

  const target = REMOTE_COMPILER_BY_EXT[ext];
  if (!target) {
    throw new Error(`Remote compiler execution is not configured for .${ext || 'unknown'} files.`);
  }

  const encodedPath = relPath.split('/').map(encodeURIComponent).join('/');
  const fetched = await fetchUpstreamBuffer(
    buildRawUpstreamUrls(provider, projectPath, branch, encodedPath),
  );
  if (!fetched.ok) {
    throw new Error(fetched.message);
  }
  if (fetched.buf.byteLength > 300 * 1024) {
    throw new Error('Source file exceeds 300 KB sandbox limit.');
  }

  const code = fetched.buf.toString('utf-8');
  const safeStdin = typeof stdin === 'string' ? stdin.slice(0, 16384) : '';

  if (ext === 'rs') {
    try {
      return await runViaRustPlayground(code);
    } catch {
      return await runViaWandbox(
        target.language,
        target.wandboxCompiler,
        target.wandboxOptions,
        code,
        safeStdin,
      );
    }
  }

  if (target.godboltLang && target.godboltCompiler) {
    try {
      return await runViaGodbolt(
        target.language,
        target.godboltCompiler,
        target.godboltLang,
        target.godboltArgs,
        code,
        safeStdin,
      );
    } catch {
      return await runViaWandbox(
        target.language,
        target.wandboxCompiler,
        target.wandboxOptions,
        code,
        safeStdin,
      );
    }
  }

  return await runViaWandbox(
    target.language,
    target.wandboxCompiler,
    target.wandboxOptions,
    code,
    safeStdin,
  );
}

async function serveAssetInternal(
  provider: BuilderProvider,
  projectPath: string,
  owner: string,
  repo: string,
  branch: string,
  rawRest: string,
  res: Response,
): Promise<void> {
  const normalizedPath = sanitizeRelPath(rawRest || 'index.html');
  if (!normalizedPath) {
    res.status(400).send('Invalid file path.');
    return;
  }

  const finalPath = rawRest.endsWith('/') ? `${normalizedPath}/index.html` : normalizedPath;
  const encodedPath = finalPath.split('/').map(encodeURIComponent).join('/');
  const upstreamUrls = buildRawUpstreamUrls(provider, projectPath, branch, encodedPath);

  const fetched = await fetchUpstreamBuffer(upstreamUrls);
  if (!fetched.ok) {
    if (fetched.status === 404) {
      const lastSeg = finalPath.split('/').pop() ?? '';
      if (!lastSeg.includes('.') && !rawRest.endsWith('/')) {
        const mountRoot = getMountPrefix(provider, projectPath, owner, repo, branch);
        res.redirect(302, `${mountRoot}/${encodedPath}/index.html`);
        return;
      }
    }
    res
      .status(fetched.status)
      .type('text/html; charset=utf-8')
      .send(
        `<!doctype html><html><body style="font-family:system-ui,sans-serif;background:#09090b;color:#e4e4e7;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px;text-align:center"><div><h2 style="margin:0 0 8px;font-size:16px">File not found in build</h2><p style="margin:0;font-size:13px;color:#a1a1aa">Could not find <code>${finalPath.replace(/[<>&"']/g, '')}</code> on branch <code>${branch.replace(/[<>&"']/g, '')}</code>.</p></div></body></html>`,
      );
    return;
  }

  const mime = mimeForPath(finalPath);
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'public, max-age=300');

  if (mime.startsWith('text/html')) {
    const rewritten = rewriteHtmlForBuilder(
      fetched.buf.toString('utf-8'),
      provider,
      projectPath,
      owner,
      repo,
      branch,
      finalPath,
    );
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(rewritten);
    return;
  }

  res.setHeader('Content-Type', mime);
  res.setHeader('Content-Length', String(fetched.buf.byteLength));
  res.send(fetched.buf);
}

export async function serveGitHubBuilderAsset(req: Request, res: Response): Promise<void> {
  const owner = typeof req.params.owner === 'string' ? req.params.owner.trim() : '';
  const repo = typeof req.params.repo === 'string' ? req.params.repo.trim() : '';
  const branch = typeof req.params.branch === 'string' ? req.params.branch.trim() : '';
  const rawRest = typeof req.params[0] === 'string' ? req.params[0] : '';

  if (!OWNER_RE.test(owner) || !REPO_RE.test(repo) || !isValidBranch(branch)) {
    res.status(400).send('Invalid GitHub repository parameters.');
    return;
  }

  await serveAssetInternal('github', `${owner}/${repo}`, owner, repo, branch, rawRest, res);
}

export async function serveGitLabBuilderAsset(req: Request, res: Response): Promise<void> {
  const projectB64 = typeof req.params.projectB64 === 'string' ? req.params.projectB64.trim() : '';
  const branch = typeof req.params.branch === 'string' ? req.params.branch.trim() : '';
  const rawRest = typeof req.params[0] === 'string' ? req.params[0] : '';

  const projectPath = decodeProjectB64(projectB64);
  if (!projectPath || !isValidBranch(branch)) {
    res.status(400).send('Invalid GitLab project parameters.');
    return;
  }

  const parts = projectPath.split('/');
  const repo = parts[parts.length - 1]!;
  const owner = parts.slice(0, -1).join('/');
  await serveAssetInternal('gitlab', projectPath, owner, repo, branch, rawRest, res);
}

export function buildGitLabPreviewRedirect(projectB64: string, branch: string): string | null {
  const projectPath = decodeProjectB64(projectB64);
  if (!projectPath || !isValidBranch(branch)) return null;
  return `/api/github-builder/gl/${projectB64}/${encodeURIComponent(branch)}/index.html`;
}
