import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { server as wisp } from '@mercuryworkshop/wisp-js/server';
import { createServer as createViteServer } from 'vite';
import type { CheckBatchRequest, CheckedLinkResult, LiveSearchFocus } from './src/types.ts';
import { categorizeLink } from './server/categorizer.ts';
import { extractLinksFromSource } from './server/extractor.ts';
import { runLiveUnblockedSearch } from './server/liveSearch.ts';
import { findProxiesOnInternet } from './server/proxyFinder.ts';
import {
  SOURCES_CATALOG,
  inspectGitHubRepoMetadata,
  isValidHostProviderFilter,
  isValidSourceId,
  normalizeHostProviderList,
  runSourceSearch,
} from './server/sourceSearch.ts';
import { parseGitHubRepoUrl } from './src/utils/githubSource.ts';
import {
  parseGitHubAccountInput,
  runGitHubAccountScan,
} from './server/githubAccountScan.ts';
import {
  parseDiscordInput,
  runDiscordServerScan,
} from './server/discordScan.ts';
import { fetchObsidianCatalog } from './server/obsidianProxy.ts';
import {
  getMonochromeAlbumTracks,
  getMonochromeArtistDetail,
  getMonochromeFeatured,
  getMonochromeLyrics,
  proxyMonochromeCover,
  resolveFullMonochromeTrack,
  searchMonochromeCatalog,
  streamMonochromeAudio,
} from './server/monochromeProxy.ts';
import {
  buildGitHubLinkBundle,
  buildGitLabPreviewRedirect,
  executeBuilderRemoteCode,
  fetchBuilderFileContent,
  serveGitHubBuilderAsset,
  serveGitLabBuilderAsset,
} from './server/githubBuilder.ts';
import {
  deleteDeployedSite,
  deploySiteFromGitUrl,
  listDeployedSites,
  serveDeployedSiteAsset,
} from './server/siteDeployer.ts';
import {
  getGitHubFileContent,
  getGitHubRepoDetail,
  getGitHubUserProfile,
  isValidGitHubOwner,
  isValidGitHubRepo,
  searchGitHubRepos,
  searchGitHubUsers,
} from './server/githubExplorer.ts';
import {
  DEFAULT_EXTENSION_ID,
  DEFAULT_SECURLY_EMAIL,
  checkSecurlyFilter,
} from './server/securly.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function resolvePort(): number {
  const portFlagIndex = process.argv.findIndex((arg) => arg === '--port' || arg === '-p');
  if (portFlagIndex !== -1) {
    const cliPort = Number(process.argv[portFlagIndex + 1]);
    if (Number.isInteger(cliPort) && cliPort > 0 && cliPort < 65536) {
      return cliPort;
    }
  }
  const inlineFlag = process.argv.find((arg) => arg.startsWith('--port='));
  if (inlineFlag) {
    const cliPort = Number(inlineFlag.slice('--port='.length));
    if (Number.isInteger(cliPort) && cliPort > 0 && cliPort < 65536) {
      return cliPort;
    }
  }
  const envPort = Number(process.env.PORT);
  if (Number.isInteger(envPort) && envPort > 0 && envPort < 65536) {
    return envPort;
  }
  return 3000;
}

const PORT = resolvePort();
const MAX_BATCH_SIZE = 50;
const CHECK_CONCURRENCY = 6;

function normalizeTargetUrl(raw: string): { url: string; host: string } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    const host = parsed.hostname.toLowerCase();
    if (!host || !host.includes('.')) {
      return null;
    }
    return { url: parsed.toString(), host };
  } catch {
    return null;
  }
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

// Configure Wisp-JS relay safeguards against private networks, direct IPs, metadata hosts, and non-web ports
wisp.options.allow_private_ips = false;
wisp.options.allow_loopback_ips = false;
wisp.options.allow_direct_ip = false;
wisp.options.allow_udp_streams = false;
wisp.options.port_whitelist = [80, 443];
wisp.options.stream_limit_per_host = 64;
wisp.options.stream_limit_total = 256;
wisp.options.hostname_blacklist = [
  /^localhost$/i,
  /\.local$/i,
  /\.internal$/i,
  /^metadata\.google\.internal$/i,
];

