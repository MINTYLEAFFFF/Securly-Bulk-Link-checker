import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Request, Response } from 'express';
import {
  buildRawUpstreamUrls,
  extForPath,
  fetchGitHubTree,
  fetchGitLabTree,
  fetchUpstreamBuffer,
  isValidBranch,
  mimeForPath,
  parseFlexibleGitUrl,
  sanitizeRelPath,
  type BuilderProvider,
  type RepoFileItem,
} from './githubBuilder.ts';

const DEPLOY_BASE_DIR = path.resolve(process.cwd(), '.deployed-sites');
const DEPLOY_ID_RE = /^[a-z0-9-]{4,64}$/;
const MAX_DEPLOY_FILES = 400;
const MAX_SINGLE_FILE_BYTES = 8 * 1024 * 1024;
const MAX_TOTAL_SITE_BYTES = 45 * 1024 * 1024;
const DOWNLOAD_CONCURRENCY = 8;

export interface DeployedSiteMeta {
  id: string;
  name: string;
  provider: BuilderProvider;
  projectPath: string;
  owner: string;
  repo: string;
  repoUrl: string;
  branch: string;
  deployedAt: string;
  fileCount: number;
  totalBytes: number;
  entryPath: string;
  htmlPages: string[];
  bundledScripts: number;
  siteUrl: string;
  rootPrefixStripped: string | null;
}

function isValidDeployId(id: string): boolean {
  return DEPLOY_ID_RE.test(id);
}

function confinePath(baseDir: string, relPath: string): string | null {
  const normalizedBase = path.resolve(baseDir);
  const resolved = path.resolve(normalizedBase, relPath);
  if (resolved !== normalizedBase && !resolved.startsWith(normalizedBase + path.sep)) {
    return null;
  }
  return resolved;
}

function makeDeployId(repoName: string, customName?: string): string {
  const rawSlug = (customName?.trim() || repoName)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
  const baseSlug = rawSlug.length >= 2 ? rawSlug : 'site';
  const suffix = crypto.randomBytes(3).toString('hex');
  return `${baseSlug}-${suffix}`.slice(0, 64);
}

async function runPool<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, idx: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;

  async function next(): Promise<void> {
    while (true) {
      const idx = cursor++;
      if (idx >= items.length) break;
      results[idx] = await worker(items[idx]!, idx);
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, Math.max(1, items.length)) }, () => next()),
  );
  return results;
}

async function fetchExtendedGitLabTree(projectPath: string, branch: string): Promise<RepoFileItem[]> {
  const initial = await fetchGitLabTree(projectPath, branch);
  const items = [...initial];
  const seen = new Set(items.map((i) => i.path));

  // If sparse, paginate deeper via recursive tree API so multi-page sites include assets
  if (items.length < 40) {
    const encodedId = encodeURIComponent(projectPath);
    for (let page = 1; page <= 8; page++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const res = await fetch(
          `https://gitlab.com/api/v4/projects/${encodedId}/repository/tree?ref=${encodeURIComponent(branch)}&recursive=true&per_page=100&page=${page}`,
          {
            headers: { 'User-Agent': 'SecurlyLinkInspector/1.0' },
            signal: controller.signal,
          },
        );
        clearTimeout(timer);
        if (!res.ok) break;
        const nodes = (await res.json()) as Array<{ path?: string; type?: string }>;
        if (!Array.isArray(nodes) || nodes.length === 0) break;
        for (const node of nodes) {
          if (node.type === 'blob' && node.path && !seen.has(node.path)) {
            seen.add(node.path);
            items.push({
              path: node.path,
              kind: 'other',
              ext: extForPath(node.path),
            });
          }
        }
        const nextPage = res.headers.get('x-next-page');
        if (!nextPage || items.length >= MAX_DEPLOY_FILES) break;
      } catch {
        clearTimeout(timer);
        break;
      }
    }
  }

  return items;
}

function shouldSkipDeployPath(relPath: string, size?: number): boolean {
  const lower = relPath.toLowerCase();
  if (
    lower.startsWith('.git/') ||
    lower.includes('/.git/') ||
    lower.startsWith('node_modules/') ||
    lower.includes('/node_modules/')
  ) {
    return true;
  }
  if (
    (lower.endsWith('package-lock.json') ||
      lower.endsWith('yarn.lock') ||
      lower.endsWith('pnpm-lock.yaml') ||
      lower.endsWith('bun.lock')) &&
    (size ?? 0) > 250 * 1024
  ) {
    return true;
  }
  if (typeof size === 'number' && size > MAX_SINGLE_FILE_BYTES) {
    return true;
  }
  return false;
}

