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
import { SOURCES_CATALOG, isValidSourceId, runSourceSearch } from './server/sourceSearch.ts';
import { fetchObsidianCatalog } from './server/obsidianProxy.ts';
import {
  getMonochromeAlbumTracks,
  getMonochromeArtistDetail,
  getMonochromeFeatured,
  getMonochromeLyrics,
  searchMonochromeCatalog,
  streamMonochromeAudio,
} from './server/monochromeProxy.ts';
import {
  DEFAULT_EXTENSION_ID,
  DEFAULT_SECURLY_EMAIL,
  checkSecurlyFilter,
} from './server/securly.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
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
      res.status(400).json({ error: 'Please provide a Google Doc or website URL.' });
      return;
    }

    try {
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
    const githubIoOnly = body.githubIoOnly !== false;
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

  app.post('/api/sources/search', async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (!isValidSourceId(body.sourceId)) {
      res.status(400).json({ error: 'Please select a valid link source.' });
      return;
    }

    const query = typeof body.query === 'string' ? body.query.trim().slice(0, 120) : '';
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
        sourceId: body.sourceId,
        query,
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

  app.get('/api/monochrome/featured', async (_req, res) => {
    try {
      const data = await getMonochromeFeatured();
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
    try {
      const data = await searchMonochromeCatalog(query, customInstance);
      res.json(data);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Monochrome catalog search failed.';
      res.status(502).json({ error: message });
    }
  });

  app.get('/api/monochrome/album/:albumId', async (req, res) => {
    try {
      const data = await getMonochromeAlbumTracks(req.params.albumId || '');
      res.json(data);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unable to load Monochrome album.';
      res.status(502).json({ error: message });
    }
  });

  app.get('/api/monochrome/artist/:provider/:artistId', async (req, res) => {
    try {
      const data = await getMonochromeArtistDetail(
        req.params.provider || 'deezer',
        req.params.artistId || '',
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

  if (process.env.NODE_ENV !== 'production') {
    process.env.DISABLE_HMR = 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    app.get('/@vite/client', async (_req, res, next) => {
      try {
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
    app.use(vite.middlewares);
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

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Securly Link Inspector listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