function isSameOriginUpgrade(req: http.IncomingMessage): boolean {
  const rawOrigin = req.headers.origin;
  if (!rawOrigin) return true;
  try {
    const originHost = new URL(rawOrigin).hostname.toLowerCase();
    const rawHostHeader =
      (Array.isArray(req.headers['x-forwarded-host'])
        ? req.headers['x-forwarded-host'][0]
        : req.headers['x-forwarded-host']) ||
      req.headers.host ||
      '';
    const expectedHosts = rawHostHeader
      .split(',')
      .map((part) => part.trim().split(':')[0]?.toLowerCase())
      .filter(Boolean);
    if (expectedHosts.length === 0) return false;
    return expectedHosts.includes(originHost);
  } catch {
    return false;
  }
}

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  app.use(express.json({ limit: '1mb' }));

  const swFilePath = path.resolve(__dirname, 'public', 'sw.js');
  app.get('/sw.js', (_req, res) => {
    if (!fs.existsSync(swFilePath)) {
      res.status(404).send('Service worker not found');
      return;
    }
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Service-Worker-Allowed', '/');
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(swFilePath);
  });

  app.use(
    '/scram',
    express.static(path.resolve(__dirname, 'node_modules/@mercuryworkshop/scramjet/dist'), {
      maxAge: '1h',
    }),
  );
  app.use(
    '/controller',
    express.static(
      path.resolve(__dirname, 'node_modules/@mercuryworkshop/scramjet-controller/dist'),
      { maxAge: '1h' },
    ),
  );
  app.use(
    '/scramjet-utils',
    express.static(path.resolve(__dirname, 'node_modules/@mercuryworkshop/scramjet-utils/dist'), {
      maxAge: '1h',
    }),
  );
  app.use(
    '/transports/libcurl',
    express.static(
      path.resolve(__dirname, 'node_modules/@mercuryworkshop/libcurl-transport/dist'),
      { maxAge: '1h' },
    ),
  );
  app.use(
    '/transports/epoxy',
    express.static(
      path.resolve(__dirname, 'node_modules/@mercuryworkshop/epoxy-transport/dist'),
      { maxAge: '1h' },
    ),
  );

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/extract', async (req, res) => {
    const sourceUrl = typeof req.body?.sourceUrl === 'string' ? req.body.sourceUrl.trim() : '';
    if (!sourceUrl) {
      res.status(400).json({ error: 'Please provide a Google Doc, Discord link, or website URL.' });
      return;
    }

    try {
      const isDiscordUrl = /^(?:https?:\/\/)?(?:www\.|ptb\.|canary\.)?(?:discord\.gg|discord\.com\/(?:invite|channels)|discordapp\.com\/(?:invite|channels))\//i.test(
        sourceUrl,
      );
      if (isDiscordUrl && parseDiscordInput(sourceUrl)) {
        const scan = await runDiscordServerScan({ input: sourceUrl });
        const summaryLines = [
          `Discord Server: ${scan.guildName}${scan.guildId ? ` (${scan.guildId})` : ''}`,
          scan.guildDescription ? `Description: ${scan.guildDescription}` : '',
          scan.note ? `Note: ${scan.note}` : '',
          '',
          ...scan.results.map((r) => `${r.url} — ${r.label}`),
        ]
          .filter(Boolean)
          .join('\n');

        res.json({
          sourceUrl: scan.discordUrl,
          sourceType: 'website',
          title: `${scan.guildName} (Discord Server)`,
          pagesScanned: Math.max(1, scan.channelsScanned),
          totalFound: scan.results.length,
          extractedText: summaryLines,
          links: scan.results.map((r) => ({
            url: r.url,
            host: r.host,
            label: r.label,
            initialBucket: r.bucket,
            bucketReason: r.bucketReason,
            sourceKind: 'plaintext',
          })),
        });
        return;
      }

      const result = await extractLinksFromSource(sourceUrl);
      res.json(result);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to extract links from source URL.';
      res.status(422).json({ error: message });
    }
  });

  app.post('/api/proxies/find', async (req, res) => {
    const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
    try {
      const result = await findProxiesOnInternet(query || undefined);
      res.json(result);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to search the internet for proxy links.';
      res.status(502).json({ error: message });
    }
  });

  app.post('/api/search/live', async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const query = typeof body.query === 'string' ? body.query.trim().slice(0, 160) : '';
    const focus: LiveSearchFocus =
      body.focus === 'games' || body.focus === 'proxies' ? body.focus : 'all';
    const fallbackSingle = isValidHostProviderFilter(body.provider)
      ? body.provider
      : body.githubIoOnly === true
        ? 'github_io'
        : 'all';
    const providers = normalizeHostProviderList(body.providers, fallbackSingle);
    const provider = providers.length === 1 ? providers[0]! : 'all';
    const githubIoOnly = providers.length === 1 && providers[0] === 'github_io';
    const showBlocked = body.showBlocked === true;
    const page =
      typeof body.page === 'number' && Number.isFinite(body.page) && body.page >= 0
        ? Math.min(Math.floor(body.page), 50)
        : 0;
    const excludeHosts = Array.isArray(body.excludeHosts)
      ? body.excludeHosts
          .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
          .slice(0, 2000)
      : [];
    const excludeUrls = Array.isArray(body.excludeUrls)
      ? body.excludeUrls
          .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
          .slice(0, 2000)
      : [];
    const useremail =
      typeof body.useremail === 'string' && body.useremail.includes('@')
        ? body.useremail.trim()
        : DEFAULT_SECURLY_EMAIL;
    const extensionId =
      typeof body.extensionId === 'string' && body.extensionId.trim()
        ? body.extensionId.trim()
        : DEFAULT_EXTENSION_ID;

    try {
      const result = await runLiveUnblockedSearch({
        query,
        focus,
        provider,
        providers,
        githubIoOnly,
        showBlocked,
        page,
        excludeHosts,
        excludeUrls,
        useremail,
        extensionId,
      });
      res.json(result);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Live web search failed. Please try again.';
      res.status(502).json({ error: message });
    }
  });

  app.get('/api/sources', (_req, res) => {
    res.json({ sources: SOURCES_CATALOG });
  });

  app.post('/api/sources/inspect-github', async (req, res) => {
    const rawUrl = typeof req.body?.repoUrl === 'string' ? req.body.repoUrl.trim() : '';
    if (!rawUrl || !parseGitHubRepoUrl(rawUrl)) {
      res.status(400).json({
        error: 'Please enter a valid GitHub repository URL (e.g. https://github.com/owner/repo).',
      });
      return;
    }

    try {
      const meta = await inspectGitHubRepoMetadata(rawUrl);
      res.json(meta);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unable to inspect that GitHub repository.';
      res.status(422).json({ error: message });
    }
  });

  app.post('/api/sources/search', async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawSourceId = typeof body.sourceId === 'string' ? body.sourceId.trim().slice(0, 64) : '';
    const isBuiltIn = isValidSourceId(rawSourceId);

    let validatedCustomSource:
      | {
          id?: string;
          name: string;
          repoUrl: string;
          tagline?: string;
          description?: string;
          defaultBucket?: 'proxy' | 'game';
        }
      | undefined;

    if (!isBuiltIn) {
      const rawCustom = body.customSource as Record<string, unknown> | undefined;
      const rawRepoUrl = typeof rawCustom?.repoUrl === 'string' ? rawCustom.repoUrl.trim() : '';
      const parsedRepo = parseGitHubRepoUrl(rawRepoUrl);
      if (!parsedRepo) {
        res.status(400).json({ error: 'Please select a valid link source or GitHub repository.' });
        return;
      }
      validatedCustomSource = {
        id: rawSourceId || parsedRepo.id,
        name:
          typeof rawCustom?.name === 'string' && rawCustom.name.trim()
            ? rawCustom.name.trim().slice(0, 80)
            : parsedRepo.defaultName,
        repoUrl: parsedRepo.repoUrl,
        tagline:
          typeof rawCustom?.tagline === 'string' && rawCustom.tagline.trim()
            ? rawCustom.tagline.trim().slice(0, 140)
            : parsedRepo.defaultTagline,
        description:
          typeof rawCustom?.description === 'string' && rawCustom.description.trim()
            ? rawCustom.description.trim().slice(0, 400)
            : parsedRepo.defaultDescription,
        defaultBucket: rawCustom?.defaultBucket === 'game' ? 'game' : 'proxy',
      };
    }

    const query = typeof body.query === 'string' ? body.query.trim().slice(0, 120) : '';
    const providers = normalizeHostProviderList(body.providers, body.provider);
    const provider = providers.length === 1 ? providers[0]! : 'all';
    const identicalCodeOnly = body.identicalCodeOnly !== false;
    const page =
      typeof body.page === 'number' && Number.isFinite(body.page) && body.page >= 0
        ? Math.min(Math.floor(body.page), 40)
        : 0;
    const excludeHosts = Array.isArray(body.excludeHosts)
      ? body.excludeHosts
          .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
          .slice(0, 2000)
      : [];
    const excludeUrls = Array.isArray(body.excludeUrls)
      ? body.excludeUrls
          .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
          .slice(0, 2000)
      : [];
    const useremail =
      typeof body.useremail === 'string' && body.useremail.includes('@')
        ? body.useremail.trim()
        : DEFAULT_SECURLY_EMAIL;
    const extensionId =
      typeof body.extensionId === 'string' && body.extensionId.trim()
        ? body.extensionId.trim()
        : DEFAULT_EXTENSION_ID;

    try {
      const result = await runSourceSearch({
        sourceId: isBuiltIn ? rawSourceId : validatedCustomSource!.id || rawSourceId,
        customSource: validatedCustomSource,
        query,
        provider,
        providers,
        identicalCodeOnly,
        page,
        excludeHosts,
        excludeUrls,
        useremail,
        extensionId,
      });
      res.json(result);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Source search failed. Please try again.';
      res.status(502).json({ error: message });
    }
  });

  app.post('/api/sources/account-scan', async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawAccount = typeof body.account === 'string' ? body.account.trim().slice(0, 200) : '';
    const parsedAccount = parseGitHubAccountInput(rawAccount);
    if (!parsedAccount) {
      res.status(400).json({
        error:
          'Please enter a valid GitHub username or profile link (e.g. xorynix or https://github.com/xorynix).',
      });
      return;
    }

    const useremail =
      typeof body.useremail === 'string' && body.useremail.includes('@')
        ? body.useremail.trim()
        : DEFAULT_SECURLY_EMAIL;
    const extensionId =
      typeof body.extensionId === 'string' && body.extensionId.trim()
        ? body.extensionId.trim()
        : DEFAULT_EXTENSION_ID;

    try {
      const result = await runGitHubAccountScan({
        account: parsedAccount,
        useremail,
        extensionId,
      });
      res.json(result);
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'Unable to scan that GitHub account. Please try again.';
      res.status(502).json({ error: message });
    }
  });

  app.post('/api/sources/discord-scan', async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawDiscordLink =
      typeof body.discordLink === 'string' ? body.discordLink.trim().slice(0, 300) : '';
    const parsedTarget = parseDiscordInput(rawDiscordLink);
    if (!parsedTarget) {
      res.status(400).json({
        error:
          'Please enter a valid Discord invite link (e.g. https://discord.gg/unblock), server/channel URL, or Server ID.',
      });
      return;
    }

    const token =
      typeof body.token === 'string' ? body.token.trim().slice(0, 200) : undefined;
    const useremail =
      typeof body.useremail === 'string' && body.useremail.includes('@')
        ? body.useremail.trim()
        : DEFAULT_SECURLY_EMAIL;
    const extensionId =
      typeof body.extensionId === 'string' && body.extensionId.trim()
        ? body.extensionId.trim()
        : DEFAULT_EXTENSION_ID;

    try {
      const result = await runDiscordServerScan({
        input: rawDiscordLink,
        token: token || undefined,
        useremail,
        extensionId,
      });
      res.json(result);
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'Unable to scan that Discord server. Please try again.';
      res.status(502).json({ error: message });
    }
  });

  app.get('/api/github/search', async (req, res) => {
    const rawQuery = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 160) : '';
    const searchType = req.query.type === 'users' ? 'users' : 'repos';
    const rawPage = typeof req.query.page === 'string' ? Number.parseInt(req.query.page, 10) : 1;
    const page = Number.isFinite(rawPage) && rawPage >= 1 && rawPage <= 30 ? rawPage : 1;

    try {
      if (searchType === 'users') {
        const result = await searchGitHubUsers({ query: rawQuery, page });
        res.json(result);
        return;
      }

      const rawSort = typeof req.query.sort === 'string' ? req.query.sort : 'stars';
      const sort: 'best' | 'stars' | 'updated' | 'forks' =
        rawSort === 'best' || rawSort === 'stars' || rawSort === 'updated' || rawSort === 'forks'
          ? rawSort
          : 'stars';
      const language =
        typeof req.query.language === 'string' ? req.query.language.trim().slice(0, 40) : '';
      const includeForks = req.query.forks === 'true' || req.query.forks === '1';

      const result = await searchGitHubRepos({
        query: rawQuery,
        sort,
        language: language || undefined,
        includeForks,
        page,
      });
      res.json(result);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'GitHub search failed. Please try again.';
      res.status(502).json({ error: message });
    }
  });

  app.get('/api/github/user/:username', async (req, res) => {
    const username = req.params.username?.trim() ?? '';
    if (!isValidGitHubOwner(username)) {
      res.status(400).json({ error: 'Invalid GitHub username.' });
      return;
    }

    try {
      const profile = await getGitHubUserProfile(username);
      res.json(profile);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unable to load GitHub profile.';
      res.status(502).json({ error: message });
    }
  });

  app.get('/api/github/repo/:owner/:repo', async (req, res) => {
    const owner = req.params.owner?.trim() ?? '';
    const repo = req.params.repo?.trim() ?? '';
    if (!isValidGitHubOwner(owner) || !isValidGitHubRepo(repo)) {
      res.status(400).json({ error: 'Invalid GitHub repository owner or name.' });
      return;
    }

    const branch =
      typeof req.query.branch === 'string' && req.query.branch.trim()
        ? req.query.branch.trim().slice(0, 80)
        : undefined;
    const repoPath =
      typeof req.query.path === 'string' ? req.query.path.trim().slice(0, 300) : '';

    try {
      const detail = await getGitHubRepoDetail({ owner, repo, branch, path: repoPath });
      res.json(detail);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unable to load GitHub repository.';
      const status = message.toLowerCase().includes('invalid repository path') ? 400 : 502;
      res.status(status).json({ error: message });
    }
  });

  app.get('/api/github/file/:owner/:repo', async (req, res) => {
    const owner = req.params.owner?.trim() ?? '';
    const repo = req.params.repo?.trim() ?? '';
    const filePath =
      typeof req.query.path === 'string' ? req.query.path.trim().slice(0, 300) : '';

    if (!isValidGitHubOwner(owner) || !isValidGitHubRepo(repo) || !filePath) {
      res.status(400).json({ error: 'Invalid repository or file path.' });
      return;
    }

    const branch =
      typeof req.query.branch === 'string' && req.query.branch.trim()
        ? req.query.branch.trim().slice(0, 80)
        : undefined;

    try {
      const file = await getGitHubFileContent({ owner, repo, branch, path: filePath });
      res.json(file);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unable to load repository file.';
      const status = message.toLowerCase().includes('invalid repository path') ? 400 : 502;
      res.status(status).json({ error: message });
    }
  });

  app.get('/api/obsidian/catalog', async (_req, res) => {
    try {
      const catalog = await fetchObsidianCatalog();
      res.json(catalog);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unable to fetch Obsidian catalog.';
      res.status(502).json({ error: message });
    }
  });

  app.get('/api/monochrome/featured', async (req, res) => {
    const page = typeof req.query.page === 'string' ? Number.parseInt(req.query.page, 10) : 1;
    try {
      const data = await getMonochromeFeatured(Number.isFinite(page) && page >= 1 ? page : 1);
      res.json(data);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unable to fetch Monochrome featured music.';
      res.status(502).json({ error: message });
    }
  });

  app.get('/api/monochrome/search', async (req, res) => {
    const query = typeof req.query.q === 'string' ? req.query.q : '';
    const customInstance =
      typeof req.query.instance === 'string' ? req.query.instance : undefined;
    const page = typeof req.query.page === 'string' ? Number.parseInt(req.query.page, 10) : 1;
    try {
      const data = await searchMonochromeCatalog(
        query,
        customInstance,
        Number.isFinite(page) && page >= 1 ? page : 1,
      );
      res.json(data);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Monochrome catalog search failed.';
      res.status(502).json({ error: message });
    }
  });

  app.get('/api/monochrome/album/:albumId', async (req, res) => {
    const provider = typeof req.query.provider === 'string' ? req.query.provider : undefined;
    try {
      const data = await getMonochromeAlbumTracks(req.params.albumId || '', provider);
      res.json(data);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unable to load Monochrome album.';
      res.status(502).json({ error: message });
    }
  });

  app.get('/api/monochrome/artist/:provider/:artistId', async (req, res) => {
    try {
      const fallbackName = typeof req.query.name === 'string' ? req.query.name : undefined;
      const page = typeof req.query.page === 'string' ? Number.parseInt(req.query.page, 10) : 1;
      const data = await getMonochromeArtistDetail(
        req.params.provider || 'saavn',
        req.params.artistId || 'lookup',
        fallbackName,
        Number.isFinite(page) && page >= 1 ? page : 1,
      );
      res.json(data);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unable to load Monochrome artist.';
      res.status(502).json({ error: message });
    }
  });

  app.get('/api/monochrome/lyrics', async (req, res) => {
    const trackName = typeof req.query.track === 'string' ? req.query.track : '';
    const artistName = typeof req.query.artist === 'string' ? req.query.artist : '';
    const albumName = typeof req.query.album === 'string' ? req.query.album : undefined;
    const duration =
      typeof req.query.duration === 'string' ? Number(req.query.duration) : undefined;
    try {
      const lyrics = await getMonochromeLyrics({
        trackName,
        artistName,
        albumName,
        duration,
      });
      res.json(lyrics);
    } catch {
      res.json({
        trackName,
        artistName,
        plainLyrics: null,
        syncedLyrics: null,
        instrumental: false,
      });
    }
  });

  app.get('/api/monochrome/stream', async (req, res) => {
    await streamMonochromeAudio(req, res);
  });

  app.get('/api/monochrome/cover', async (req, res) => {
    await proxyMonochromeCover(req, res);
  });

  app.get('/api/monochrome/resolve-full', async (req, res) => {
    const title = typeof req.query.title === 'string' ? req.query.title : '';
    const artist = typeof req.query.artist === 'string' ? req.query.artist : '';
    const album = typeof req.query.album === 'string' ? req.query.album : undefined;
    if (!title.trim()) {
      res.status(400).json({ error: 'Missing track title.' });
      return;
    }
    try {
      const track = await resolveFullMonochromeTrack({ title, artist, album });
      res.json({ track });
    } catch {
      res.json({ track: null });
    }
  });

  app.post('/api/github-builder/build', async (req, res) => {
    const repoUrl = typeof req.body?.repoUrl === 'string' ? req.body.repoUrl.trim() : '';
    if (!repoUrl) {
      res.status(400).json({ error: 'Please paste a GitHub or GitLab repository URL.' });
      return;
    }
    try {
      const built = await buildGitHubLinkBundle(repoUrl);
      res.json(built);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unable to build that repository link.';
      res.status(422).json({ error: message });
    }
  });

  app.get('/api/github-builder/file', async (req, res) => {
    const provider = req.query.provider === 'gitlab' ? 'gitlab' : 'github';
    const projectPath =
      typeof req.query.projectPath === 'string' ? req.query.projectPath.trim() : '';
    const branch = typeof req.query.branch === 'string' ? req.query.branch.trim() : '';
    const filePath = typeof req.query.path === 'string' ? req.query.path.trim() : '';
    const transpile = req.query.transpile === '1' || req.query.transpile === 'true';

    if (!projectPath || !branch || !filePath) {
      res.status(400).json({ error: 'Missing repository, branch, or file path.' });
      return;
    }

    try {
      const file = await fetchBuilderFileContent({
        provider,
        projectPath,
        branch,
        path: filePath,
        transpile,
      });
      res.json(file);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unable to load file from repository.';
      const status = /invalid/i.test(message) ? 400 : 404;
      res.status(status).json({ error: message });
    }
  });

  app.get('/api/github-builder/run/:owner/:repo/:branch', (req, res) => {
    const { owner, repo, branch } = req.params;
    res.redirect(
      302,
      `/api/github-builder/run/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(branch)}/index.html`,
    );
  });

  app.get('/api/github-builder/run/:owner/:repo/:branch/*', async (req, res) => {
    await serveGitHubBuilderAsset(req, res);
  });

  app.get('/api/github-builder/gl/:projectB64/:branch', (req, res) => {
    const redirectUrl = buildGitLabPreviewRedirect(
      req.params.projectB64 || '',
      req.params.branch || '',
    );
    if (!redirectUrl) {
      res.status(400).send('Invalid GitLab project parameters.');
      return;
    }
    res.redirect(302, redirectUrl);
  });

  app.get('/api/github-builder/gl/:projectB64/:branch/*', async (req, res) => {
    await serveGitLabBuilderAsset(req, res);
  });

  app.post('/api/github-builder/run-code', async (req, res) => {
    const provider = req.body?.provider === 'gitlab' ? 'gitlab' : 'github';
    const projectPath =
      typeof req.body?.projectPath === 'string' ? req.body.projectPath.trim() : '';
    const branch = typeof req.body?.branch === 'string' ? req.body.branch.trim() : '';
    const filePath = typeof req.body?.path === 'string' ? req.body.path.trim() : '';
    const stdin = typeof req.body?.stdin === 'string' ? req.body.stdin : '';

    if (!projectPath || !branch || !filePath) {
      res.status(400).json({ error: 'Missing repository, branch, or file path.' });
      return;
    }

    try {
      const result = await executeBuilderRemoteCode({
        provider,
        projectPath,
        branch,
        path: filePath,
        stdin,
      });
      res.json(result);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unable to compile and run file.';
      res.status(422).json({ error: message });
    }
  });

  app.get('/api/deploy/list', async (_req, res) => {
    try {
      const sites = await listDeployedSites();
      res.json({ sites });
    } catch {
      res.json({ sites: [] });
    }
  });

  app.post('/api/deploy', async (req, res) => {
    const repoUrl = typeof req.body?.repoUrl === 'string' ? req.body.repoUrl.trim() : '';
    const customName =
      typeof req.body?.customName === 'string' ? req.body.customName.trim() : undefined;

    if (!repoUrl) {
      res.status(400).json({ error: 'Please paste a GitHub or GitLab repository URL to deploy.' });
      return;
    }

    try {
      const deployed = await deploySiteFromGitUrl(repoUrl, customName);
      res.json({ site: deployed });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unable to deploy repository website.';
      res.status(422).json({ error: message });
    }
  });

  app.delete('/api/deploy/:deployId', async (req, res) => {
    const deployId = typeof req.params.deployId === 'string' ? req.params.deployId.trim() : '';
    const deleted = await deleteDeployedSite(deployId);
    if (!deleted) {
      res.status(404).json({ error: 'Deployed site not found.' });
      return;
    }
    res.json({ ok: true, id: deployId });
  });

  app.get('/deployed/:deployId', (req, res, next) => {
    if (req.path.endsWith('/')) {
      next();
      return;
    }
    const deployId = typeof req.params.deployId === 'string' ? req.params.deployId.trim() : '';
    if (!/^[a-z0-9-]{4,64}$/.test(deployId)) {
      res.status(400).send('Invalid deployed site ID.');
      return;
    }
    res.redirect(302, `/deployed/${encodeURIComponent(deployId)}/`);
  });

  app.get(['/deployed/:deployId/', '/deployed/:deployId/*'], async (req, res) => {
    await serveDeployedSiteAsset(req, res);
  });

  app.post('/api/securly/check-batch', async (req, res) => {
    const body = (req.body ?? {}) as Partial<CheckBatchRequest>;
    const rawLinks = Array.isArray(body.links) ? body.links : [];
    if (rawLinks.length === 0) {
      res.status(400).json({ error: 'Provide at least one link to check.' });
      return;
    }
    if (rawLinks.length > MAX_BATCH_SIZE) {
      res.status(400).json({
        error: `Batch size exceeds limit of ${MAX_BATCH_SIZE} links per request.`,
      });
      return;
    }

    const useremail =
      typeof body.useremail === 'string' && body.useremail.includes('@')
        ? body.useremail.trim()
        : DEFAULT_SECURLY_EMAIL;
    const extensionId =
      typeof body.extensionId === 'string' && body.extensionId.trim()
        ? body.extensionId.trim()
        : DEFAULT_EXTENSION_ID;

    const results = await runWithConcurrency(
      rawLinks,
      CHECK_CONCURRENCY,
      async (item, index): Promise<CheckedLinkResult> => {
        const inputStr = typeof item?.url === 'string' ? item.url.trim() : '';
        const label = typeof item?.label === 'string' ? item.label.trim() : '';
        const normalized = normalizeTargetUrl(inputStr);

        if (!normalized) {
          return {
            id: `${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`,
            input: inputStr,
            url: inputStr,
            host: inputStr,
            label,
            status: 'unknown',
            bucket: 'other',
            bucketReason: 'Invalid URL or domain',
            securlyCategories: [],
            detail: 'Invalid URL or domain format.',
            matched: [],
            raw: {
              decision: 'ERROR',
              clusterUrl: null,
              extensionId,
              extensionVersion: null,
              policyId: '-1',
              categoryId: '-1',
              bitLabels: [],
              rawResponse: 'INVALID_URL',
              cacheable: false,
            },
            checkedAt: new Date().toISOString(),
            error: 'Invalid URL or domain format.',
          };
        }

        try {
          const securly = await checkSecurlyFilter({
            useremail,
            host: normalized.host,
            url: normalized.url,
            extensionId,
          });
          const categorized = categorizeLink({
            url: normalized.url,
            host: normalized.host,
            label,
            securlyCategories: securly.categories,
          });

          return {
            id: `${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`,
            input: inputStr,
            url: normalized.url,
            host: normalized.host,
            label,
            status: securly.status,
            bucket: categorized.bucket,
            bucketReason: categorized.reason,
            securlyCategories: securly.categories,
            detail: securly.detail,
            matched: securly.matched,
            raw: securly.raw,
            checkedAt: new Date().toISOString(),
          };
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Securly lookup failed';
          const categorized = categorizeLink({
            url: normalized.url,
            host: normalized.host,
            label,
          });

          return {
            id: `${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`,
            input: inputStr,
            url: normalized.url,
            host: normalized.host,
            label,
            status: 'unknown',
            bucket: categorized.bucket,
            bucketReason: categorized.reason,
            securlyCategories: [],
            detail: message,
            matched: [],
            raw: {
              decision: 'ERROR',
              clusterUrl: null,
              extensionId,
              extensionVersion: null,
              policyId: '-1',
              categoryId: '-1',
              bitLabels: [],
              rawResponse: 'NETWORK_ERROR',
              cacheable: false,
            },
            checkedAt: new Date().toISOString(),
            error: message,
          };
        }
      },
    );

    res.json({
      useremail,
      extensionId,
      results,
    });
  });

  let viteServer: Awaited<ReturnType<typeof createViteServer>> | null = null;

  if (process.env.NODE_ENV !== 'production') {
    process.env.DISABLE_HMR = 'true';
    const vitePromise = createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    }).then((server) => {
      viteServer = server;
      return server;
    });

    vitePromise.catch((err) => {
      console.error('Failed to initialize Vite dev server:', err);
      process.exit(1);
    });

    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const vite = viteServer ?? (await vitePromise);
        const result = await vite.transformRequest('/@vite/client');
        if (!result) return next();
        const patched = result.code.replace(
          'transport.connect(createHMRHandler(handleMessage));',
          '/* HMR disabled */',
        );
        res.type('application/javascript').send(patched);
      } catch {
        next();
      }
    });

    app.use(async (req, res, next) => {
      try {
        const vite = viteServer ?? (await vitePromise);
        vite.middlewares(req, res, next);
      } catch (err) {
        next(err);
      }
    });
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.on('upgrade', (req, socket, head) => {
    const reqUrl = req.url ?? '';
    if (reqUrl === '/wisp' || reqUrl.startsWith('/wisp/')) {
      if (!isSameOriginUpgrade(req)) {
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
      wisp.routeRequest(req, socket, head);
      return;
    }
    socket.destroy();
  });

  httpServer.on('error', (err) => {
    console.error('HTTP server error:', err);
    process.exit(1);
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Securly Link Inspector listening on http://0.0.0.0:${PORT}`);
  });

  const shutdown = () => {
    httpServer.close(() => {
      if (viteServer) {
        void viteServer.close().finally(() => process.exit(0));
      } else {
        process.exit(0);
      }
    });
    setTimeout(() => process.exit(0), 3000).unref();
  };

  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