function chooseSitePrefix(
  paths: string[],
  preferredSubPath?: string,
  subPathIsDirectory?: boolean,
): string | null {
  if (preferredSubPath && subPathIsDirectory) {
    const cleaned = preferredSubPath.replace(/^\/+|\/+$/g, '');
    if (cleaned && paths.some((p) => p.startsWith(`${cleaned}/`))) {
      return cleaned;
    }
  }

  const lowerMap = new Set(paths.map((p) => p.toLowerCase()));
  if (lowerMap.has('index.html')) {
    return null;
  }

  for (const dir of ['dist', 'build', 'public', 'docs', 'site', 'out', 'web']) {
    if (lowerMap.has(`${dir}/index.html`)) {
      return dir;
    }
  }

  const firstHtml = paths.find((p) => /\.html?$/i.test(p));
  if (firstHtml && firstHtml.includes('/')) {
    const parent = firstHtml.slice(0, firstHtml.lastIndexOf('/'));
    if (parent && !parent.includes('test')) {
      return parent;
    }
  }

  return null;
}

async function bundleHtmlModuleScripts(
  filesDir: string,
  deployId: string,
  savedPaths: Set<string>,
): Promise<number> {
  let bundledCount = 0;
  let esbuild: typeof import('esbuild') | null = null;
  const htmlFiles = [...savedPaths].filter((p) => /\.html?$/i.test(p));

  const resolveLocalFile = (candidate: string): string | null => {
    const clean = sanitizeRelPath(candidate);
    if (!clean) return null;
    const tries = [
      clean,
      `${clean}.ts`,
      `${clean}.tsx`,
      `${clean}.js`,
      `${clean}.jsx`,
      `${clean}.mjs`,
      `${clean}.json`,
      `${clean}.css`,
      `${clean}/index.ts`,
      `${clean}/index.tsx`,
      `${clean}/index.js`,
      `${clean}/index.jsx`,
    ];
    for (const t of tries) {
      if (savedPaths.has(t)) return t;
    }
    return null;
  };

  for (const htmlRel of htmlFiles) {
    const absHtml = confinePath(filesDir, htmlRel);
    if (!absHtml) continue;
    let htmlText = '';
    try {
      htmlText = await fs.readFile(absHtml, 'utf-8');
    } catch {
      continue;
    }

    const scriptRegex =
      /<script\b([^>]*?)\bsrc\s*=\s*(["'])([^"']+)\2([^>]*)>\s*<\/script>/gi;
    const matches = [...htmlText.matchAll(scriptRegex)];
    if (matches.length === 0) continue;

    let modifiedHtml = htmlText;
    const htmlDir = htmlRel.includes('/') ? htmlRel.slice(0, htmlRel.lastIndexOf('/')) : '';

    for (const match of matches) {
      const fullTag = match[0];
      const beforeAttrs = match[1] ?? '';
      const rawSrc = match[3] ?? '';
      const afterAttrs = match[4] ?? '';
      const attrs = `${beforeAttrs} ${afterAttrs}`;

      if (!rawSrc || /^https?:\/\//i.test(rawSrc) || rawSrc.startsWith('//')) continue;

      const isModule = /\btype\s*=\s*["']module["']/i.test(attrs);
      const isTranspilable = /\.(?:tsx?|jsx|mjs)(?:$|\?|#)/i.test(rawSrc);
      if (!isModule && !isTranspilable) continue;

      const cleanSrc = rawSrc.split('?')[0]?.split('#')[0] ?? '';
      const combined = cleanSrc.startsWith('/')
        ? cleanSrc.slice(1)
        : htmlDir
          ? `${htmlDir}/${cleanSrc}`
          : cleanSrc;

      const normalizedSegments: string[] = [];
      for (const seg of combined.split('/')) {
        if (!seg || seg === '.') continue;
        if (seg === '..') normalizedSegments.pop();
        else normalizedSegments.push(seg);
      }

      const resolvedEntryRel = resolveLocalFile(normalizedSegments.join('/'));
      if (!resolvedEntryRel) continue;

      const entryExt = extForPath(resolvedEntryRel);
      const needsBundling =
        entryExt === 'ts' ||
        entryExt === 'tsx' ||
        entryExt === 'jsx' ||
        (isModule && (entryExt === 'js' || entryExt === 'mjs'));
      if (!needsBundling) continue;

      try {
        if (!esbuild) {
          esbuild = await import('esbuild');
        }
        const entryAbs = confinePath(filesDir, resolvedEntryRel);
        if (!entryAbs) continue;

        const outBundleDirRel = '_deployed_bundles';
        const outBundleAbs = confinePath(filesDir, outBundleDirRel);
        if (!outBundleAbs) continue;
        await fs.mkdir(outBundleAbs, { recursive: true });

        const hash = crypto
          .createHash('sha1')
          .update(`${htmlRel}::${resolvedEntryRel}`)
          .digest('hex')
          .slice(0, 10);
        const jsOutName = `bundle-${hash}.js`;

        const result = await esbuild.build({
          entryPoints: [entryAbs],
          bundle: true,
          write: false,
          outdir: outBundleAbs,
          entryNames: `bundle-${hash}`,
          format: 'esm',
          target: 'es2020',
          jsx: 'automatic',
          plugins: [
            {
              name: 'deployed-site-resolver',
              setup(build) {
                build.onResolve({ filter: /.*/ }, (args) => {
                  if (args.kind === 'entry-point') return undefined;
                  const spec = args.path.split('?')[0]?.split('#')[0] ?? '';
                  if (spec.startsWith('./') || spec.startsWith('../') || spec.startsWith('/')) {
                    const importerDir = args.importer.startsWith(filesDir)
                      ? path.relative(filesDir, path.dirname(args.importer)).replace(/\\/g, '/')
                      : '';
                    const targetJoin = spec.startsWith('/')
                      ? spec.slice(1)
                      : importerDir
                        ? `${importerDir}/${spec}`
                        : spec;
                    const parts: string[] = [];
                    for (const p of targetJoin.split('/')) {
                      if (!p || p === '.') continue;
                      if (p === '..') parts.pop();
                      else parts.push(p);
                    }
                    const foundRel = resolveLocalFile(parts.join('/'));
                    if (foundRel) {
                      const absTarget = confinePath(filesDir, foundRel);
                      if (absTarget) return { path: absTarget };
                    }
                    return undefined;
                  }
                  if (/^https?:\/\//i.test(spec)) {
                    return { path: spec, external: true };
                  }
                  return { path: `https://esm.sh/${spec}`, external: true };
                });
              },
            },
          ],
        });

        const outputFiles = result.outputFiles ?? [];
        const jsFile = outputFiles.find((f) => f.path.endsWith('.js'));
        const cssFile = outputFiles.find((f) => f.path.endsWith('.css'));

        if (jsFile) {
          const destJsRel = `${outBundleDirRel}/${jsOutName}`;
          const destJsAbs = confinePath(filesDir, destJsRel);
          if (destJsAbs) {
            await fs.writeFile(destJsAbs, jsFile.contents);
            savedPaths.add(destJsRel);
          }

          let replacement = `<script type="module" src="/deployed/${deployId}/${destJsRel}"></script>`;
          if (cssFile) {
            const cssOutName = `bundle-${hash}.css`;
            const destCssRel = `${outBundleDirRel}/${cssOutName}`;
            const destCssAbs = confinePath(filesDir, destCssRel);
            if (destCssAbs) {
              await fs.writeFile(destCssAbs, cssFile.contents);
              savedPaths.add(destCssRel);
              replacement = `<link rel="stylesheet" href="/deployed/${deployId}/${destCssRel}">\n${replacement}`;
            }
          }

          modifiedHtml = modifiedHtml.replace(fullTag, replacement);
          bundledCount++;
        }
      } catch {
        // Leave original script intact if bundling fails cleanly
      }
    }

    if (modifiedHtml !== htmlText) {
      await fs.writeFile(absHtml, modifiedHtml, 'utf-8');
    }
  }

  return bundledCount;
}

export async function deploySiteFromGitUrl(
  rawUrl: string,
  customName?: string,
): Promise<DeployedSiteMeta> {
  const parsed = parseFlexibleGitUrl(rawUrl);
  if (!parsed) {
    throw new Error(
      'Please paste a valid GitHub or GitLab link (e.g. https://github.com/owner/repo or https://gitlab.com/group/repo).',
    );
  }

  const { provider, projectPath, owner, repo } = parsed;
  const repoUrl =
    provider === 'gitlab'
      ? `https://gitlab.com/${projectPath}`
      : `https://github.com/${owner}/${repo}`;

  let defaultBranch = parsed.branch || 'main';
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5500);
    if (provider === 'gitlab') {
      const res = await fetch(
        `https://gitlab.com/api/v4/projects/${encodeURIComponent(projectPath)}`,
        { headers: { 'User-Agent': 'SecurlyLinkInspector/1.0' }, signal: controller.signal },
      );
      clearTimeout(timer);
      if (res.status === 404) {
        throw new Error(`GitLab repository ${projectPath} was not found or is private.`);
      }
      if (res.ok) {
        const meta = (await res.json()) as { default_branch?: string };
        if (meta.default_branch && isValidBranch(meta.default_branch)) {
          defaultBranch = meta.default_branch;
        }
      }
    } else {
      const res = await fetch(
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
      if (res.status === 404) {
        throw new Error(`GitHub repository ${owner}/${repo} was not found or is private.`);
      }
      if (res.ok) {
        const meta = (await res.json()) as { default_branch?: string };
        if (meta.default_branch && isValidBranch(meta.default_branch)) {
          defaultBranch = meta.default_branch;
        }
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('not found')) throw err;
  }

  let branchToUse = parsed.branch || defaultBranch;
  let tree =
    provider === 'gitlab'
      ? await fetchExtendedGitLabTree(projectPath, branchToUse)
      : await fetchGitHubTree(owner, repo, branchToUse);

  // If user gave root repo URL and default branch has no index.html anywhere, check gh-pages
  if (!parsed.branch && !tree.some((f) => /\.html?$/i.test(f.path)) && provider === 'github') {
    const ghPagesTree = await fetchGitHubTree(owner, repo, 'gh-pages');
    if (ghPagesTree.some((f) => /\.html?$/i.test(f.path))) {
      branchToUse = 'gh-pages';
      tree = ghPagesTree;
    }
  }

  if (tree.length === 0) {
    throw new Error(`No files found in ${projectPath} (${branchToUse}).`);
  }

  const allPaths = tree.map((f) => f.path);
  const stripPrefix = chooseSitePrefix(allPaths, parsed.subPath, parsed.subPathIsDirectory);

  const candidates = tree
    .filter((f) => !shouldSkipDeployPath(f.path, f.size))
    .map((f) => {
      let targetRel = f.path;
      if (stripPrefix) {
        if (f.path.startsWith(`${stripPrefix}/`)) {
          targetRel = f.path.slice(stripPrefix.length + 1);
        } else {
          return null;
        }
      }
      const safeTarget = sanitizeRelPath(targetRel);
      if (!safeTarget) return null;
      return {
        sourcePath: f.path,
        targetRel: safeTarget,
      };
    })
    .filter((x): x is { sourcePath: string; targetRel: string } => Boolean(x))
    .slice(0, MAX_DEPLOY_FILES);

  if (candidates.length === 0) {
    throw new Error('Repository did not contain deployable web files.');
  }

  await fs.mkdir(DEPLOY_BASE_DIR, { recursive: true });

  const deployId = makeDeployId(repo, customName);
  const siteDir = confinePath(DEPLOY_BASE_DIR, deployId);
  const filesDir = siteDir ? confinePath(siteDir, 'files') : null;
  if (!siteDir || !filesDir) {
    throw new Error('Invalid deployment identifier.');
  }

  await fs.mkdir(filesDir, { recursive: true });

  let totalBytes = 0;
  let abortedForSize = false;
  const savedPaths = new Set<string>();

  await runPool(candidates, DOWNLOAD_CONCURRENCY, async (item) => {
    if (abortedForSize) return;
    const encodedSource = item.sourcePath.split('/').map(encodeURIComponent).join('/');
    const fetched = await fetchUpstreamBuffer(
      buildRawUpstreamUrls(provider, projectPath, branchToUse, encodedSource),
    );
    if (!fetched.ok) return;
    if (fetched.buf.byteLength > MAX_SINGLE_FILE_BYTES) return;
    if (totalBytes + fetched.buf.byteLength > MAX_TOTAL_SITE_BYTES) {
      abortedForSize = true;
      return;
    }

    const absDest = confinePath(filesDir, item.targetRel);
    if (!absDest) return;
    await fs.mkdir(path.dirname(absDest), { recursive: true });
    await fs.writeFile(absDest, fetched.buf);
    totalBytes += fetched.buf.byteLength;
    savedPaths.add(item.targetRel);
  });

  // Also mirror files under `public/` to root `/` if root `index.html` exists (Vite style repos)
  if (savedPaths.has('index.html')) {
    const publicFiles = [...savedPaths].filter((p) => p.startsWith('public/'));
    for (const pubRel of publicFiles) {
      const rootRel = pubRel.slice('public/'.length);
      if (!rootRel || savedPaths.has(rootRel)) continue;
      const srcAbs = confinePath(filesDir, pubRel);
      const dstAbs = confinePath(filesDir, rootRel);
      if (srcAbs && dstAbs) {
        try {
          await fs.mkdir(path.dirname(dstAbs), { recursive: true });
          await fs.copyFile(srcAbs, dstAbs);
          savedPaths.add(rootRel);
        } catch {
          // ignore
        }
      }
    }
  }

  // Fallback: if no index.html was produced at root, create a clean index listing files/HTML pages
  if (savedPaths.size === 0) {
    await fs.rm(siteDir, { recursive: true, force: true });
    throw new Error('Could not download any files from the repository.');
  }

  const bundledScripts = await bundleHtmlModuleScripts(filesDir, deployId, savedPaths);

  const htmlPages = [...savedPaths]
    .filter((p) => /\.html?$/i.test(p))
    .sort((a, b) => {
      if (a.toLowerCase() === 'index.html') return -1;
      if (b.toLowerCase() === 'index.html') return 1;
      return a.localeCompare(b);
    });

  const entryPath = htmlPages[0] || [...savedPaths][0]!;

  // If no root index.html exists at all (e.g., repo has pages in subpaths or is JS/assets only),
  // generate a clean root index.html redirecting or linking cleanly to the entry/files.
  if (!savedPaths.has('index.html')) {
    const escapedTitle = `${projectPath}`.replace(/[<>&"']/g, '');
    const listItems = [...savedPaths]
      .sort((a, b) => a.localeCompare(b))
      .slice(0, 120)
      .map((p) => {
        const clean = p.replace(/[<>&"']/g, '');
        return `<li><a href="./${encodeURI(p)}">${clean}</a></li>`;
      })
      .join('');
    const autoRedirect =
      htmlPages.length > 0
        ? `<meta http-equiv="refresh" content="0; url=./${encodeURI(htmlPages[0]!)}">`
        : '';
    const fallbackIndex = `<!doctype html><html><head><meta charset="utf-8"><title>${escapedTitle}</title>${autoRedirect}<style>body{font-family:system-ui,sans-serif;background:#09090b;color:#e4e4e7;margin:0;padding:32px;line-height:1.6}a{color:#38bdf8}ul{columns:2;gap:24px}</style></head><body><h1>${escapedTitle}</h1><p>Deployed ${savedPaths.size} files (${branchToUse}).</p><ul>${listItems}</ul></body></html>`;
    const fallbackAbs = confinePath(filesDir, 'index.html');
    if (fallbackAbs) {
      await fs.writeFile(fallbackAbs, fallbackIndex, 'utf-8');
      savedPaths.add('index.html');
      if (!htmlPages.includes('index.html')) htmlPages.push('index.html');
    }
  }

  const displayName =
    customName?.trim().slice(0, 60) ||
    repo
      .replace(/[-_]+/g, ' ')
      .replace(/\b\w/g, (ch) => ch.toUpperCase())
      .slice(0, 60) ||
    repo;

  const meta: DeployedSiteMeta = {
    id: deployId,
    name: displayName,
    provider,
    projectPath,
    owner,
    repo,
    repoUrl,
    branch: branchToUse,
    deployedAt: new Date().toISOString(),
    fileCount: savedPaths.size,
    totalBytes,
    entryPath,
    htmlPages,
    bundledScripts,
    siteUrl: `/deployed/${deployId}/`,
    rootPrefixStripped: stripPrefix,
  };

  const metaAbs = confinePath(siteDir, 'meta.json');
  if (metaAbs) {
    await fs.writeFile(metaAbs, JSON.stringify(meta, null, 2), 'utf-8');
  }

  return meta;
}

export async function listDeployedSites(): Promise<DeployedSiteMeta[]> {
  try {
    const entries = await fs.readdir(DEPLOY_BASE_DIR, { withFileTypes: true });
    const metas: DeployedSiteMeta[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || !isValidDeployId(entry.name)) continue;
      const metaAbs = confinePath(path.join(DEPLOY_BASE_DIR, entry.name), 'meta.json');
      if (!metaAbs) continue;
      try {
        const raw = await fs.readFile(metaAbs, 'utf-8');
        const parsed = JSON.parse(raw) as DeployedSiteMeta;
        if (parsed && typeof parsed.id === 'string') {
          metas.push(parsed);
        }
      } catch {
        // skip corrupted directory
      }
    }
    return metas.sort(
      (a, b) => new Date(b.deployedAt).getTime() - new Date(a.deployedAt).getTime(),
    );
  } catch {
    return [];
  }
}

export async function deleteDeployedSite(deployId: string): Promise<boolean> {
  if (!isValidDeployId(deployId)) return false;
  const siteDir = confinePath(DEPLOY_BASE_DIR, deployId);
  if (!siteDir) return false;
  try {
    await fs.stat(siteDir);
  } catch {
    return false;
  }
  await fs.rm(siteDir, { recursive: true, force: true });
  return true;
}

function rewriteDeployedHtml(html: string, deployId: string, relPath: string): string {
  const mountRoot = `/deployed/${deployId}`;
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

  let out = html.replace(
    /(\b(?:src|href|action|poster)\s*=\s*["'])\/(?!\/|deployed\/)/gi,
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

export async function serveDeployedSiteAsset(req: Request, res: Response): Promise<void> {
  const deployId = typeof req.params.deployId === 'string' ? req.params.deployId.trim() : '';
  if (!isValidDeployId(deployId)) {
    res.status(400).send('Invalid deployed site ID.');
    return;
  }

  const siteDir = confinePath(DEPLOY_BASE_DIR, deployId);
  const filesDir = siteDir ? confinePath(siteDir, 'files') : null;
  if (!siteDir || !filesDir) {
    res.status(404).send('Deployed site not found.');
    return;
  }

  const rawRest = typeof req.params[0] === 'string' ? req.params[0] : '';
  const cleaned = rawRest ? sanitizeRelPath(rawRest) : 'index.html';
  if (!cleaned) {
    res.status(400).send('Invalid file path.');
    return;
  }

  const candidates = [
    rawRest.endsWith('/') ? `${cleaned}/index.html` : cleaned,
    `${cleaned}/index.html`,
    `${cleaned}.html`,
  ];

  let foundRel: string | null = null;
  let foundAbs: string | null = null;

  for (const cand of candidates) {
    const safeRel = sanitizeRelPath(cand);
    if (!safeRel) continue;
    const abs = confinePath(filesDir, safeRel);
    if (!abs) continue;
    try {
      const st = await fs.stat(abs);
      if (st.isFile()) {
        foundRel = safeRel;
        foundAbs = abs;
        break;
      }
    } catch {
      // try next candidate
    }
  }

  // SPA navigation fallback to root index.html for extensionless HTML requests
  if (!foundAbs && !extForPath(cleaned)) {
    const fallbackAbs = confinePath(filesDir, 'index.html');
    if (fallbackAbs) {
      try {
        const st = await fs.stat(fallbackAbs);
        if (st.isFile()) {
          foundRel = 'index.html';
          foundAbs = fallbackAbs;
        }
      } catch {
        // none
      }
    }
  }

  if (!foundAbs || !foundRel) {
    res
      .status(404)
      .type('text/html; charset=utf-8')
      .send(
        `<!doctype html><html><body style="font-family:system-ui,sans-serif;background:#09090b;color:#e4e4e7;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px;text-align:center"><div><h2 style="margin:0 0 8px;font-size:16px">Deployed File Not Found</h2><p style="margin:0;font-size:13px;color:#a1a1aa">No file matched <code>${cleaned.replace(/[<>&"']/g, '')}</code> in site <code>${deployId}</code>.</p></div></body></html>`,
      );
    return;
  }

  const buf = await fs.readFile(foundAbs);
  const mime = mimeForPath(foundRel);
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-cache');

  if (mime.startsWith('text/html')) {
    const rewritten = rewriteDeployedHtml(buf.toString('utf-8'), deployId, foundRel);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(rewritten);
    return;
  }

  res.setHeader('Content-Type', mime);
  res.setHeader('Content-Length', String(buf.byteLength));
  res.send(buf);
}
