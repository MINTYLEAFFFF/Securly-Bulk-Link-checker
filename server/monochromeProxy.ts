import type { Request, Response } from 'express';
import type {
  MonochromeAlbum,
  MonochromeArtist,
  MonochromeLyricsResponse,
  MonochromeSearchResponse,
  MonochromeTrack,
} from '../src/types.ts';
import { assertSafePublicUrl } from './extractor.ts';

const AUDIUS_API = 'https://api.audius.co';
const AUDIUS_APP_NAME = 'MonochromePlayer';
const SAAVN_PRIMARY_API = 'https://jiosaavn-api-privatecvc2.vercel.app';
const SAAVN_BACKUP_API = 'https://saavn.sumit.co/api';
const DEEZER_API = 'https://api.deezer.com';
const LRCLIB_API = 'https://lrclib.net';
const UPSTREAM_TIMEOUT_MS = 8500;
const STREAM_TIMEOUT_MS = 20000;
const MAX_AUDIO_REDIRECTS = 6;
const AUDIUS_ID_RE = /^[a-zA-Z0-9]{2,32}$/;
const MIN_FULL_SONG_SEC = 36;

const ALLOWED_STATIC_AUDIO_HOST_SUFFIXES = [
  '.audius.co',
  '.saavncdn.com',
  '.scdn.co',
  '.sndcdn.com',
  '.theblueprint.xyz',
  '.monophonic.org',
  '.monophonic.digital',
  '.figment.audio',
  '.figment.io',
];

function isAllowedAudioHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (lower === 'api.audius.co') return true;
  return ALLOWED_STATIC_AUDIO_HOST_SUFFIXES.some((suffix) => lower.endsWith(suffix));
}

function isPreviewSnippetHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return (
    lower.endsWith('.dzcdn.net') ||
    lower.endsWith('.mzstatic.com') ||
    lower === 'audio-ssl.itunes.apple.com'
  );
}

function decodeHtmlEntities(input: string): string {
  if (!input || !input.includes('&')) return input;
  return input
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, num: string) => {
      const code = Number.parseInt(num, 10);
      return Number.isFinite(code) && code > 0 ? String.fromCharCode(code) : _;
    });
}

