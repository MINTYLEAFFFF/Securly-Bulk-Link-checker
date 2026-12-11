import type { ObsidianCatalogResponse, ObsidianGame } from '../src/types.ts';
import { assertSafePublicUrl } from './extractor.ts';

const OBSIDIAN_CATALOG_URL = 'https://playobsidian.com/api/catalog';
const OBSIDIAN_CAROUSEL_IDS = [
  '2e3a7661-1d57-40f5-872d-79a414b8d78d',
  '9f5f39e7-0ed2-4f4c-acd1-6ded48ae3d87',
  'eb26a628-aac9-4016-9071-cfb3fd0ce999',
  '52670c5c-f85c-44b2-8306-8d6381466199',
  '440c5a5c-4e43-4404-90dd-67d0c877fcf3',
  '9677f340-512e-4c63-9dde-f11bb5db89cd',
  'db2fd199-a687-4055-818b-6aac58f4f070',
];
const OBSIDIAN_FEATURED_IDS = [
  '6f324fd5-98e0-4184-9d0e-78b75febe17b',
  '349c92c6-5f9c-4a8a-87aa-05d3b6819f42',
  'a498930d-5864-472b-ac6f-e1e41886c095',
  '04fbf3d8-9e73-4f23-b7c7-c98ca35ec61f',
  'ef975f24-ab82-4881-9ae5-37ff29b6edbe',
  '2e3a7661-1d57-40f5-872d-79a414b8d78d',
  'a00b13bd-5a07-43f5-9c42-edc4addf3f58',
  '2e8fce5c-f284-4c4a-9215-d3815e647ff5',
  'b419ebc8-02cf-4ac8-8d10-b5b96dabba0d',
  'd41d9e86-3046-4cd1-9a5f-9caf641d5dca',
  '9677f340-512e-4c63-9dde-f11bb5db89cd',
];

const CACHE_TTL_MS = 10 * 60 * 1000;
const FETCH_TIMEOUT_MS = 9000;

interface RawObsidianItem {
  id?: unknown;
  title?: unknown;
  developer?: unknown;
  description?: unknown;
  type?: unknown;
  tags?: unknown;
  version?: unknown;
  internalVersion?: unknown;
  path?: unknown;
  emulator?: unknown;
  rom?: unknown;
  dateAdded?: unknown;
}

let cachedCatalog: { expiresAt: number; payload: ObsidianCatalogResponse } | null = null;

function mapObsidianGame(raw: RawObsidianItem): ObsidianGame | null {
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  const title = typeof raw.title === 'string' ? raw.title.trim() : '';
  if (!id || !title || !/^[a-z0-9-]+$/i.test(id)) return null;

  const type = typeof raw.type === 'string' && raw.type.trim() ? raw.type.trim() : 'HTML';
  const version = typeof raw.version === 'string' ? raw.version.trim() : undefined;
  const internalVersion =
    typeof raw.internalVersion === 'string' ? raw.internalVersion.trim() : undefined;
  const path = typeof raw.path === 'string' ? raw.path.trim() : '/index.html';
  const ver = version || internalVersion || '';

  let launchUrl = `https://playobsidian.com/launch/${encodeURIComponent(id)}`;
  if (type === 'HTML' && ver) {
    const cleanPath = path.startsWith('/') ? path : `/${path}`;
    launchUrl = `https://playobsidian.com/cdn/assets/html/${encodeURIComponent(id)}/${encodeURIComponent(ver)}${cleanPath}`;
  }

  const tags = Array.isArray(raw.tags)
    ? raw.tags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
    : [];

  return {
    id,
    title,
    developer:
      typeof raw.developer === 'string' && raw.developer.trim() ? raw.developer.trim() : 'Community',
    description: typeof raw.description === 'string' ? raw.description.trim() : '',
    type,
    tags,
    version,
    internalVersion,
    path,
    emulator: typeof raw.emulator === 'string' ? raw.emulator.trim() : undefined,
    rom: typeof raw.rom === 'string' ? raw.rom.trim() : undefined,
    dateAdded: typeof raw.dateAdded === 'string' ? raw.dateAdded.trim() : undefined,
    coverUrl: `https://playobsidian.com/cdn/assets/assets/${encodeURIComponent(id)}/cover.webp`,
    launchUrl,
    storePageUrl: `https://playobsidian.com/store/${encodeURIComponent(id)}`,
  };
}

export async function fetchObsidianCatalog(): Promise<ObsidianCatalogResponse> {
  if (cachedCatalog && Date.now() < cachedCatalog.expiresAt) {
    return cachedCatalog.payload;
  }

  const safeUrl = await assertSafePublicUrl(OBSIDIAN_CATALOG_URL);
  if (safeUrl.hostname.toLowerCase() !== 'playobsidian.com') {
    throw new Error('Disallowed Obsidian catalog host.');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const response = await fetch(safeUrl.toString(), {
      method: 'GET',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        Accept: 'application/json',
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`Obsidian catalog returned HTTP ${response.status}`);
    }

    const rawJson = (await response.json()) as unknown;
    if (!Array.isArray(rawJson)) {
      throw new Error('Unexpected Obsidian catalog payload format.');
    }

    const games: ObsidianGame[] = [];
    for (const item of rawJson) {
      if (item && typeof item === 'object') {
        const mapped = mapObsidianGame(item as RawObsidianItem);
        if (mapped) games.push(mapped);
      }
    }

    const payload: ObsidianCatalogResponse = {
      games,
      carouselIds: OBSIDIAN_CAROUSEL_IDS,
      featuredIds: OBSIDIAN_FEATURED_IDS,
      total: games.length,
      fetchedAt: new Date().toISOString(),
      sourceUrl: OBSIDIAN_CATALOG_URL,
    };

    cachedCatalog = {
      expiresAt: Date.now() + CACHE_TTL_MS,
      payload,
    };

    return payload;
  } finally {
    clearTimeout(timer);
  }
}