function buildSafeBaseFilename(artistName: string, title: string): string {
  const raw = `${artistName} - ${title}`
    .replace(/[\r\n\t\0]/g, ' ')
    .replace(/[<>:"/\\|?*]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);
  return raw || 'monochrome-track';
}

function extensionFromContentType(contentType: string | null): string {
  const ct = (contentType || '').toLowerCase();
  if (ct.includes('flac')) return '.flac';
  if (ct.includes('mp4') || ct.includes('m4a') || ct.includes('aac')) return '.m4a';
  if (ct.includes('ogg') || ct.includes('opus')) return '.ogg';
  if (ct.includes('wav')) return '.wav';
  if (ct.includes('webm')) return '.webm';
  return '.mp3';
}

function buildContentDisposition(rawBaseName: string, ext: string): string {
  const cleaned =
    rawBaseName
      .replace(/[\r\n\t\0]/g, ' ')
      .replace(/[<>:"/\\|?*]/g, '')
      .replace(/\.(mp3|m4a|flac|wav|ogg|webm|aac)$/i, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 100) || 'monochrome-track';

  const asciiFallback =
    cleaned
      .replace(/[^\x20-\x7E]/g, '')
      .replace(/["\\;]/g, '')
      .trim() || 'monochrome-track';

  const utf8Encoded = encodeURIComponent(`${cleaned}${ext}`);
  return `attachment; filename="${asciiFallback}${ext}"; filename*=UTF-8''${utf8Encoded}`;
}

async function fetchJsonSafe<T>(rawUrl: string): Promise<T | null> {
  let safeUrl: URL;
  try {
    safeUrl = await assertSafePublicUrl(rawUrl);
  } catch {
    return null;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  try {
    const res = await fetch(safeUrl.toString(), {
      method: 'GET',
      headers: {
        'User-Agent': 'MonochromePlayer/1.0',
        Accept: 'application/json',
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

interface RawAudiusArtwork {
  '150x150'?: string;
  '480x480'?: string;
  '1000x1000'?: string;
}

interface RawAudiusUser {
  id?: string;
  name?: string;
  handle?: string;
  bio?: string;
  follower_count?: number;
  profile_picture?: RawAudiusArtwork | null;
}

interface RawAudiusTrack {
  id?: string;
  title?: string;
  duration?: number;
  genre?: string;
  release_date?: string;
  is_streamable?: boolean;
  is_stream_gated?: boolean;
  is_available?: boolean;
  is_downloadable?: boolean;
  parental_warning_type?: string | null;
  artwork?: RawAudiusArtwork | null;
  user?: RawAudiusUser | null;
}

interface RawAudiusPlaylist {
  id?: string;
  playlist_name?: string;
  is_album?: boolean;
  track_count?: number;
  release_date?: string;
  artwork?: RawAudiusArtwork | null;
  user?: RawAudiusUser | null;
}

interface RawSaavnMediaItem {
  quality?: string;
  link?: string;
  url?: string;
}

interface RawSaavnArtistRef {
  id?: string;
  name?: string;
  image?: RawSaavnMediaItem[] | boolean;
  role?: string;
}

interface RawSaavnSong {
  id?: string;
  name?: string;
  title?: string;
  duration?: number | string;
  year?: string;
  releaseDate?: string | null;
  language?: string;
  explicitContent?: number | boolean | string;
  primaryArtists?: string | RawSaavnArtistRef[];
  primaryArtistsId?: string;
  artists?: {
    primary?: RawSaavnArtistRef[];
    featured?: RawSaavnArtistRef[];
    all?: RawSaavnArtistRef[];
  };
  album?: {
    id?: string;
    name?: string;
  };
  image?: RawSaavnMediaItem[];
  downloadUrl?: RawSaavnMediaItem[];
}

interface RawSaavnAlbum {
  id?: string;
  name?: string;
  title?: string;
  year?: string;
  releaseDate?: string | null;
  songCount?: number | string;
  primaryArtists?: string | RawSaavnArtistRef[];
  artists?: RawSaavnArtistRef[] | { primary?: RawSaavnArtistRef[] };
  image?: RawSaavnMediaItem[];
  songs?: RawSaavnSong[];
}

interface RawSaavnArtist {
  id?: string;
  name?: string;
  bio?: unknown;
  followerCount?: number | string;
  fanCount?: number | string;
  image?: RawSaavnMediaItem[];
  topSongs?: RawSaavnSong[];
  topAlbums?: RawSaavnAlbum[];
}

interface RawDeezerTrackMeta {
  title?: string;
  artist?: { name?: string };
}

function pickAudiusImage(art?: RawAudiusArtwork | null): string {
  if (!art) return '';
  return art['480x480'] || art['1000x1000'] || art['150x150'] || '';
}

function pickSaavnImage(items?: RawSaavnMediaItem[] | string | boolean | null): string {
  if (typeof items === 'string') return items.trim();
  if (!Array.isArray(items) || items.length === 0) return '';
  const preferred =
    items.find((i) => i.quality === '500x500') ||
    items.find((i) => i.quality === '150x150') ||
    items[items.length - 1];
  return (preferred?.link || preferred?.url || '').trim();
}

function pickBestSaavnAudio(
  items?: RawSaavnMediaItem[] | null,
): { url: string; qualityLabel: string } | null {
  if (!Array.isArray(items) || items.length === 0) return null;
  const order = ['320kbps', '160kbps', '96kbps', '48kbps', '12kbps'];
  for (const tier of order) {
    const found = items.find((i) => i.quality === tier && (i.link || i.url));
    if (found) {
      const url = (found.link || found.url || '').trim();
      if (url) {
        const num = tier.replace('kbps', '');
        return { url, qualityLabel: `AAC ${num} · FULL` };
      }
    }
  }
  const last = items[items.length - 1];
  const fallbackUrl = (last?.link || last?.url || '').trim();
  if (!fallbackUrl) return null;
  return { url: fallbackUrl, qualityLabel: 'AAC · FULL' };
}

function parseSaavnDuration(raw: number | string | undefined): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return Math.round(raw);
  if (typeof raw === 'string') {
    const parsed = Number.parseInt(raw, 10);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return 0;
}

function extractSaavnArtistInfo(song: RawSaavnSong): {
  artistName: string;
  artists: Array<{ id: string; name: string; avatar?: string | null }>;
} {
  const fromObj = song.artists?.primary;
  if (Array.isArray(fromObj) && fromObj.length > 0) {
    const list = fromObj
      .map((a) => ({
        id: (a.id || '').trim(),
        name: decodeHtmlEntities((a.name || '').trim()),
        avatar: pickSaavnImage(a.image) || null,
      }))
      .filter((a) => Boolean(a.name));
    if (list.length > 0) {
      return {
        artistName: list.map((a) => a.name).join(', '),
        artists: list,
      };
    }
  }

  if (Array.isArray(song.primaryArtists) && song.primaryArtists.length > 0) {
    const list = song.primaryArtists
      .map((a) => ({
        id: (a.id || '').trim(),
        name: decodeHtmlEntities((a.name || '').trim()),
        avatar: pickSaavnImage(a.image) || null,
      }))
      .filter((a) => Boolean(a.name));
    if (list.length > 0) {
      return {
        artistName: list.map((a) => a.name).join(', '),
        artists: list,
      };
    }
  }

  if (typeof song.primaryArtists === 'string' && song.primaryArtists.trim()) {
    const names = song.primaryArtists
      .split(',')
      .map((s) => decodeHtmlEntities(s.trim()))
      .filter(Boolean);
    const ids = (song.primaryArtistsId || '')
      .split(',')
      .map((s) => s.trim());
    const list = names.map((name, i) => ({
      id: ids[i] || '',
      name,
    }));
    if (list.length > 0) {
      return {
        artistName: names.join(', '),
        artists: list,
      };
    }
  }

  return {
    artistName: 'Unknown Artist',
    artists: [{ id: '', name: 'Unknown Artist' }],
  };
}

function mapAudiusTrack(
  item: RawAudiusTrack,
  options?: { albumTitleOverride?: string; allowShortAlbumTrack?: boolean },
): MonochromeTrack | null {
  const id = typeof item.id === 'string' ? item.id.trim() : '';
  const title = typeof item.title === 'string' ? item.title.trim() : '';
  if (!id || !AUDIUS_ID_RE.test(id) || !title) return null;
  if (item.is_streamable === false || item.is_stream_gated === true || item.is_available === false) {
    return null;
  }

  const duration =
    typeof item.duration === 'number' && Number.isFinite(item.duration) && item.duration > 0
      ? Math.round(item.duration)
      : 0;
  if (!options?.allowShortAlbumTrack && duration > 0 && duration < MIN_FULL_SONG_SEC) {
    return null;
  }

  const artistName = item.user?.name?.trim() || item.user?.handle?.trim() || 'Unknown Artist';
  const artistId = typeof item.user?.id === 'string' ? item.user.id.trim() : '';
  const filename = buildSafeBaseFilename(artistName, title);

  return {
    id: `au-${id}`,
    provider: 'audius',
    title,
    artistName,
    artists: [
      {
        id: artistId,
        name: artistName,
        avatar: item.user?.profile_picture?.['150x150'] || null,
      },
    ],
    albumTitle: options?.albumTitleOverride || item.genre?.trim() || 'Single',
    coverUrl: pickAudiusImage(item.artwork),
    duration,
    qualityLabel: 'MP3 320 · FULL',
    explicit: Boolean(item.parental_warning_type),
    genre: item.genre?.trim() || undefined,
    releaseDate: item.release_date || undefined,
    streamUrl: `/api/monochrome/stream?provider=audius&id=${encodeURIComponent(id)}`,
    downloadUrl: `/api/monochrome/stream?provider=audius&id=${encodeURIComponent(id)}&download=1&filename=${encodeURIComponent(filename)}`,
    previewOnly: false,
  };
}

function mapAudiusPlaylist(item: RawAudiusPlaylist): MonochromeAlbum | null {
  const id = typeof item.id === 'string' ? item.id.trim() : '';
  const title = typeof item.playlist_name === 'string' ? item.playlist_name.trim() : '';
  if (!id || !AUDIUS_ID_RE.test(id) || !title) return null;
  return {
    id,
    provider: 'audius',
    title,
    artistName: item.user?.name?.trim() || item.user?.handle?.trim() || 'Audius Curator',
    coverUrl: pickAudiusImage(item.artwork),
    trackCount: typeof item.track_count === 'number' ? item.track_count : undefined,
    releaseDate: item.release_date || undefined,
  };
}

function mapAudiusArtist(item: RawAudiusUser): MonochromeArtist | null {
  const id = typeof item.id === 'string' ? item.id.trim() : '';
  const name = typeof item.name === 'string' ? item.name.trim() : '';
  if (!id || !AUDIUS_ID_RE.test(id) || !name) return null;
  return {
    id,
    provider: 'audius',
    name,
    avatarUrl: pickAudiusImage(item.profile_picture),
    followers: typeof item.follower_count === 'number' ? item.follower_count : undefined,
    bio: typeof item.bio === 'string' ? item.bio.trim() : undefined,
  };
}

function mapSaavnTrack(
  item: RawSaavnSong,
  options?: { albumTitleOverride?: string; allowShortAlbumTrack?: boolean },
): MonochromeTrack | null {
  const id = typeof item.id === 'string' ? item.id.trim() : '';
  const rawTitle = (item.name || item.title || '').trim();
  const title = decodeHtmlEntities(rawTitle);
  if (!id || !title) return null;

  const pickedAudio = pickBestSaavnAudio(item.downloadUrl);
  if (!pickedAudio) return null;

  const duration = parseSaavnDuration(item.duration);
  if (!options?.allowShortAlbumTrack && duration > 0 && duration < MIN_FULL_SONG_SEC) {
    return null;
  }

  const { artistName, artists } = extractSaavnArtistInfo(item);
  const albumTitle = decodeHtmlEntities(
    (options?.albumTitleOverride || item.album?.name || 'Single').trim(),
  );
  const filename = buildSafeBaseFilename(artistName, title);

  return {
    id: `sv-${id}`,
    provider: 'saavn',
    title,
    artistName,
    artists,
    albumId: item.album?.id?.trim() || undefined,
    albumTitle,
    coverUrl: pickSaavnImage(item.image),
    duration,
    qualityLabel: pickedAudio.qualityLabel,
    explicit: item.explicitContent === 1 || item.explicitContent === true || item.explicitContent === '1',
    genre: item.language ? item.language.trim() : undefined,
    releaseDate: item.releaseDate || item.year || undefined,
    streamUrl: `/api/monochrome/stream?provider=url&src=${encodeURIComponent(pickedAudio.url)}`,
    downloadUrl: `/api/monochrome/stream?provider=url&src=${encodeURIComponent(pickedAudio.url)}&download=1&filename=${encodeURIComponent(filename)}`,
    previewOnly: false,
  };
}

function mapSaavnAlbum(item: RawSaavnAlbum): MonochromeAlbum | null {
  const id = typeof item.id === 'string' ? item.id.trim() : '';
  const title = decodeHtmlEntities((item.name || item.title || '').trim());
  if (!id || !title) return null;

  let artistName = '';
  if (typeof item.primaryArtists === 'string') {
    artistName = decodeHtmlEntities(item.primaryArtists.trim());
  } else if (Array.isArray(item.primaryArtists) && item.primaryArtists.length > 0) {
    artistName = item.primaryArtists
      .map((a) => decodeHtmlEntities((a.name || '').trim()))
      .filter(Boolean)
      .join(', ');
  } else if (Array.isArray(item.artists) && item.artists.length > 0) {
    artistName = item.artists
      .slice(0, 2)
      .map((a) => decodeHtmlEntities((a.name || '').trim()))
      .filter(Boolean)
      .join(', ');
  } else if (
    item.artists &&
    !Array.isArray(item.artists) &&
    Array.isArray(item.artists.primary)
  ) {
    artistName = item.artists.primary
      .map((a) => decodeHtmlEntities((a.name || '').trim()))
      .filter(Boolean)
      .join(', ');
  }

  const trackCountNum =
    typeof item.songCount === 'number'
      ? item.songCount
      : typeof item.songCount === 'string'
        ? Number.parseInt(item.songCount, 10)
        : undefined;

  return {
    id,
    provider: 'saavn',
    title,
    artistName: artistName || 'Various Artists',
    coverUrl: pickSaavnImage(item.image),
    trackCount: Number.isFinite(trackCountNum) ? trackCountNum : undefined,
    releaseDate: item.releaseDate || item.year || undefined,
  };
}

function extractSaavnBio(raw: unknown): string | undefined {
  if (!raw) return undefined;
  let value: unknown = raw;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      try {
        value = JSON.parse(trimmed) as unknown;
      } catch {
        return decodeHtmlEntities(trimmed).slice(0, 360);
      }
    } else {
      return decodeHtmlEntities(trimmed).slice(0, 360);
    }
  }
  if (Array.isArray(value)) {
    const parts = value
      .map((entry) => {
        if (typeof entry === 'string') return decodeHtmlEntities(entry.trim());
        if (entry && typeof entry === 'object' && 'text' in entry) {
          const textVal = (entry as { text?: unknown }).text;
          return typeof textVal === 'string' ? decodeHtmlEntities(textVal.trim()) : '';
        }
        return '';
      })
      .filter(Boolean);
    const joined = parts.join(' ').trim();
    return joined ? joined.slice(0, 360) : undefined;
  }
  return undefined;
}

function mapSaavnArtist(item: RawSaavnArtist): MonochromeArtist | null {
  const id = typeof item.id === 'string' ? item.id.trim() : '';
  const name = decodeHtmlEntities((item.name || '').trim());
  if (!id || !name) return null;

  const followersRaw =
    typeof item.followerCount === 'number'
      ? item.followerCount
      : typeof item.followerCount === 'string'
        ? Number.parseInt(item.followerCount, 10)
        : typeof item.fanCount === 'number'
          ? item.fanCount
          : typeof item.fanCount === 'string'
            ? Number.parseInt(item.fanCount, 10)
            : undefined;

  return {
    id,
    provider: 'saavn',
    name,
    avatarUrl: pickSaavnImage(item.image),
    followers: Number.isFinite(followersRaw) ? followersRaw : undefined,
    bio: extractSaavnBio(item.bio),
  };
}

async function fetchSaavnWithFallback<T>(pathAndQuery: string): Promise<T | null> {
  const primary = await fetchJsonSafe<{ data?: T }>(`${SAAVN_PRIMARY_API}${pathAndQuery}`);
  if (primary?.data) return primary.data;
  const backup = await fetchJsonSafe<{ data?: T }>(`${SAAVN_BACKUP_API}${pathAndQuery}`);
  if (backup?.data) return backup.data;
  return null;
}

function normalizeMatchToken(raw: string): string {
  return decodeHtmlEntities(raw)
    .toLowerCase()
    .replace(/\((?:feat|ft|with|official|audio|video|explicit|remastered|clean)[^)]*\)/gi, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function scoreTrackCandidate(
  track: MonochromeTrack,
  targetTitle: string,
  targetArtist: string,
): number {
  const candTitle = normalizeMatchToken(track.title);
  const candArtist = normalizeMatchToken(track.artistName);
  const goalTitle = normalizeMatchToken(targetTitle);
  const goalArtist = normalizeMatchToken(targetArtist);

  let score = 0;
  if (candTitle === goalTitle) score += 100;
  else if (candTitle.includes(goalTitle) || goalTitle.includes(candTitle)) score += 60;

  if (goalArtist) {
    if (candArtist === goalArtist) score += 90;
    else if (candArtist.includes(goalArtist) || goalArtist.includes(candArtist)) score += 55;
  }

  if (/\b(karaoke|tribute|cover|instrumental|ringtone|8d audio|slowed|reverb)\b/i.test(track.title)) {
    score -= 40;
  }
  if (track.provider === 'saavn') score += 15;
  if (track.duration >= 60) score += 10;
  return score;
}

export async function resolveFullMonochromeTrack(params: {
  title: string;
  artist?: string;
  album?: string;
}): Promise<MonochromeTrack | null> {
  const title = params.title.trim().slice(0, 120);
  const artist = (params.artist || '').trim().slice(0, 100);
  if (!title) return null;

  const query = [title, artist].filter(Boolean).join(' ').trim();
  const encoded = encodeURIComponent(query);

  const [saavnPrimary, saavnBackup, audiusRes] = await Promise.all([
    fetchJsonSafe<{ data?: { results?: RawSaavnSong[] } }>(
      `${SAAVN_PRIMARY_API}/search/songs?query=${encoded}&limit=8`,
    ),
    fetchJsonSafe<{ data?: { results?: RawSaavnSong[] } }>(
      `${SAAVN_BACKUP_API}/search/songs?query=${encoded}&limit=8`,
    ),
    fetchJsonSafe<{ data?: RawAudiusTrack[] }>(
      `${AUDIUS_API}/v1/tracks/search?query=${encoded}&app_name=${AUDIUS_APP_NAME}&limit=8`,
    ),
  ]);

  const candidates: MonochromeTrack[] = [];
  for (const raw of saavnPrimary?.data?.results ?? []) {
    const mapped = mapSaavnTrack(raw);
    if (mapped) candidates.push(mapped);
  }
  for (const raw of saavnBackup?.data?.results ?? []) {
    const mapped = mapSaavnTrack(raw);
    if (mapped) candidates.push(mapped);
  }
  for (const raw of audiusRes?.data ?? []) {
    const mapped = mapAudiusTrack(raw);
    if (mapped) candidates.push(mapped);
  }

  if (candidates.length === 0) return null;

  candidates.sort(
    (a, b) => scoreTrackCandidate(b, title, artist) - scoreTrackCandidate(a, title, artist),
  );
  return candidates[0] ?? null;
}

interface RawDeezerArtistItem {
  id?: number;
  name?: string;
  picture_xl?: string;
  picture_big?: string;
  picture_medium?: string;
  picture?: string;
  nb_fan?: number;
}

interface RawDeezerAlbumItem {
  id?: number;
  title?: string;
  cover_big?: string;
  cover_medium?: string;
  nb_tracks?: number;
  release_date?: string;
  artist?: { id?: number; name?: string };
}

function mapDeezerArtist(item: RawDeezerArtistItem): MonochromeArtist | null {
  if (!item?.id || !item.name?.trim()) return null;
  return {
    id: String(item.id),
    provider: 'deezer',
    name: item.name.trim(),
    avatarUrl:
      item.picture_big || item.picture_medium || item.picture_xl || item.picture || '',
    followers: typeof item.nb_fan === 'number' ? item.nb_fan : undefined,
  };
}

function mapDeezerAlbum(item: RawDeezerAlbumItem, fallbackArtistName?: string): MonochromeAlbum | null {
  if (!item?.id || !item.title?.trim()) return null;
  return {
    id: String(item.id),
    provider: 'deezer',
    title: item.title.trim(),
    artistName: item.artist?.name?.trim() || fallbackArtistName || 'Various Artists',
    coverUrl: item.cover_big || item.cover_medium || '',
    trackCount: typeof item.nb_tracks === 'number' ? item.nb_tracks : undefined,
    releaseDate: item.release_date || undefined,
  };
}

function normalizeArtistNameKey(raw: string): string {
  return decodeHtmlEntities(raw)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const prev = new Array<number>(n + 1);
  const curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1]! + 1, prev[j]! + 1, prev[j - 1]! + cost);
    }
    for (let j = 0; j <= n; j++) prev[j] = curr[j]!;
  }
  return prev[n]!;
}

function diceCoefficient(a: string, b: string): number {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const bigrams = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i++) {
    const bg = a.slice(i, i + 2);
    bigrams.set(bg, (bigrams.get(bg) ?? 0) + 1);
  }
  let hits = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const bg = b.slice(i, i + 2);
    const count = bigrams.get(bg) ?? 0;
    if (count > 0) {
      hits++;
      bigrams.set(bg, count - 1);
    }
  }
  return (2 * hits) / (a.length - 1 + (b.length - 1));
}

function isCompositeArtistCredit(name: string): boolean {
  return /[,;&]|(\bfeat\.?\b)|(\bft\.?\b)/i.test(name);
}

function extractPrimaryArtistName(rawName: string): string {
  const decoded = decodeHtmlEntities(rawName).trim();
  const split = decoded.split(/\s*(?:,|;|&|\bfeat\.?\b|\bft\.?\b|\bwith\b)\s*/i)[0]?.trim();
  return split && split.length >= 2 ? split : decoded;
}

function scoreArtistCloseness(artist: MonochromeArtist, rawQuery: string): number {
  const goal = normalizeArtistNameKey(rawQuery);
  const cand = normalizeArtistNameKey(artist.name);
  if (!goal || !cand) return 0;

  let score = 0;
  if (cand === goal) {
    score += 650;
  } else if (cand.startsWith(goal)) {
    score += 420;
  } else {
    const candWords = cand.split(' ');
    const goalWords = goal.split(' ');
    if (goalWords.every((gw) => candWords.some((cw) => cw === gw))) {
      score += 360;
    } else if (goalWords.every((gw) => candWords.some((cw) => cw.startsWith(gw)))) {
      score += 290;
    } else if (cand.includes(goal) || goal.includes(cand)) {
      score += 220;
    }
  }

  // Fuzzy closeness (handles typos like "kenrick", "billie elish", "daft pnk")
  const maxLen = Math.max(cand.length, goal.length, 1);
  const editSim = Math.max(0, 1 - levenshteinDistance(cand, goal) / maxLen);
  const bigramSim = diceCoefficient(cand, goal);
  score += Math.round((editSim * 140 + bigramSim * 140));

  // Best token similarity against multi-word names
  const candParts = cand.split(' ');
  const bestTokenSim = candParts.reduce((best, w) => Math.max(best, diceCoefficient(w, goal)), 0);
  score += Math.round(bestTokenSim * 90);

  // Penalize compilation/writer credit mashups unless the query itself contains separators
  if (!isCompositeArtistCredit(rawQuery) && isCompositeArtistCredit(artist.name)) {
    score -= 180;
    const commaCount = (artist.name.match(/[,;]/g) ?? []).length;
    if (commaCount >= 2) score -= 140;
  }

  if (artist.avatarUrl) score += 35;
  if (artist.provider === 'deezer') score += 30;
  else if (artist.provider === 'saavn') score += 15;

  if (typeof artist.followers === 'number' && artist.followers > 0) {
    score += Math.min(110, Math.round(Math.log10(artist.followers + 1) * 16));
  }

  return score;
}

function mergeAndRankArtists(
  candidates: MonochromeArtist[],
  rawQuery?: string,
): MonochromeArtist[] {
  const byKey = new Map<string, MonochromeArtist>();

  for (const item of candidates) {
    const key = normalizeArtistNameKey(item.name);
    if (!key || key === 'unknown artist' || key === 'various artists') continue;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, item);
      continue;
    }

    const itemScore =
      (item.provider === 'deezer' ? 40 : item.provider === 'saavn' ? 25 : 10) +
      (item.avatarUrl ? 25 : 0) +
      (item.followers ? Math.min(30, Math.log10(item.followers + 1) * 4) : 0);
    const existScore =
      (existing.provider === 'deezer' ? 40 : existing.provider === 'saavn' ? 25 : 10) +
      (existing.avatarUrl ? 25 : 0) +
      (existing.followers ? Math.min(30, Math.log10(existing.followers + 1) * 4) : 0);

    const winner = itemScore > existScore ? item : existing;
    const loser = winner === item ? existing : item;
    byKey.set(key, {
      ...winner,
      avatarUrl: winner.avatarUrl || loser.avatarUrl,
      followers: winner.followers ?? loser.followers,
      bio: winner.bio || loser.bio,
    });
  }

  const list = Array.from(byKey.values());
  if (rawQuery && rawQuery.trim()) {
    list.sort((a, b) => scoreArtistCloseness(b, rawQuery) - scoreArtistCloseness(a, rawQuery));
  }
  return list;
}

const FEATURED_DISCOVERY_GENRES = [
  'pop hits',
  'hip hop',
  'electronic dance',
  'indie pop',
  'alternative rock',
  'r&b soul',
  'synthwave',
  'lo-fi chill',
  'latin hits',
  'house music',
  'rap',
  'jazz fusion',
  'dream pop',
  'afrobeats',
  'funk groove',
  'metal',
];

export async function getMonochromeFeatured(page = 1): Promise<MonochromeSearchResponse> {
  const safePage = Number.isFinite(page) && page >= 1 ? Math.floor(page) : 1;

  if (safePage > 1) {
    const genre =
      FEATURED_DISCOVERY_GENRES[(safePage - 2) % FEATURED_DISCOVERY_GENRES.length]!;
    const subPage = Math.floor((safePage - 2) / FEATURED_DISCOVERY_GENRES.length) + 1;
    const encoded = encodeURIComponent(genre);
    const offset = (safePage - 1) * 20;

    const [
      saavnSongsRes,
      saavnAlbumsRes,
      saavnArtistsRes,
      audiusTracksRes,
      audiusPlaylistsRes,
      audiusUsersRes,
      deezerArtistsRes,
    ] = await Promise.all([
      fetchSaavnWithFallback<{ results?: RawSaavnSong[] }>(
        `/search/songs?query=${encoded}&page=${subPage}&limit=25`,
      ),
      fetchSaavnWithFallback<{ results?: RawSaavnAlbum[] }>(
        `/search/albums?query=${encoded}&page=${subPage}&limit=15`,
      ),
      fetchSaavnWithFallback<{ results?: RawSaavnArtist[] }>(
        `/search/artists?query=${encoded}&page=${subPage}&limit=15`,
      ),
      fetchJsonSafe<{ data?: RawAudiusTrack[] }>(
        `${AUDIUS_API}/v1/tracks/search?query=${encoded}&app_name=${AUDIUS_APP_NAME}&limit=20&offset=${(subPage - 1) * 20}`,
      ),
      fetchJsonSafe<{ data?: RawAudiusPlaylist[] }>(
        `${AUDIUS_API}/v1/playlists/search?query=${encoded}&app_name=${AUDIUS_APP_NAME}&limit=12&offset=${(subPage - 1) * 12}`,
      ),
      fetchJsonSafe<{ data?: RawAudiusUser[] }>(
        `${AUDIUS_API}/v1/users/search?query=${encoded}&app_name=${AUDIUS_APP_NAME}&limit=12&offset=${(subPage - 1) * 12}`,
      ),
      fetchJsonSafe<{ data?: RawDeezerArtistItem[] }>(
        `${DEEZER_API}/chart/0/artists?index=${offset}&limit=20`,
      ),
    ]);

    const tracks: MonochromeTrack[] = [];
    const seenKeys = new Set<string>();
    const pushTrack = (mapped: MonochromeTrack | null) => {
      if (!mapped) return;
      const key = `${mapped.title.toLowerCase()}::${mapped.artistName.toLowerCase()}`;
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        tracks.push(mapped);
      }
    };

    for (const raw of saavnSongsRes?.results ?? []) pushTrack(mapSaavnTrack(raw));
    for (const raw of audiusTracksRes?.data ?? []) pushTrack(mapAudiusTrack(raw));

    const albums: MonochromeAlbum[] = [];
    const seenAlbums = new Set<string>();
    for (const raw of saavnAlbumsRes?.results ?? []) {
      const mapped = mapSaavnAlbum(raw);
      if (mapped && !seenAlbums.has(mapped.id)) {
        seenAlbums.add(mapped.id);
        albums.push(mapped);
      }
    }
    for (const raw of audiusPlaylistsRes?.data ?? []) {
      const mapped = mapAudiusPlaylist(raw);
      if (mapped && !seenAlbums.has(mapped.id)) {
        seenAlbums.add(mapped.id);
        albums.push(mapped);
      }
    }

    const artistCandidates: MonochromeArtist[] = [];
    for (const raw of deezerArtistsRes?.data ?? []) {
      const mapped = mapDeezerArtist(raw);
      if (mapped) artistCandidates.push(mapped);
    }
    for (const raw of saavnArtistsRes?.results ?? []) {
      const mapped = mapSaavnArtist(raw);
      if (mapped && !isCompositeArtistCredit(mapped.name)) artistCandidates.push(mapped);
    }
    for (const raw of audiusUsersRes?.data ?? []) {
      const mapped = mapAudiusArtist(raw);
      if (mapped) artistCandidates.push(mapped);
    }
    for (const t of tracks) {
      const primary = t.artists?.[0];
      if (primary && primary.id && primary.name && primary.name !== 'Unknown Artist') {
        artistCandidates.push({
          id: primary.id,
          provider: t.provider,
          name: primary.name,
          avatarUrl: primary.avatar || t.coverUrl || '',
        });
      }
    }

    return {
      query: '',
      providerMode: 'Full-Track Hi-Fi · Audius + LRCLIB',
      tracks,
      albums,
      artists: mergeAndRankArtists(artistCandidates),
    };
  }

  const [
    saavnTrendingToday,
    saavnMostSearched,
    saavnModules,
    audiusTracksRes,
    audiusPlaylistsRes,
    audiusArtistsRes,
    deezerChartArtistsRes,
  ] = await Promise.all([
    fetchSaavnWithFallback<{ songs?: RawSaavnSong[] }>('/playlists?id=110858205'),
    fetchSaavnWithFallback<{ songs?: RawSaavnSong[] }>('/playlists?id=945969391'),
    fetchSaavnWithFallback<{ albums?: RawSaavnAlbum[] }>('/modules?language=english'),
    fetchJsonSafe<{ data?: RawAudiusTrack[] }>(
      `${AUDIUS_API}/v1/tracks/trending?app_name=${AUDIUS_APP_NAME}&limit=25`,
    ),
    fetchJsonSafe<{ data?: RawAudiusPlaylist[] }>(
      `${AUDIUS_API}/v1/playlists/trending?app_name=${AUDIUS_APP_NAME}&limit=12`,
    ),
    fetchJsonSafe<{ data?: RawAudiusUser[] }>(
      `${AUDIUS_API}/v1/users/trending?app_name=${AUDIUS_APP_NAME}&limit=12`,
    ),
    fetchJsonSafe<{ data?: RawDeezerArtistItem[] }>(
      `${DEEZER_API}/chart/0/artists?index=0&limit=20`,
    ),
  ]);

  const tracks: MonochromeTrack[] = [];
  const seenKeys = new Set<string>();

  const pushTrack = (mapped: MonochromeTrack | null) => {
    if (!mapped) return;
    const key = `${mapped.title.toLowerCase()}::${mapped.artistName.toLowerCase()}`;
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      tracks.push(mapped);
    }
  };

  for (const raw of saavnTrendingToday?.songs ?? []) {
    pushTrack(mapSaavnTrack(raw));
  }
  for (const raw of saavnMostSearched?.songs ?? []) {
    pushTrack(mapSaavnTrack(raw));
  }
  for (const raw of audiusTracksRes?.data ?? []) {
    pushTrack(mapAudiusTrack(raw));
  }

  const albums: MonochromeAlbum[] = [];
  const seenAlbums = new Set<string>();
  for (const raw of saavnModules?.albums ?? []) {
    const mapped = mapSaavnAlbum(raw);
    if (mapped && !seenAlbums.has(mapped.id)) {
      seenAlbums.add(mapped.id);
      albums.push(mapped);
    }
  }
  for (const raw of audiusPlaylistsRes?.data ?? []) {
    const mapped = mapAudiusPlaylist(raw);
    if (mapped && !seenAlbums.has(mapped.id)) {
      seenAlbums.add(mapped.id);
      albums.push(mapped);
    }
  }

  const artistCandidates: MonochromeArtist[] = [];
  for (const raw of deezerChartArtistsRes?.data ?? []) {
    const mapped = mapDeezerArtist(raw);
    if (mapped) artistCandidates.push(mapped);
  }
  for (const t of tracks) {
    const primary = t.artists?.[0];
    if (primary && primary.id && primary.name && primary.name !== 'Unknown Artist') {
      artistCandidates.push({
        id: primary.id,
        provider: t.provider,
        name: primary.name,
        avatarUrl: primary.avatar || t.coverUrl || '',
      });
    }
  }
  for (const raw of audiusArtistsRes?.data ?? []) {
    const mapped = mapAudiusArtist(raw);
    if (mapped) artistCandidates.push(mapped);
  }
  for (const raw of audiusTracksRes?.data ?? []) {
    const mapped = raw.user ? mapAudiusArtist(raw.user) : null;
    if (mapped) artistCandidates.push(mapped);
  }

  return {
    query: '',
    providerMode: 'Full-Track Hi-Fi · Audius + LRCLIB',
    tracks,
    albums,
    artists: mergeAndRankArtists(artistCandidates),
  };
}

export async function searchMonochromeCatalog(
  rawQuery: string,
  customInstanceUrl?: string,
  page = 1,
): Promise<MonochromeSearchResponse> {
  const safePage = Number.isFinite(page) && page >= 1 ? Math.floor(page) : 1;
  const query = rawQuery.trim().slice(0, 120);
  if (!query) {
    return getMonochromeFeatured(safePage);
  }

  let hifiTracks: MonochromeTrack[] = [];
  let providerLabel = 'Full-Track Hi-Fi · Audius + LRCLIB';

  // If user configured an external Hi-Fi / Monochrome API instance, try it safely first on page 1
  if (safePage === 1 && customInstanceUrl && /^https:\/\//i.test(customInstanceUrl.trim())) {
    try {
      const base = await assertSafePublicUrl(customInstanceUrl.trim());
      const hifiRes = await fetchJsonSafe<{
        data?: { items?: Array<Record<string, unknown>> };
        items?: Array<Record<string, unknown>>;
      }>(`${base.origin}/search/?s=${encodeURIComponent(query)}`);
      const rawItems = hifiRes?.data?.items ?? hifiRes?.items ?? [];
      if (Array.isArray(rawItems) && rawItems.length > 0) {
        providerLabel = `${base.hostname} + Full-Track Catalog`;
        hifiTracks = rawItems
          .slice(0, 15)
          .map((item): MonochromeTrack | null => {
            const id = item.id != null ? String(item.id) : '';
            const title = typeof item.title === 'string' ? item.title : '';
            if (!id || !title) return null;
            const duration = typeof item.duration === 'number' ? item.duration : 0;
            if (duration > 0 && duration < MIN_FULL_SONG_SEC) return null;
            const artistObj =
              (item.artist as { id?: unknown; name?: string } | undefined) ??
              (Array.isArray(item.artists)
                ? (item.artists[0] as { id?: unknown; name?: string } | undefined)
                : undefined);
            const albumObj = item.album as
              | { id?: unknown; title?: string; cover?: string }
              | undefined;
            const coverUuid = typeof albumObj?.cover === 'string' ? albumObj.cover : '';
            const coverUrl = coverUuid.includes('-')
              ? `https://resources.tidal.com/images/${coverUuid.replace(/-/g, '/')}/640x640.jpg`
              : '';
            const trackStreamUrl = `${base.origin}/track/?id=${encodeURIComponent(id)}`;
            return {
              id: `hifi-${id}`,
              provider: 'hifi',
              title,
              artistName: artistObj?.name || 'Unknown Artist',
              artists: [
                {
                  id: artistObj?.id ? String(artistObj.id) : '',
                  name: artistObj?.name || 'Unknown Artist',
                },
              ],
              albumId: albumObj?.id ? String(albumObj.id) : undefined,
              albumTitle: albumObj?.title || 'Release',
              coverUrl,
              duration,
              qualityLabel:
                typeof item.audioQuality === 'string' ? item.audioQuality : 'HI-RES FLAC',
              explicit: Boolean(item.explicit),
              streamUrl: trackStreamUrl,
              downloadUrl: trackStreamUrl,
              previewOnly: false,
            };
          })
          .filter((x): x is MonochromeTrack => Boolean(x));
      }
    } catch {
      // Ignore invalid or unreachable custom Hi-Fi instance
    }
  }

  const encoded = encodeURIComponent(query);
  const offsetTracks = (safePage - 1) * 20;
  const offsetArtists = (safePage - 1) * 15;
  const offsetAlbums = (safePage - 1) * 12;

  const [
    saavnSongsRes,
    saavnAlbumsRes,
    saavnArtistsRes,
    auTracksRes,
    auPlaylistsRes,
    auUsersRes,
    deezerArtistsRes,
    deezerAlbumsRes,
  ] = await Promise.all([
    fetchSaavnWithFallback<{ results?: RawSaavnSong[] }>(
      `/search/songs?query=${encoded}&page=${safePage}&limit=25`,
    ),
    fetchSaavnWithFallback<{ results?: RawSaavnAlbum[] }>(
      `/search/albums?query=${encoded}&page=${safePage}&limit=12`,
    ),
    fetchSaavnWithFallback<{ results?: RawSaavnArtist[] }>(
      `/search/artists?query=${encoded}&page=${safePage}&limit=15`,
    ),
    fetchJsonSafe<{ data?: RawAudiusTrack[] }>(
      `${AUDIUS_API}/v1/tracks/search?query=${encoded}&app_name=${AUDIUS_APP_NAME}&limit=20&offset=${offsetTracks}`,
    ),
    fetchJsonSafe<{ data?: RawAudiusPlaylist[] }>(
      `${AUDIUS_API}/v1/playlists/search?query=${encoded}&app_name=${AUDIUS_APP_NAME}&limit=12&offset=${offsetAlbums}`,
    ),
    fetchJsonSafe<{ data?: RawAudiusUser[] }>(
      `${AUDIUS_API}/v1/users/search?query=${encoded}&app_name=${AUDIUS_APP_NAME}&limit=12&offset=${offsetArtists}`,
    ),
    fetchJsonSafe<{ data?: RawDeezerArtistItem[] }>(
      `${DEEZER_API}/search/artist?q=${encoded}&index=${offsetArtists}&limit=15`,
    ),
    fetchJsonSafe<{ data?: RawDeezerAlbumItem[] }>(
      `${DEEZER_API}/search/album?q=${encoded}&index=${offsetAlbums}&limit=12`,
    ),
  ]);

  const tracks: MonochromeTrack[] = [...hifiTracks];
  const seenTrackKeys = new Set<string>(
    hifiTracks.map((t) => `${t.title.toLowerCase()}::${t.artistName.toLowerCase()}`),
  );

  // Full studio tracks from JioSaavn first
  for (const raw of saavnSongsRes?.results ?? []) {
    const mapped = mapSaavnTrack(raw);
    if (!mapped) continue;
    const key = `${mapped.title.toLowerCase()}::${mapped.artistName.toLowerCase()}`;
    if (!seenTrackKeys.has(key)) {
      seenTrackKeys.add(key);
      tracks.push(mapped);
    }
  }

  // Full creator/indie/remix tracks from Audius
  for (const raw of auTracksRes?.data ?? []) {
    const mapped = mapAudiusTrack(raw);
    if (!mapped) continue;
    const key = `${mapped.title.toLowerCase()}::${mapped.artistName.toLowerCase()}`;
    if (!seenTrackKeys.has(key)) {
      seenTrackKeys.add(key);
      tracks.push(mapped);
    }
  }

  // On deeper Show More pages, if direct song hits taper off, expand via Deezer track search resolved to full tracks + related artists
  let relatedDeezerArtists: MonochromeArtist[] = [];
  if (safePage >= 2) {
    const firstArtistSeed = await fetchJsonSafe<{ data?: RawDeezerArtistItem[] }>(
      `${DEEZER_API}/search/artist?q=${encoded}&index=0&limit=3`,
    );
    const seedId = firstArtistSeed?.data?.[0]?.id;
    const extraTasks: Array<Promise<void>> = [];

    if (seedId) {
      extraTasks.push(
        (async () => {
          const relRes = await fetchJsonSafe<{ data?: RawDeezerArtistItem[] }>(
            `${DEEZER_API}/artist/${seedId}/related?limit=25`,
          );
          const mappedRel = (relRes?.data ?? [])
            .map(mapDeezerArtist)
            .filter((a): a is MonochromeArtist => Boolean(a));
          const sliceStart = ((safePage - 2) * 8) % Math.max(1, mappedRel.length);
          relatedDeezerArtists = [
            ...mappedRel.slice(sliceStart),
            ...mappedRel.slice(0, sliceStart),
          ];
        })(),
      );
    }

    if (tracks.length < 10) {
      extraTasks.push(
        (async () => {
          const dzTrackRes = await fetchJsonSafe<{ data?: RawDeezerTrackMeta[] }>(
            `${DEEZER_API}/search/track?q=${encoded}&index=${offsetTracks}&limit=12`,
          );
          const resolved = await Promise.all(
            (dzTrackRes?.data ?? []).map((m) =>
              resolveFullMonochromeTrack({
                title: m.title || '',
                artist: m.artist?.name || '',
              }),
            ),
          );
          for (const full of resolved) {
            if (!full) continue;
            const key = `${full.title.toLowerCase()}::${full.artistName.toLowerCase()}`;
            if (!seenTrackKeys.has(key)) {
              seenTrackKeys.add(key);
              tracks.push(full);
            }
          }
        })(),
      );
    }

    await Promise.all(extraTasks);
  }

  const albums: MonochromeAlbum[] = [];
  const seenAlbumKeys = new Set<string>();
  const pushAlbum = (alb: MonochromeAlbum | null) => {
    if (!alb) return;
    const key = `${alb.title.toLowerCase()}::${alb.artistName.toLowerCase()}`;
    if (!seenAlbumKeys.has(key)) {
      seenAlbumKeys.add(key);
      albums.push(alb);
    }
  };

  for (const raw of saavnAlbumsRes?.results ?? []) pushAlbum(mapSaavnAlbum(raw));
  for (const raw of deezerAlbumsRes?.data ?? []) pushAlbum(mapDeezerAlbum(raw));
  for (const raw of auPlaylistsRes?.data ?? []) pushAlbum(mapAudiusPlaylist(raw));

  const artistCandidates: MonochromeArtist[] = [
    ...(deezerArtistsRes?.data ?? [])
      .map(mapDeezerArtist)
      .filter((ar): ar is MonochromeArtist => Boolean(ar)),
    ...(saavnArtistsRes?.results ?? [])
      .map(mapSaavnArtist)
      .filter((ar): ar is MonochromeArtist => Boolean(ar)),
    ...(auUsersRes?.data ?? [])
      .map(mapAudiusArtist)
      .filter((ar): ar is MonochromeArtist => Boolean(ar)),
    ...relatedDeezerArtists,
  ];

  // Also include primary artists extracted directly from matched tracks
  for (const t of tracks) {
    for (const ref of t.artists ?? []) {
      const cleanName = ref.name?.trim();
      if (cleanName && cleanName.toLowerCase() !== 'unknown artist') {
        artistCandidates.push({
          id: ref.id?.trim() || 'lookup',
          provider: t.provider,
          name: cleanName,
          avatarUrl: ref.avatar || t.coverUrl || '',
        });
      }
    }
  }

  const artists = mergeAndRankArtists(artistCandidates, safePage === 1 ? query : undefined);

  return {
    query,
    providerMode: providerLabel,
    tracks,
    albums,
    artists,
  };
}

export async function getMonochromeAlbumTracks(
  albumId: string,
  provider?: string,
): Promise<{ album: MonochromeAlbum | null; tracks: MonochromeTrack[] }> {
  const trimmed = albumId.trim();
  if (!trimmed) return { album: null, tracks: [] };

  if (provider === 'audius') {
    if (!AUDIUS_ID_RE.test(trimmed)) return { album: null, tracks: [] };
    const [playlistRes, tracksRes] = await Promise.all([
      fetchJsonSafe<{ data?: RawAudiusPlaylist[] }>(
        `${AUDIUS_API}/v1/playlists/${encodeURIComponent(trimmed)}?app_name=${AUDIUS_APP_NAME}`,
      ),
      fetchJsonSafe<{ data?: RawAudiusTrack[] }>(
        `${AUDIUS_API}/v1/playlists/${encodeURIComponent(trimmed)}/tracks?app_name=${AUDIUS_APP_NAME}`,
      ),
    ]);
    const rawPlaylist = playlistRes?.data?.[0];
    const album = rawPlaylist ? mapAudiusPlaylist(rawPlaylist) : null;
    const rawTracks = tracksRes?.data ?? [];
    const tracks = rawTracks
      .map((t) =>
        mapAudiusTrack(t, {
          albumTitleOverride: album?.title,
          allowShortAlbumTrack: rawTracks.length > 1,
        }),
      )
      .filter((t): t is MonochromeTrack => Boolean(t));
    return { album, tracks };
  }

  if (provider === 'deezer') {
    // Deezer album IDs: resolve every track to full-length variants, never 30s previews
    const cleanId = trimmed.replace(/[^0-9]/g, '');
    if (!cleanId) return { album: null, tracks: [] };
    const data = await fetchJsonSafe<{
      id?: number;
      title?: string;
      cover_big?: string;
      cover_medium?: string;
      nb_tracks?: number;
      release_date?: string;
      artist?: { name?: string };
      tracks?: { data?: RawDeezerTrackMeta[] };
    }>(`${DEEZER_API}/album/${cleanId}`);
    if (!data?.id || !data.title) return { album: null, tracks: [] };

    const album: MonochromeAlbum = {
      id: String(data.id),
      provider: 'deezer',
      title: data.title,
      artistName: data.artist?.name || 'Unknown Artist',
      coverUrl: data.cover_big || data.cover_medium || '',
      trackCount: data.nb_tracks,
      releaseDate: data.release_date,
    };

    const metaTracks = (data.tracks?.data ?? []).slice(0, 24);
    const resolved = await Promise.all(
      metaTracks.map((m) =>
        resolveFullMonochromeTrack({
          title: m.title || '',
          artist: m.artist?.name || album.artistName,
          album: album.title,
        }),
      ),
    );
    return {
      album,
      tracks: resolved.filter((t): t is MonochromeTrack => Boolean(t)),
    };
  }

  // Saavn album (default) or playlist fallback when clicking a chart/module item
  const cleanId = encodeURIComponent(trimmed);
  const albumData = await fetchSaavnWithFallback<RawSaavnAlbum>(`/albums?id=${cleanId}`);
  if (albumData && Array.isArray(albumData.songs) && albumData.songs.length > 0) {
    const album = mapSaavnAlbum(albumData);
    const rawSongs = albumData.songs;
    const tracks = rawSongs
      .map((s) =>
        mapSaavnTrack(s, {
          albumTitleOverride: album?.title,
          allowShortAlbumTrack: rawSongs.length > 1,
        }),
      )
      .filter((t): t is MonochromeTrack => Boolean(t));
    return { album, tracks };
  }

  const playlistData = await fetchSaavnWithFallback<{
    id?: string;
    name?: string;
    title?: string;
    image?: RawSaavnMediaItem[];
    songs?: RawSaavnSong[];
  }>(`/playlists?id=${cleanId}`);

  if (playlistData && Array.isArray(playlistData.songs) && playlistData.songs.length > 0) {
    const albumTitle = decodeHtmlEntities((playlistData.name || playlistData.title || 'Collection').trim());
    const album: MonochromeAlbum = {
      id: playlistData.id || trimmed,
      provider: 'saavn',
      title: albumTitle,
      artistName: 'Monochrome Collection',
      coverUrl: pickSaavnImage(playlistData.image),
      trackCount: playlistData.songs.length,
    };
    const tracks = playlistData.songs
      .map((s) =>
        mapSaavnTrack(s, {
          allowShortAlbumTrack: playlistData.songs!.length > 1,
        }),
      )
      .filter((t): t is MonochromeTrack => Boolean(t));
    return { album, tracks };
  }

  return { album: null, tracks: [] };
}

export async function getMonochromeArtistDetail(
  provider: string,
  artistId: string,
  fallbackName?: string,
  page = 1,
): Promise<{
  artist: MonochromeArtist | null;
  tracks: MonochromeTrack[];
  albums: MonochromeAlbum[];
}> {
  const safePage = Number.isFinite(page) && page >= 1 ? Math.floor(page) : 1;
  const trimmed = artistId.trim();
  const rawFallbackName = (fallbackName || '').trim().slice(0, 120);
  const cleanFallbackName = rawFallbackName ? extractPrimaryArtistName(rawFallbackName) : '';
  if (!trimmed && !cleanFallbackName) {
    return { artist: null, tracks: [], albums: [] };
  }

  // Name-based lookup when artist ID is omitted or 'lookup' (e.g., tapping album/Hi-Fi/multi-credit artist name)
  if (
    trimmed === 'lookup' ||
    trimmed === '' ||
    trimmed.startsWith('name-') ||
    (provider !== 'audius' && provider !== 'deezer' && provider !== 'saavn')
  ) {
    const queryName =
      cleanFallbackName ||
      extractPrimaryArtistName(trimmed.replace(/^name-/, '').replace(/-/g, ' '));
    if (!queryName) return { artist: null, tracks: [], albums: [] };

    const encoded = encodeURIComponent(queryName);
    const [deezerArtistsRes, saavnArtistsRes, audiusUsersRes] = await Promise.all([
      fetchJsonSafe<{ data?: RawDeezerArtistItem[] }>(
        `${DEEZER_API}/search/artist?q=${encoded}&limit=8`,
      ),
      fetchSaavnWithFallback<{ results?: RawSaavnArtist[] }>(
        `/search/artists?query=${encoded}&limit=8`,
      ),
      fetchJsonSafe<{ data?: RawAudiusUser[] }>(
        `${AUDIUS_API}/v1/users/search?query=${encoded}&app_name=${AUDIUS_APP_NAME}&limit=8`,
      ),
    ]);

    const ranked = mergeAndRankArtists(
      [
        ...(deezerArtistsRes?.data ?? [])
          .map(mapDeezerArtist)
          .filter((a): a is MonochromeArtist => Boolean(a)),
        ...(saavnArtistsRes?.results ?? [])
          .map(mapSaavnArtist)
          .filter((a): a is MonochromeArtist => Boolean(a)),
        ...(audiusUsersRes?.data ?? [])
          .map(mapAudiusArtist)
          .filter((a): a is MonochromeArtist => Boolean(a)),
      ],
      queryName,
    );

    const bestMatch = ranked[0] ?? null;
    if (bestMatch) {
      return getMonochromeArtistDetail(
        bestMatch.provider,
        bestMatch.id,
        bestMatch.name,
        safePage,
      );
    }

    const fallbackSearch = await searchMonochromeCatalog(queryName, undefined, safePage);
    const goal = normalizeArtistNameKey(queryName);
    const matchingTracks = fallbackSearch.tracks.filter(
      (t) =>
        normalizeArtistNameKey(t.artistName).includes(goal) ||
        t.artists.some((a) => normalizeArtistNameKey(a.name).includes(goal)),
    );
    return {
      artist: {
        id: `name-${queryName.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 48) || 'artist'}`,
        provider: 'saavn',
        name: queryName,
        avatarUrl: matchingTracks[0]?.coverUrl || fallbackSearch.tracks[0]?.coverUrl || '',
      },
      tracks: matchingTracks.length > 0 ? matchingTracks : fallbackSearch.tracks.slice(0, 20),
      albums: fallbackSearch.albums.slice(0, 12),
    };
  }

  if (provider === 'audius') {
    if (!AUDIUS_ID_RE.test(trimmed)) {
      if (cleanFallbackName) {
        return getMonochromeArtistDetail('saavn', 'lookup', cleanFallbackName, safePage);
      }
      return { artist: null, tracks: [], albums: [] };
    }
    const trackOffset = (safePage - 1) * 25;
    const albumOffset = (safePage - 1) * 12;
    const [userRes, tracksRes, playlistsRes] = await Promise.all([
      safePage === 1
        ? fetchJsonSafe<{ data?: RawAudiusUser }>(
            `${AUDIUS_API}/v1/users/${encodeURIComponent(trimmed)}?app_name=${AUDIUS_APP_NAME}`,
          )
        : Promise.resolve(null),
      fetchJsonSafe<{ data?: RawAudiusTrack[] }>(
        `${AUDIUS_API}/v1/users/${encodeURIComponent(trimmed)}/tracks?app_name=${AUDIUS_APP_NAME}&limit=25&offset=${trackOffset}`,
      ),
      fetchJsonSafe<{ data?: RawAudiusPlaylist[] }>(
        `${AUDIUS_API}/v1/users/${encodeURIComponent(trimmed)}/playlists?app_name=${AUDIUS_APP_NAME}&limit=12&offset=${albumOffset}`,
      ),
    ]);
    let artist = userRes?.data ? mapAudiusArtist(userRes.data) : null;
    const tracks = (tracksRes?.data ?? [])
      .map((t) => mapAudiusTrack(t))
      .filter((t): t is MonochromeTrack => Boolean(t));
    const albums = (playlistsRes?.data ?? [])
      .map(mapAudiusPlaylist)
      .filter((a): a is MonochromeAlbum => Boolean(a));

    if (!artist && safePage === 1 && cleanFallbackName) {
      return getMonochromeArtistDetail('saavn', 'lookup', cleanFallbackName, safePage);
    }
    if (artist && !artist.avatarUrl && tracks[0]?.coverUrl) {
      artist = { ...artist, avatarUrl: tracks[0].coverUrl };
    }
    return { artist, tracks, albums };
  }

  if (provider === 'deezer') {
    const cleanId = trimmed.replace(/[^0-9]/g, '');
    if (!cleanId) {
      if (cleanFallbackName) {
        return getMonochromeArtistDetail('saavn', 'lookup', cleanFallbackName, safePage);
      }
      return { artist: null, tracks: [], albums: [] };
    }
    const trackOffset = (safePage - 1) * 20;
    const albumOffset = (safePage - 1) * 16;
    const [artistRes, topRes, albumsRes] = await Promise.all([
      safePage === 1
        ? fetchJsonSafe<RawDeezerArtistItem>(`${DEEZER_API}/artist/${cleanId}`)
        : Promise.resolve(null),
      fetchJsonSafe<{ data?: RawDeezerTrackMeta[] }>(
        `${DEEZER_API}/artist/${cleanId}/top?index=${trackOffset}&limit=20`,
      ),
      fetchJsonSafe<{ data?: RawDeezerAlbumItem[] }>(
        `${DEEZER_API}/artist/${cleanId}/albums?index=${albumOffset}&limit=16`,
      ),
    ]);

    let artist = artistRes ? mapDeezerArtist(artistRes) : null;
    if (!artist && safePage === 1 && cleanFallbackName) {
      return getMonochromeArtistDetail('saavn', 'lookup', cleanFallbackName, safePage);
    }

    const artistDisplayName = artist?.name || cleanFallbackName;
    const resolvedList = await Promise.all(
      (topRes?.data ?? []).map((m) =>
        resolveFullMonochromeTrack({
          title: m.title || '',
          artist: m.artist?.name || artistDisplayName,
        }),
      ),
    );

    const tracks: MonochromeTrack[] = [];
    const seenTrackKeys = new Set<string>();
    for (const t of resolvedList) {
      if (!t) continue;
      const key = `${t.title.toLowerCase()}::${t.artistName.toLowerCase()}`;
      if (!seenTrackKeys.has(key)) {
        seenTrackKeys.add(key);
        tracks.push(t);
      }
    }

    const albums: MonochromeAlbum[] = (albumsRes?.data ?? [])
      .map((a) => mapDeezerAlbum(a, artistDisplayName))
      .filter((a): a is MonochromeAlbum => Boolean(a));

    // Also pull full studio catalog matches + bio from Saavn on page 1 (or deeper pages if Deezer top ends)
    if (artistDisplayName && (safePage === 1 || tracks.length < 6)) {
      const encodedName = encodeURIComponent(artistDisplayName);
      const [saavnArtistSearch, saavnSongsPage] = await Promise.all([
        safePage === 1
          ? fetchSaavnWithFallback<{ results?: RawSaavnArtist[] }>(
              `/search/artists?query=${encodedName}&limit=4`,
            )
          : Promise.resolve(null),
        fetchSaavnWithFallback<{ results?: RawSaavnSong[] }>(
          `/search/songs?query=${encodedName}&page=${safePage}&limit=20`,
        ),
      ]);

      const saavnBest = (saavnArtistSearch?.results ?? [])
        .map(mapSaavnArtist)
        .find((a) => a && normalizeArtistNameKey(a.name) === normalizeArtistNameKey(artistDisplayName));
      if (artist && saavnBest?.bio && !artist.bio) {
        artist = { ...artist, bio: saavnBest.bio };
      }

      const goal = normalizeArtistNameKey(artistDisplayName);
      for (const raw of saavnSongsPage?.results ?? []) {
        const mapped = mapSaavnTrack(raw);
        if (!mapped) continue;
        const matchesArtist =
          normalizeArtistNameKey(mapped.artistName).includes(goal) ||
          mapped.artists.some((a) => normalizeArtistNameKey(a.name).includes(goal));
        if (!matchesArtist) continue;
        const key = `${mapped.title.toLowerCase()}::${mapped.artistName.toLowerCase()}`;
        if (!seenTrackKeys.has(key)) {
          seenTrackKeys.add(key);
          tracks.push(mapped);
        }
      }
    }

    return { artist, tracks, albums };
  }

  // Saavn artist
  const cleanId = encodeURIComponent(trimmed);
  const [artistPrimary, songsPrimary, albumsPrimary, artistBackup] = await Promise.all([
    safePage === 1
      ? fetchJsonSafe<{ data?: RawSaavnArtist }>(`${SAAVN_PRIMARY_API}/artists?id=${cleanId}`)
      : Promise.resolve(null),
    fetchJsonSafe<{ data?: { results?: RawSaavnSong[] } }>(
      `${SAAVN_PRIMARY_API}/artists/${cleanId}/songs?page=${safePage}`,
    ),
    fetchJsonSafe<{ data?: { results?: RawSaavnAlbum[] } }>(
      `${SAAVN_PRIMARY_API}/artists/${cleanId}/albums?page=${safePage}`,
    ),
    safePage === 1
      ? fetchJsonSafe<{ data?: RawSaavnArtist }>(`${SAAVN_BACKUP_API}/artists?id=${cleanId}`)
      : Promise.resolve(null),
  ]);

  const rawArtist = artistPrimary?.data || artistBackup?.data;
  let artist = rawArtist ? mapSaavnArtist(rawArtist) : null;
  if (!artist && safePage === 1 && cleanFallbackName) {
    artist = {
      id: trimmed,
      provider: 'saavn',
      name: cleanFallbackName,
      avatarUrl: '',
    };
  }

  const rawSongs = [
    ...(songsPrimary?.data?.results ?? []),
    ...(safePage === 1 ? artistPrimary?.data?.topSongs ?? [] : []),
    ...(safePage === 1 ? artistBackup?.data?.topSongs ?? [] : []),
  ];

  const tracks: MonochromeTrack[] = [];
  const seenIds = new Set<string>();
  const seenTrackKeys = new Set<string>();
  for (const s of rawSongs) {
    const mapped = mapSaavnTrack(s);
    if (!mapped) continue;
    const key = `${mapped.title.toLowerCase()}::${mapped.artistName.toLowerCase()}`;
    if (!seenIds.has(mapped.id) && !seenTrackKeys.has(key)) {
      seenIds.add(mapped.id);
      seenTrackKeys.add(key);
      tracks.push(mapped);
    }
  }

  const albums: MonochromeAlbum[] = [];
  const seenAlbumIds = new Set<string>();
  for (const a of [
    ...(albumsPrimary?.data?.results ?? []),
    ...(safePage === 1 ? artistPrimary?.data?.topAlbums ?? [] : []),
    ...(safePage === 1 ? artistBackup?.data?.topAlbums ?? [] : []),
  ]) {
    const mapped = mapSaavnAlbum(a);
    if (mapped && !seenAlbumIds.has(mapped.id)) {
      seenAlbumIds.add(mapped.id);
      albums.push(mapped);
    }
  }

  // Enrich sparse Saavn artist profiles from Deezer + catalog search so profiles are never blank or missing photos/tracks
  const lookupName = artist?.name || cleanFallbackName;
  if (lookupName && (safePage >= 2 || tracks.length < 8 || albums.length === 0 || !artist?.avatarUrl)) {
    const encodedLookup = encodeURIComponent(lookupName);
    const [searched, dzArtistSearch] = await Promise.all([
      tracks.length < 8 || albums.length === 0 || safePage >= 2
        ? searchMonochromeCatalog(lookupName, undefined, safePage)
        : Promise.resolve(null),
      safePage === 1 && (!artist?.avatarUrl || !artist?.followers)
        ? fetchJsonSafe<{ data?: RawDeezerArtistItem[] }>(
            `${DEEZER_API}/search/artist?q=${encodedLookup}&limit=3`,
          )
        : Promise.resolve(null),
    ]);

    if (dzArtistSearch?.data?.[0] && artist) {
      const dzMatch = mapDeezerArtist(dzArtistSearch.data[0]);
      if (dzMatch && normalizeArtistNameKey(dzMatch.name) === normalizeArtistNameKey(artist.name)) {
        artist = {
          ...artist,
          avatarUrl: artist.avatarUrl || dzMatch.avatarUrl,
          followers: artist.followers ?? dzMatch.followers,
        };
      }
    }

    if (searched) {
      const goal = normalizeArtistNameKey(lookupName);
      for (const t of searched.tracks) {
        const matchesArtist =
          normalizeArtistNameKey(t.artistName).includes(goal) ||
          t.artists.some((a) => normalizeArtistNameKey(a.name).includes(goal));
        if (!matchesArtist && tracks.length > 0) continue;
        const key = `${t.title.toLowerCase()}::${t.artistName.toLowerCase()}`;
        if (!seenTrackKeys.has(key)) {
          seenTrackKeys.add(key);
          tracks.push(t);
        }
      }
      if (albums.length === 0 || safePage >= 2) {
        for (const a of searched.albums) {
          if (!seenAlbumIds.has(a.id)) {
            seenAlbumIds.add(a.id);
            albums.push(a);
          }
        }
      }
    }

    if (artist && !artist.avatarUrl && tracks[0]?.coverUrl) {
      artist = { ...artist, avatarUrl: tracks[0].coverUrl };
    }
  }

  return { artist, tracks, albums };
}

export async function getMonochromeLyrics(params: {
  trackName: string;
  artistName: string;
  albumName?: string;
  duration?: number;
}): Promise<MonochromeLyricsResponse> {
  const trackName = params.trackName.trim().slice(0, 120);
  const artistName = params.artistName.trim().slice(0, 120);

  if (!trackName || !artistName) {
    return {
      trackName,
      artistName,
      plainLyrics: null,
      syncedLyrics: null,
      instrumental: false,
    };
  }

  const searchParams = new URLSearchParams({
    track_name: trackName,
    artist_name: artistName,
  });
  if (params.albumName) searchParams.set('album_name', params.albumName.slice(0, 120));
  if (params.duration && params.duration > 0) {
    searchParams.set('duration', String(Math.round(params.duration)));
  }

  interface LrcLibRecord {
    plainLyrics?: string | null;
    syncedLyrics?: string | null;
    instrumental?: boolean;
  }

  const exact = await fetchJsonSafe<LrcLibRecord>(
    `${LRCLIB_API}/api/get?${searchParams.toString()}`,
  );
  if (exact && (exact.syncedLyrics || exact.plainLyrics || exact.instrumental)) {
    return {
      trackName,
      artistName,
      plainLyrics: exact.plainLyrics ?? null,
      syncedLyrics: exact.syncedLyrics ?? null,
      instrumental: Boolean(exact.instrumental),
    };
  }

  const fallbackList = await fetchJsonSafe<LrcLibRecord[]>(
    `${LRCLIB_API}/api/search?q=${encodeURIComponent(`${artistName} ${trackName}`)}`,
  );
  const first = Array.isArray(fallbackList) ? fallbackList[0] : undefined;
  return {
    trackName,
    artistName,
    plainLyrics: first?.plainLyrics ?? null,
    syncedLyrics: first?.syncedLyrics ?? null,
    instrumental: Boolean(first?.instrumental),
  };
}

export async function streamMonochromeAudio(req: Request, res: Response): Promise<void> {
  const provider = typeof req.query.provider === 'string' ? req.query.provider : '';
  const isDownload = req.query.download === '1' || req.query.download === 'true';
  const requestedFilename =
    typeof req.query.filename === 'string' ? req.query.filename.trim() : 'monochrome-track';

  let currentUrl: string;
  let enforceHostAllowlist = true;

  if (provider === 'audius') {
    const trackId = typeof req.query.id === 'string' ? req.query.id.trim() : '';
    if (!trackId || !AUDIUS_ID_RE.test(trackId)) {
      res.status(400).json({ error: 'Invalid Audius track ID.' });
      return;
    }
    currentUrl = `${AUDIUS_API}/v1/tracks/${encodeURIComponent(trackId)}/stream?app_name=${AUDIUS_APP_NAME}`;
    enforceHostAllowlist = false;
  } else if (provider === 'url') {
    const src = typeof req.query.src === 'string' ? req.query.src.trim() : '';
    if (!src) {
      res.status(400).json({ error: 'Missing stream URL.' });
      return;
    }
    try {
      const parsed = await assertSafePublicUrl(src);
      if (isPreviewSnippetHost(parsed.hostname)) {
        // Attempt server-side upgrade if title metadata was supplied; otherwise block 30s snippet hosts
        const fallbackTitle =
          typeof req.query.title === 'string' ? req.query.title.trim() : '';
        const fallbackArtist =
          typeof req.query.artist === 'string' ? req.query.artist.trim() : '';
        if (fallbackTitle) {
          const upgraded = await resolveFullMonochromeTrack({
            title: fallbackTitle,
            artist: fallbackArtist,
          });
          if (upgraded) {
            res.redirect(307, isDownload && upgraded.downloadUrl ? upgraded.downloadUrl : upgraded.streamUrl);
            return;
          }
        }
        res.status(410).json({
          error: '30-second preview clips are disabled. Re-search the song to load the full version.',
        });
        return;
      }
      if (!isAllowedAudioHost(parsed.hostname)) {
        res.status(403).json({ error: 'Upstream audio host is not in allowlist.' });
        return;
      }
      currentUrl = parsed.toString();
    } catch {
      res.status(400).json({ error: 'Invalid upstream audio URL.' });
      return;
    }
  } else {
    res.status(400).json({ error: 'Unsupported audio stream provider.' });
    return;
  }

  const rangeHeader =
    !isDownload && typeof req.headers.range === 'string' ? req.headers.range : undefined;

  for (let hop = 0; hop <= MAX_AUDIO_REDIRECTS; hop++) {
    let safeUrl: URL;
    try {
      safeUrl = await assertSafePublicUrl(currentUrl);
      if (enforceHostAllowlist && !isAllowedAudioHost(safeUrl.hostname)) {
        res.status(403).json({ error: 'Redirect target audio host is not allowlisted.' });
        return;
      }
    } catch {
      res.status(403).json({ error: 'Blocked unsafe upstream redirect target.' });
      return;
    }

    const headers: Record<string, string> = {
      'User-Agent': 'MonochromePlayer/1.0',
    };
    if (rangeHeader) {
      headers.Range = rangeHeader;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), STREAM_TIMEOUT_MS);
    try {
      const upstream = await fetch(safeUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        headers,
        signal: controller.signal,
      });

      if (upstream.status >= 300 && upstream.status < 400) {
        const loc = upstream.headers.get('location');
        clearTimeout(timer);
        if (!loc) {
          res.status(502).json({ error: 'Audio stream redirect missing Location.' });
          return;
        }
        currentUrl = new URL(loc, safeUrl).toString();
        continue;
      }

      clearTimeout(timer);
      if (!upstream.ok && upstream.status !== 206) {
        res.status(upstream.status).json({ error: 'Upstream audio stream unavailable.' });
        return;
      }

      const contentType = upstream.headers.get('content-type') || 'audio/mpeg';
      if (
        !enforceHostAllowlist &&
        !/^(audio\/|application\/octet-stream|video\/mp4)/i.test(contentType)
      ) {
        res.status(502).json({ error: 'Upstream response was not an audio stream.' });
        return;
      }

      res.status(upstream.status);
      res.setHeader('content-type', contentType);
      for (const h of ['content-length', 'content-range', 'accept-ranges']) {
        const val = upstream.headers.get(h);
        if (val) res.setHeader(h, val);
      }
      if (!upstream.headers.get('accept-ranges')) {
        res.setHeader('accept-ranges', 'bytes');
      }
      if (isDownload) {
        const ext = extensionFromContentType(contentType);
        res.setHeader('Content-Disposition', buildContentDisposition(requestedFilename, ext));
        res.setHeader('Cache-Control', 'no-store');
      } else {
        res.setHeader('Cache-Control', 'public, max-age=300');
      }

      if (!upstream.body) {
        res.end();
        return;
      }

      const reader = upstream.body.getReader();
      req.on('close', () => {
        void reader.cancel().catch(() => {});
      });

      while (true) {
        const { done, value } = await reader.read();
        if (done || !value) break;
        if (!res.write(value)) {
          await new Promise<void>((resolve) => res.once('drain', resolve));
        }
      }
      res.end();
      return;
    } catch {
      clearTimeout(timer);
      if (!res.headersSent) {
        res.status(502).json({ error: 'Failed to stream audio track.' });
      } else {
        res.end();
      }
      return;
    }
  }

  if (!res.headersSent) {
    res.status(502).json({ error: 'Too many redirects while resolving audio stream.' });
  }
}

const MAX_COVER_BYTES = 10 * 1024 * 1024;

export async function proxyMonochromeCover(req: Request, res: Response): Promise<void> {
  const src = typeof req.query.src === 'string' ? req.query.src.trim() : '';
  if (!src || !/^https?:\/\//i.test(src)) {
    res.status(400).json({ error: 'Missing or invalid cover URL.' });
    return;
  }

  let currentUrl = src;
  for (let hop = 0; hop <= 4; hop++) {
    let safeUrl: URL;
    try {
      safeUrl = await assertSafePublicUrl(currentUrl);
    } catch {
      res.status(403).json({ error: 'Blocked unsafe cover URL.' });
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
    try {
      const upstream = await fetch(safeUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent': 'MonochromePlayer/1.0',
          Accept: 'image/*',
        },
        signal: controller.signal,
      });

      if (upstream.status >= 300 && upstream.status < 400) {
        const loc = upstream.headers.get('location');
        clearTimeout(timer);
        if (!loc) {
          res.status(502).json({ error: 'Cover redirect missing Location.' });
          return;
        }
        currentUrl = new URL(loc, safeUrl).toString();
        continue;
      }

      clearTimeout(timer);
      if (!upstream.ok) {
        res.status(upstream.status).json({ error: 'Cover image unavailable.' });
        return;
      }

      const contentType = upstream.headers.get('content-type') || '';
      if (!/^image\//i.test(contentType)) {
        res.status(415).json({ error: 'Upstream URL did not return an image.' });
        return;
      }

      const contentLength = Number(upstream.headers.get('content-length') || '0');
      if (Number.isFinite(contentLength) && contentLength > MAX_COVER_BYTES) {
        res.status(413).json({ error: 'Cover image is too large.' });
        return;
      }

      const buf = Buffer.from(await upstream.arrayBuffer());
      if (buf.byteLength > MAX_COVER_BYTES) {
        res.status(413).json({ error: 'Cover image is too large.' });
        return;
      }

      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Length', String(buf.byteLength));
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.send(buf);
      return;
    } catch {
      clearTimeout(timer);
      if (!res.headersSent) {
        res.status(502).json({ error: 'Failed to load cover image.' });
      }
      return;
    }
  }

  if (!res.headersSent) {
    res.status(502).json({ error: 'Too many redirects while loading cover image.' });
  }
}
