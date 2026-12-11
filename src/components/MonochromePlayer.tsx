import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';
import {
  ChevronLeft,
  Compass,
  Disc3,
  Download,
  ExternalLink,
  FolderDown,
  Heart,
  Home,
  Library,
  ListMusic,
  Loader2,
  Mic2,
  Music,
  Pause,
  Play,
  Plus,
  Repeat,
  Search,
  Settings,
  Shuffle,
  SkipBack,
  SkipForward,
  Trash2,
  User,
  Volume2,
  VolumeX,
  Waves,
  X,
} from 'lucide-react';
import type {
  MonochromeAlbum,
  MonochromeArtist,
  MonochromeLyricsResponse,
  MonochromeSearchResponse,
  MonochromeTrack,
} from '../types';

interface MonochromePlaylist {
  id: string;
  name: string;
  tracks: MonochromeTrack[];
}

interface ParsedLyricLine {
  timeSec: number;
  text: string;
}

const LIKED_TRACKS_KEY = 'monochrome_liked_tracks_v1';
const FAVORITE_ARTISTS_KEY = 'monochrome_favorite_artists_v1';
const USER_PLAYLISTS_KEY = 'monochrome_user_playlists_v1';
const CUSTOM_API_KEY = 'monochrome_custom_api_v1';

function formatSeconds(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const whole = Math.floor(sec);
  const mins = Math.floor(whole / 60);
  const rem = whole % 60;
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

function parseLrcLines(synced: string): ParsedLyricLine[] {
  const lines: ParsedLyricLine[] = [];
  for (const row of synced.split(/\r?\n/)) {
    const match = row.match(/^\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]\s*(.*)$/);
    if (!match) continue;
    const mins = Number(match[1]);
    const secs = Number(match[2]);
    const fracRaw = match[3] || '0';
    const frac = Number(fracRaw.padEnd(3, '0')) / 1000;
    const text = match[4]?.trim() ?? '';
    if (text) {
      lines.push({ timeSec: mins * 60 + secs + frac, text });
    }
  }
  return lines.sort((a, b) => a.timeSec - b.timeSec);
}

function readStoredLiked(): MonochromeTrack[] {
  try {
    const raw = window.localStorage.getItem(LIKED_TRACKS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as MonochromeTrack[]) : [];
  } catch {
    return [];
  }
}

function readStoredPlaylists(): MonochromePlaylist[] {
  try {
    const raw = window.localStorage.getItem(USER_PLAYLISTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as MonochromePlaylist[]) : [];
  } catch {
    return [];
  }
}

function readStoredFavoriteArtists(): MonochromeArtist[] {
  try {
    const raw = window.localStorage.getItem(FAVORITE_ARTISTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as MonochromeArtist[]) : [];
  } catch {
    return [];
  }
}

interface MonochromePlayerProps {
  onUnlockAdminPanel?: () => void;
  isPopout?: boolean;
}

type MonochromeSearchScope = 'all' | 'songs' | 'artists' | 'albums';

function normalizeArtistCreditKey(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function mergeTracksUnique(existing: MonochromeTrack[], incoming: MonochromeTrack[]): MonochromeTrack[] {
  const seen = new Set(
    existing.map((t) => `${t.title.trim().toLowerCase()}::${t.artistName.trim().toLowerCase()}`),
  );
  const seenIds = new Set(existing.map((t) => t.id));
  const merged = [...existing];
  for (const t of incoming) {
    const key = `${t.title.trim().toLowerCase()}::${t.artistName.trim().toLowerCase()}`;
    if (seenIds.has(t.id) || seen.has(key)) continue;
    seenIds.add(t.id);
    seen.add(key);
    merged.push(t);
  }
  return merged;
}

function mergeAlbumsUnique(existing: MonochromeAlbum[], incoming: MonochromeAlbum[]): MonochromeAlbum[] {
  const seen = new Set(
    existing.map((a) => `${a.title.trim().toLowerCase()}::${a.artistName.trim().toLowerCase()}`),
  );
  const seenIds = new Set(existing.map((a) => `${a.provider}::${a.id}`));
  const merged = [...existing];
  for (const a of incoming) {
    const idKey = `${a.provider}::${a.id}`;
    const key = `${a.title.trim().toLowerCase()}::${a.artistName.trim().toLowerCase()}`;
    if (seenIds.has(idKey) || seen.has(key)) continue;
    seenIds.add(idKey);
    seen.add(key);
    merged.push(a);
  }
  return merged;
}

function mergeArtistsUnique(
  existing: MonochromeArtist[],
  incoming: MonochromeArtist[],
): MonochromeArtist[] {
  const indexByName = new Map<string, number>();
  const merged = existing.map((a, idx) => {
    const k = normalizeArtistCreditKey(a.name);
    if (k) indexByName.set(k, idx);
    return a;
  });
  for (const a of incoming) {
    const k = normalizeArtistCreditKey(a.name);
    if (!k || k === 'unknown artist' || k === 'various artists') continue;
    const existingIdx = indexByName.get(k);
    if (existingIdx !== undefined) {
      const prev = merged[existingIdx]!;
      merged[existingIdx] = {
        ...prev,
        avatarUrl: prev.avatarUrl || a.avatarUrl,
        followers: prev.followers ?? a.followers,
        bio: prev.bio || a.bio,
      };
      continue;
    }
    indexByName.set(k, merged.length);
    merged.push(a);
  }
  return merged;
}

function MonochromeCoverImg({
  src,
  alt,
  className = 'h-full w-full object-cover',
  kind = 'track',
  iconClassName = 'h-5 w-5',
  loading = 'lazy',
}: {
  src?: string | null;
  alt: string;
  className?: string;
  kind?: 'track' | 'album' | 'artist';
  iconClassName?: string;
  loading?: 'lazy' | 'eager';
}) {
  const cleanSrc = (src || '').trim();
  const [failedState, setFailedState] = useState<{
    url: string;
    stage: 'proxy' | 'failed';
  } | null>(null);

  const stage: 'direct' | 'proxy' | 'failed' = !cleanSrc
    ? 'failed'
    : failedState?.url === cleanSrc
      ? failedState.stage
      : 'direct';

  if (stage === 'failed') {
    return (
      <div className="flex h-full w-full items-center justify-center text-zinc-600">
        {kind === 'artist' ? (
          <User className={iconClassName} aria-hidden="true" />
        ) : kind === 'album' ? (
          <Disc3 className={iconClassName} aria-hidden="true" />
        ) : (
          <Music className={iconClassName} aria-hidden="true" />
        )}
      </div>
    );
  }

  const resolvedSrc =
    stage === 'proxy'
      ? `/api/monochrome/cover?src=${encodeURIComponent(cleanSrc)}`
      : cleanSrc;

  return (
    <img
      src={resolvedSrc}
      alt={alt}
      loading={loading}
      onError={() => {
        if (stage === 'direct' && /^https?:\/\//i.test(cleanSrc)) {
          setFailedState({ url: cleanSrc, stage: 'proxy' });
        } else {
          setFailedState({ url: cleanSrc, stage: 'failed' });
        }
      }}
      className={className}
    />
  );
}

export function MonochromePlayer({
  onUnlockAdminPanel,
  isPopout = false,
}: MonochromePlayerProps = {}) {
  const [navView, setNavView] = useState<'explore' | 'search' | 'library' | 'settings'>('explore');
  const [searchInput, setSearchInput] = useState('');
  const [searchScope, setSearchScope] = useState<MonochromeSearchScope>('all');
  const [searchDropdownOpen, setSearchDropdownOpen] = useState(false);
  const [suggestions, setSuggestions] = useState<MonochromeSearchResponse | null>(null);
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);
  const [customApiUrl, setCustomApiUrl] = useState(() => {
    try {
      return window.localStorage.getItem(CUSTOM_API_KEY) || '';
    } catch {
      return '';
    }
  });
  const [customApiDraft, setCustomApiDraft] = useState(customApiUrl);

  const [featuredData, setFeaturedData] = useState<MonochromeSearchResponse | null>(null);
  const [featuredPage, setFeaturedPage] = useState(1);
  const [searchData, setSearchData] = useState<MonochromeSearchResponse | null>(null);
  const [searchPage, setSearchPage] = useState(1);
  const [loadingFeed, setLoadingFeed] = useState(true);
  const [searching, setSearching] = useState(false);
  const [loadingMoreFeed, setLoadingMoreFeed] = useState<'songs' | 'artists' | 'albums' | null>(null);
  const [feedError, setFeedError] = useState<string | null>(null);

  // Drill-down views for Albums & Artist Profiles
  const [drillTitle, setDrillTitle] = useState<string | null>(null);
  const [drillSubtitle, setDrillSubtitle] = useState<string | null>(null);
  const [drillCover, setDrillCover] = useState<string | null>(null);
  const [drillArtist, setDrillArtist] = useState<MonochromeArtist | null>(null);
  const [drillAlbumArtistName, setDrillAlbumArtistName] = useState<string | null>(null);
  const [drillAlbums, setDrillAlbums] = useState<MonochromeAlbum[]>([]);
  const [drillTracks, setDrillTracks] = useState<MonochromeTrack[] | null>(null);
  const [drillPage, setDrillPage] = useState(1);
  const [loadingDrill, setLoadingDrill] = useState(false);
  const [loadingMoreDrill, setLoadingMoreDrill] = useState<'songs' | 'albums' | null>(null);
  const [drillError, setDrillError] = useState<string | null>(null);

  // Queue & Playback state
  const [queue, setQueue] = useState<MonochromeTrack[]>([]);
  const [queueIndex, setQueueIndex] = useState<number>(-1);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(0.85);
  const [isMuted, setIsMuted] = useState(false);
  const [shuffleOn, setShuffleOn] = useState(false);
  const [repeatMode, setRepeatMode] = useState<'off' | 'all' | 'one'>('off');
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [downloadingTrackId, setDownloadingTrackId] = useState<string | null>(null);
  const [albumZipProgress, setAlbumZipProgress] = useState<{
    completed: number;
    total: number;
    label: string;
  } | null>(null);

  // Side drawers: Queue / Lyrics / Playlists
  const [sidePanel, setSidePanel] = useState<'none' | 'queue' | 'lyrics'>('none');
  const [showVisualizer, setShowVisualizer] = useState(true);
  const [lyricsData, setLyricsData] = useState<MonochromeLyricsResponse | null>(null);
  const [loadingLyrics, setLoadingLyrics] = useState(false);

  // Saved library state
  const [likedTracks, setLikedTracks] = useState<MonochromeTrack[]>(() => readStoredLiked());
  const [favoriteArtists, setFavoriteArtists] = useState<MonochromeArtist[]>(() =>
    readStoredFavoriteArtists(),
  );
  const [playlists, setPlaylists] = useState<MonochromePlaylist[]>(() => readStoredPlaylists());
  const [libraryTab, setLibraryTab] = useState<'liked' | 'artists' | string>('liked');
  const [newPlaylistName, setNewPlaylistName] = useState('');

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const sourceNodeRef = useRef<MediaElementAudioSourceNode | null>(null);
  const albumZipAbortRef = useRef<AbortController | null>(null);
  const searchBoxRef = useRef<HTMLFormElement | null>(null);

  const currentTrack = queueIndex >= 0 && queueIndex < queue.length ? queue[queueIndex]! : null;

  useEffect(() => {
    try {
      window.localStorage.setItem(LIKED_TRACKS_KEY, JSON.stringify(likedTracks));
    } catch {
      // ignore storage errors
    }
  }, [likedTracks]);

  useEffect(() => {
    try {
      window.localStorage.setItem(FAVORITE_ARTISTS_KEY, JSON.stringify(favoriteArtists));
    } catch {
      // ignore storage errors
    }
  }, [favoriteArtists]);

  useEffect(() => {
    try {
      window.localStorage.setItem(USER_PLAYLISTS_KEY, JSON.stringify(playlists));
    } catch {
      // ignore storage errors
    }
  }, [playlists]);

  useEffect(() => {
    try {
      window.localStorage.setItem(CUSTOM_API_KEY, customApiUrl);
    } catch {
      // ignore
    }
  }, [customApiUrl]);

  // Load Monochrome Featured Feed on mount
  const loadFeaturedFeed = useCallback(async () => {
    setLoadingFeed(true);
    setFeedError(null);
    setFeaturedPage(1);
    try {
      const res = await fetch('/api/monochrome/featured?page=1');
      const data = (await res.json()) as MonochromeSearchResponse & { error?: string };
      if (!res.ok) throw new Error(data.error || `Failed to load Monochrome feed.`);
      setFeaturedData(data);
    } catch (err) {
      setFeedError(err instanceof Error ? err.message : 'Unable to reach Monochrome music feed.');
    } finally {
      setLoadingFeed(false);
    }
  }, []);

  useEffect(() => {
    void loadFeaturedFeed();
  }, [loadFeaturedFeed]);

  // Close live search recommendation dropdown on outside click
  useEffect(() => {
    const onDocPointerDown = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setSearchDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocPointerDown);
    return () => document.removeEventListener('mousedown', onDocPointerDown);
  }, []);

  // Debounced live recommendations while user types in Monochrome search bar
  useEffect(() => {
    const q = searchInput.trim();
    if (!q || q.toLowerCase() === 'pin4009') {
      setSuggestions(null);
      setLoadingSuggestions(false);
      return;
    }

    const controller = new AbortController();
    setLoadingSuggestions(true);
    const timer = window.setTimeout(async () => {
      try {
        const qs = new URLSearchParams({ q });
        if (customApiUrl.trim()) qs.set('instance', customApiUrl.trim());
        const res = await fetch(`/api/monochrome/search?${qs.toString()}`, {
          signal: controller.signal,
        });
        if (!res.ok) return;
        const data = (await res.json()) as MonochromeSearchResponse;
        if (!controller.signal.aborted) {
          setSuggestions(data);
        }
      } catch {
        // ignore abort / transient lookup errors
      } finally {
        if (!controller.signal.aborted) {
          setLoadingSuggestions(false);
        }
      }
    }, 260);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [searchInput, customApiUrl]);

  const isLegacyClipTrack = useCallback((track: MonochromeTrack): boolean => {
    if (track.previewOnly) return true;
    if (track.id.startsWith('dz-') || track.id.startsWith('it-')) return true;
    if (/dzcdn\.net|apple\.com|mzstatic\.com/i.test(track.streamUrl)) return true;
    return track.duration > 0 && track.duration <= 35;
  }, []);

  const resolveFullVariant = useCallback(
    async (track: MonochromeTrack): Promise<MonochromeTrack> => {
      if (!isLegacyClipTrack(track)) return track;
      try {
        const qs = new URLSearchParams({
          title: track.title,
          artist: track.artistName,
          album: track.albumTitle,
        });
        const res = await fetch(`/api/monochrome/resolve-full?${qs.toString()}`);
        if (!res.ok) return track;
        const data = (await res.json()) as { track?: MonochromeTrack | null };
        if (data.track && !isLegacyClipTrack(data.track)) {
          return data.track;
        }
      } catch {
        // ignore network error
      }
      return track;
    },
    [isLegacyClipTrack],
  );

  // Automatically upgrade any legacy 30s clips stored in Liked Songs or Playlists on mount
  useEffect(() => {
    let cancelled = false;
    const upgradeSaved = async () => {
      const legacyMap = new Map<string, MonochromeTrack>();
      for (const t of likedTracks) {
        if (isLegacyClipTrack(t)) legacyMap.set(t.id, t);
      }
      for (const pl of playlists) {
        for (const t of pl.tracks) {
          if (isLegacyClipTrack(t)) legacyMap.set(t.id, t);
        }
      }
      if (legacyMap.size === 0) return;

      const replacements = new Map<string, MonochromeTrack>();
      for (const [id, legacy] of legacyMap.entries()) {
        if (cancelled) return;
        const full = await resolveFullVariant(legacy);
        if (full.id !== legacy.id && !isLegacyClipTrack(full)) {
          replacements.set(id, full);
        }
      }
      if (cancelled || replacements.size === 0) return;

      setLikedTracks((prev) => prev.map((t) => replacements.get(t.id) ?? t));
      setPlaylists((prev) =>
        prev.map((pl) => ({
          ...pl,
          tracks: pl.tracks.map((t) => replacements.get(t.id) ?? t),
        })),
      );
    };

    void upgradeSaved();
    return () => {
      cancelled = true;
    };
    // Run once on mount for existing localStorage libraries
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Setup Web Audio AnalyserNode for Monochrome real-time spectrum visualizer
  function ensureVisualizerConnected() {
    const audio = audioRef.current;
    if (!audio || sourceNodeRef.current) return;
    try {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      const src = ctx.createMediaElementSource(audio);
      src.connect(analyser);
      analyser.connect(ctx.destination);
      audioCtxRef.current = ctx;
      analyserRef.current = analyser;
      sourceNodeRef.current = src;
    } catch {
      // Fallback safely if AudioContext blocked
    }
  }

  useEffect(() => {
    if (!showVisualizer) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx2d = canvas.getContext('2d');
    if (!ctx2d) return;

    let rafId = 0;
    const bins = new Uint8Array(32);

    const draw = () => {
      const { width, height } = canvas;
      ctx2d.clearRect(0, 0, width, height);

      const analyser = analyserRef.current;
      if (analyser && isPlaying) {
        analyser.getByteFrequencyData(bins);
      } else {
        bins.fill(0);
      }

      const barCount = 24;
      const gap = 2;
      const barWidth = Math.max(2, (width - gap * (barCount - 1)) / barCount);

      for (let i = 0; i < barCount; i++) {
        const val = isPlaying ? Math.max(8, (bins[i] ?? 0)) / 255 : 0.08;
        const barHeight = Math.max(2, val * height);
        const x = i * (barWidth + gap);
        const y = height - barHeight;
        ctx2d.fillStyle = isPlaying ? '#ffffff' : '#3f3f46';
        ctx2d.fillRect(x, y, barWidth, barHeight);
      }
      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [showVisualizer, isPlaying]);

  // Sync volume & mute
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = isMuted ? 0 : volume;
  }, [volume, isMuted]);

  // Play track cleanly when active queue track changes
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !currentTrack) return;

    setPlaybackError(null);
    setCurrentTime(0);
    setDuration(currentTrack.duration || 0);
    audio.src = currentTrack.streamUrl;
    audio.load();
    ensureVisualizerConnected();
    if (audioCtxRef.current?.state === 'suspended') {
      void audioCtxRef.current.resume().catch(() => {});
    }
    void audio
      .play()
      .then(() => {
        setIsPlaying(true);
      })
      .catch(() => {
        setIsPlaying(false);
      });
  }, [currentTrack?.id, currentTrack?.streamUrl]);

  // Fetch synced lyrics whenever currentTrack changes
  useEffect(() => {
    if (!currentTrack) {
      setLyricsData(null);
      return;
    }
    let cancelled = false;
    setLoadingLyrics(true);
    setLyricsData(null);

    const qs = new URLSearchParams({
      track: currentTrack.title,
      artist: currentTrack.artistName,
      album: currentTrack.albumTitle,
      duration: String(currentTrack.duration || 0),
    });

    fetch(`/api/monochrome/lyrics?${qs.toString()}`)
      .then((r) => r.json())
      .then((data: MonochromeLyricsResponse) => {
        if (!cancelled) setLyricsData(data);
      })
      .catch(() => {
        if (!cancelled) setLyricsData(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingLyrics(false);
      });

    return () => {
      cancelled = true;
    };
  }, [currentTrack?.id, currentTrack?.title, currentTrack?.artistName]);

  async function playTrackFromList(track: MonochromeTrack, list: MonochromeTrack[]) {
    const resolvedTrack = isLegacyClipTrack(track) ? await resolveFullVariant(track) : track;
    const nextList = list.map((item) => (item.id === track.id ? resolvedTrack : item));
    const idx = nextList.findIndex((t) => t.id === resolvedTrack.id);
    setQueue(nextList);
    setQueueIndex(idx >= 0 ? idx : 0);
  }

  function handleNextTrack() {
    if (queue.length === 0) return;
    if (repeatMode === 'one' && audioRef.current) {
      audioRef.current.currentTime = 0;
      void audioRef.current.play().catch(() => {});
      return;
    }
    if (shuffleOn && queue.length > 1) {
      let nextIdx = queueIndex;
      while (nextIdx === queueIndex) {
        nextIdx = Math.floor(Math.random() * queue.length);
      }
      setQueueIndex(nextIdx);
      return;
    }
    if (queueIndex + 1 < queue.length) {
      setQueueIndex(queueIndex + 1);
    } else if (repeatMode === 'all') {
      setQueueIndex(0);
    } else {
      setIsPlaying(false);
    }
  }

  function handlePrevTrack() {
    if (queue.length === 0) return;
    if (audioRef.current && audioRef.current.currentTime > 3) {
      audioRef.current.currentTime = 0;
      return;
    }
    if (queueIndex > 0) {
      setQueueIndex(queueIndex - 1);
    } else if (repeatMode === 'all') {
      setQueueIndex(queue.length - 1);
    }
  }

  function togglePlayPause() {
    const audio = audioRef.current;
    if (!audio || !currentTrack) return;
    ensureVisualizerConnected();
    if (audioCtxRef.current?.state === 'suspended') {
      void audioCtxRef.current.resume().catch(() => {});
    }
    if (audio.paused) {
      void audio
        .play()
        .then(() => setIsPlaying(true))
        .catch(() => setPlaybackError('Browser blocked playback or stream unavailable.'));
    } else {
      audio.pause();
      setIsPlaying(false);
    }
  }

  async function executeTypedSearch(scope: MonochromeSearchScope, explicitQuery?: string) {
    const q = (explicitQuery ?? searchInput).trim();
    setSearchDropdownOpen(false);
    if (!q) {
      setNavView('explore');
      return;
    }
    if (q.toLowerCase() === 'pin4009') {
      setSearchInput('');
      onUnlockAdminPanel?.();
      return;
    }
    setSearchScope(scope);
    setNavView('search');
    setDrillTracks(null);
    setDrillArtist(null);
    setDrillAlbums([]);
    setDrillError(null);
    setSearchPage(1);
    setSearching(true);
    setFeedError(null);
    try {
      if (suggestions && suggestions.query.toLowerCase() === q.toLowerCase()) {
        setSearchData(suggestions);
      }
      const qs = new URLSearchParams({ q, page: '1' });
      if (customApiUrl.trim()) qs.set('instance', customApiUrl.trim());
      const res = await fetch(`/api/monochrome/search?${qs.toString()}`);
      const data = (await res.json()) as MonochromeSearchResponse & { error?: string };
      if (!res.ok) throw new Error(data.error || 'Monochrome search failed.');
      setSearchData(data);
    } catch (err) {
      setFeedError(err instanceof Error ? err.message : 'Unable to search Monochrome catalog.');
    } finally {
      setSearching(false);
    }
  }

  async function handleLoadMoreCatalog(target: 'songs' | 'artists' | 'albums') {
    if (loadingMoreFeed) return;
    setLoadingMoreFeed(target);
    setFeedError(null);
    try {
      if (navView === 'search' && searchData?.query) {
        const nextPage = searchPage + 1;
        const qs = new URLSearchParams({
          q: searchData.query,
          page: String(nextPage),
        });
        if (customApiUrl.trim()) qs.set('instance', customApiUrl.trim());
        const res = await fetch(`/api/monochrome/search?${qs.toString()}`);
        const data = (await res.json()) as MonochromeSearchResponse & { error?: string };
        if (!res.ok) throw new Error(data.error || 'Failed to load more results.');
        setSearchData((prev) =>
          prev
            ? {
                ...prev,
                tracks: mergeTracksUnique(prev.tracks, data.tracks ?? []),
                albums: mergeAlbumsUnique(prev.albums, data.albums ?? []),
                artists: mergeArtistsUnique(prev.artists, data.artists ?? []),
              }
            : data,
        );
        setSearchPage(nextPage);
      } else {
        const nextPage = featuredPage + 1;
        const res = await fetch(`/api/monochrome/featured?page=${nextPage}`);
        const data = (await res.json()) as MonochromeSearchResponse & { error?: string };
        if (!res.ok) throw new Error(data.error || 'Failed to load more tracks and artists.');
        setFeaturedData((prev) =>
          prev
            ? {
                ...prev,
                tracks: mergeTracksUnique(prev.tracks, data.tracks ?? []),
                albums: mergeAlbumsUnique(prev.albums, data.albums ?? []),
                artists: mergeArtistsUnique(prev.artists, data.artists ?? []),
              }
            : data,
        );
        setFeaturedPage(nextPage);
      }
    } catch (err) {
      setFeedError(err instanceof Error ? err.message : 'Could not load additional results.');
    } finally {
      setLoadingMoreFeed(null);
    }
  }

  async function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    await executeTypedSearch('all');
  }

  async function openAlbum(album: MonochromeAlbum) {
    if (navView === 'settings') setNavView('explore');
    setLoadingDrill(true);
    setDrillArtist(null);
    setDrillAlbums([]);
    setDrillError(null);
    setDrillPage(1);
    setDrillAlbumArtistName(album.artistName || null);
    setDrillTitle(album.title);
    setDrillSubtitle(
      `${album.artistName} · ${album.provider === 'audius' ? 'Full Playlist' : 'Full Album'}`,
    );
    setDrillCover(album.coverUrl);
    setDrillTracks([]);
    try {
      const qs = new URLSearchParams({ provider: album.provider });
      const res = await fetch(
        `/api/monochrome/album/${encodeURIComponent(album.id)}?${qs.toString()}`,
      );
      const data = (await res.json()) as { tracks?: MonochromeTrack[]; error?: string };
      if (!res.ok) throw new Error(data.error || 'Could not load album tracks.');
      setDrillTracks(data.tracks ?? []);
    } catch (err) {
      setDrillError(err instanceof Error ? err.message : 'Could not load album tracks.');
      setDrillTracks([]);
    } finally {
      setLoadingDrill(false);
    }
  }

  async function openArtist(artist: MonochromeArtist) {
    if (navView === 'settings') setNavView('explore');
    const targetName = artist.name.trim() || 'Artist';
    const targetId = artist.id?.trim() || 'lookup';
    const targetProvider = artist.provider || 'saavn';

    setLoadingDrill(true);
    setDrillArtist(artist);
    setDrillAlbumArtistName(null);
    setDrillAlbums([]);
    setDrillError(null);
    setDrillPage(1);
    setDrillTitle(targetName);
    setDrillSubtitle(`Artist Profile · ${targetProvider}`);
    setDrillCover(artist.avatarUrl || null);
    setDrillTracks([]);
    try {
      const qs = new URLSearchParams({ name: targetName, page: '1' });
      const res = await fetch(
        `/api/monochrome/artist/${encodeURIComponent(targetProvider)}/${encodeURIComponent(targetId)}?${qs.toString()}`,
      );
      const data = (await res.json()) as {
        artist?: MonochromeArtist | null;
        tracks?: MonochromeTrack[];
        albums?: MonochromeAlbum[];
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Could not load artist profile.');
      }
      const resolvedArtist: MonochromeArtist = data.artist
        ? {
            ...artist,
            ...data.artist,
            avatarUrl:
              data.artist.avatarUrl ||
              artist.avatarUrl ||
              data.tracks?.[0]?.coverUrl ||
              data.albums?.[0]?.coverUrl ||
              '',
          }
        : {
            ...artist,
            avatarUrl:
              artist.avatarUrl ||
              data.tracks?.[0]?.coverUrl ||
              data.albums?.[0]?.coverUrl ||
              '',
          };
      setDrillArtist(resolvedArtist);
      setDrillTitle(resolvedArtist.name);
      setDrillSubtitle(`Artist Profile · ${resolvedArtist.provider}`);
      setDrillCover(resolvedArtist.avatarUrl || null);
      setDrillTracks(data.tracks ?? []);
      setDrillAlbums(data.albums ?? []);
    } catch (err) {
      setDrillError(err instanceof Error ? err.message : 'Unable to load full artist profile.');
      setDrillTracks([]);
    } finally {
      setLoadingDrill(false);
    }
  }

  async function handleLoadMoreArtist(target: 'songs' | 'albums') {
    if (!drillArtist || loadingMoreDrill) return;
    setLoadingMoreDrill(target);
    setDrillError(null);
    try {
      const nextPage = drillPage + 1;
      const qs = new URLSearchParams({
        name: drillArtist.name,
        page: String(nextPage),
      });
      const res = await fetch(
        `/api/monochrome/artist/${encodeURIComponent(drillArtist.provider)}/${encodeURIComponent(drillArtist.id || 'lookup')}?${qs.toString()}`,
      );
      const data = (await res.json()) as {
        tracks?: MonochromeTrack[];
        albums?: MonochromeAlbum[];
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Could not load more artist releases.');
      setDrillTracks((prev) => mergeTracksUnique(prev ?? [], data.tracks ?? []));
      setDrillAlbums((prev) => mergeAlbumsUnique(prev, data.albums ?? []));
      setDrillPage(nextPage);
    } catch (err) {
      setDrillError(err instanceof Error ? err.message : 'Failed to load more tracks or albums.');
    } finally {
      setLoadingMoreDrill(null);
    }
  }

  function handleOpenArtistFromTrackOrName(opts: {
    id?: string;
    name: string;
    provider?: MonochromeTrack['provider'];
    avatarUrl?: string;
  }) {
    const cleanName = opts.name.trim();
    if (!cleanName || cleanName.toLowerCase() === 'unknown artist') return;
    void openArtist({
      id: opts.id?.trim() || 'lookup',
      provider: opts.provider || 'saavn',
      name: cleanName,
      avatarUrl: opts.avatarUrl || '',
    });
  }

  function isArtistFavorited(artist: { id?: string; provider?: string; name: string }): boolean {
    const nameLower = artist.name.trim().toLowerCase();
    return favoriteArtists.some((a) => {
      if (artist.id && artist.id !== 'lookup' && a.id === artist.id && a.provider === artist.provider) {
        return true;
      }
      return Boolean(nameLower) && a.name.trim().toLowerCase() === nameLower;
    });
  }

  function toggleFavoriteArtist(artist: MonochromeArtist) {
    setFavoriteArtists((prev) => {
      const nameLower = artist.name.trim().toLowerCase();
      const exists = prev.some(
        (a) =>
          (artist.id && artist.id !== 'lookup' && a.id === artist.id && a.provider === artist.provider) ||
          a.name.trim().toLowerCase() === nameLower,
      );
      if (exists) {
        return prev.filter(
          (a) =>
            !(
              (artist.id &&
                artist.id !== 'lookup' &&
                a.id === artist.id &&
                a.provider === artist.provider) ||
              a.name.trim().toLowerCase() === nameLower
            ),
        );
      }
      return [artist, ...prev];
    });
  }

  function isTrackLiked(id: string): boolean {
    return likedTracks.some((t) => t.id === id);
  }

  function toggleLikeTrack(track: MonochromeTrack) {
    setLikedTracks((prev) =>
      prev.some((t) => t.id === track.id)
        ? prev.filter((t) => t.id !== track.id)
        : [track, ...prev],
    );
  }

  function handleCreatePlaylist(e: React.FormEvent) {
    e.preventDefault();
    const name = newPlaylistName.trim();
    if (!name) return;
    const pl: MonochromePlaylist = {
      id: `pl-${Date.now()}`,
      name,
      tracks: [],
    };
    setPlaylists((prev) => [...prev, pl]);
    setNewPlaylistName('');
    setLibraryTab(pl.id);
    setNavView('library');
    setDrillTracks(null);
  }

  function addTrackToPlaylist(playlistId: string, track: MonochromeTrack) {
    setPlaylists((prev) =>
      prev.map((pl) =>
        pl.id === playlistId && !pl.tracks.some((t) => t.id === track.id)
          ? { ...pl, tracks: [...pl.tracks, track] }
          : pl,
      ),
    );
  }

  async function handleDownloadTrack(rawTrack: MonochromeTrack) {
    setDownloadingTrackId(rawTrack.id);
    const track = isLegacyClipTrack(rawTrack) ? await resolveFullVariant(rawTrack) : rawTrack;
    const safeBase =
      `${track.artistName} - ${track.title}`
        .replace(/[<>:"/\\|?*]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 100) || 'monochrome-track';

    let targetUrl = track.downloadUrl;
    if (!targetUrl) {
      if (track.streamUrl.startsWith('/api/monochrome/stream?')) {
        const sep = track.streamUrl.includes('?') ? '&' : '?';
        targetUrl = `${track.streamUrl}${sep}download=1&filename=${encodeURIComponent(safeBase)}`;
      } else {
        targetUrl = track.streamUrl;
      }
    }

    const link = document.createElement('a');
    link.href = targetUrl;
    link.download = `${safeBase}.m4a`;
    link.rel = 'noopener noreferrer';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => {
      setDownloadingTrackId((prev) => (prev === rawTrack.id ? null : prev));
    }, 1400);
  }

  function sanitizeZipSegment(raw: string, fallback: string): string {
    const cleaned = raw
      .replace(/[\r\n\t\0]/g, ' ')
      .replace(/[<>:"/\\|?*]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 90);
    return cleaned || fallback;
  }

  function extFromAudioMime(mime: string): string {
    const lower = mime.toLowerCase();
    if (lower.includes('flac')) return '.flac';
    if (lower.includes('mp4') || lower.includes('m4a') || lower.includes('aac')) return '.m4a';
    if (lower.includes('ogg') || lower.includes('opus')) return '.ogg';
    if (lower.includes('wav')) return '.wav';
    if (lower.includes('webm')) return '.webm';
    return '.mp3';
  }

  function extFromImageMime(mime: string): string {
    const lower = mime.toLowerCase();
    if (lower.includes('png')) return '.png';
    if (lower.includes('webp')) return '.webp';
    if (lower.includes('gif')) return '.gif';
    return '.jpg';
  }

  function cancelAlbumZipDownload() {
    albumZipAbortRef.current?.abort();
    albumZipAbortRef.current = null;
    setAlbumZipProgress(null);
  }

  async function handleDownloadAlbumZip(
    collectionTitle: string,
    coverUrl: string | null,
    tracks: MonochromeTrack[],
  ) {
    if (tracks.length === 0) return;
    if (albumZipAbortRef.current) {
      albumZipAbortRef.current.abort();
    }

    const controller = new AbortController();
    albumZipAbortRef.current = controller;
    setPlaybackError(null);

    const safeAlbumName = sanitizeZipSegment(collectionTitle, 'monochrome-album');
    const zip = new JSZip();
    const folder = zip.folder(safeAlbumName) ?? zip;
    const total = tracks.length;
    let addedTracks = 0;

    try {
      const effectiveCover = coverUrl || tracks.find((t) => t.coverUrl)?.coverUrl || '';
      if (effectiveCover) {
        setAlbumZipProgress({ completed: 0, total, label: 'Fetching cover art...' });
        try {
          const coverRes = await fetch(
            `/api/monochrome/cover?src=${encodeURIComponent(effectiveCover)}`,
            { signal: controller.signal },
          );
          if (coverRes.ok) {
            const coverMime = coverRes.headers.get('content-type') || 'image/jpeg';
            const coverBytes = await coverRes.arrayBuffer();
            if (coverBytes.byteLength > 0) {
              folder.file(`cover${extFromImageMime(coverMime)}`, coverBytes, {
                compression: 'STORE',
              });
            }
          }
        } catch (err) {
          if ((err as Error).name === 'AbortError') throw err;
          // Continue zipping songs even if cover fails
        }
      }

      const usedNames = new Set<string>();
      const padLen = Math.max(2, String(total).length);
      const tracklistLines: string[] = [
        collectionTitle,
        `${total} tracks`,
        '',
      ];

      for (let i = 0; i < tracks.length; i++) {
        if (controller.signal.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        const rawTrack = tracks[i]!;
        const track = isLegacyClipTrack(rawTrack)
          ? await resolveFullVariant(rawTrack)
          : rawTrack;
        setAlbumZipProgress({
          completed: i,
          total,
          label: `Downloading ${i + 1}/${total}: ${track.title}`,
        });

        try {
          const res = await fetch(track.streamUrl, { signal: controller.signal });
          if (!res.ok) continue;
          const mime = res.headers.get('content-type') || 'audio/mpeg';
          const bytes = await res.arrayBuffer();
          if (bytes.byteLength === 0) continue;

          const num = String(i + 1).padStart(padLen, '0');
          const base = sanitizeZipSegment(`${num} - ${track.artistName} - ${track.title}`, `${num} - track`);
          const ext = extFromAudioMime(mime);
          let fileName = `${base}${ext}`;
          let dup = 2;
          while (usedNames.has(fileName.toLowerCase())) {
            fileName = `${base} (${dup++})${ext}`;
          }
          usedNames.add(fileName.toLowerCase());

          folder.file(fileName, bytes, { compression: 'STORE' });
          tracklistLines.push(`${num}. ${track.artistName} - ${track.title} (${formatSeconds(track.duration)})`);
          addedTracks++;
        } catch (err) {
          if ((err as Error).name === 'AbortError') throw err;
          // Skip unavailable track and continue bundling the rest
        }
      }

      if (addedTracks === 0) {
        setPlaybackError('Could not download any tracks for this album ZIP.');
        return;
      }

      folder.file('tracklist.txt', tracklistLines.join('\n'));
      setAlbumZipProgress({
        completed: total,
        total,
        label: `Building ${safeAlbumName}.zip...`,
      });

      const blob = await zip.generateAsync({
        type: 'blob',
        compression: 'STORE',
      });

      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = `${safeAlbumName}.zip`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 15000);
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setPlaybackError('Failed to create album ZIP archive.');
      }
    } finally {
      if (albumZipAbortRef.current === controller) {
        albumZipAbortRef.current = null;
      }
      setAlbumZipProgress(null);
    }
  }

  const parsedSyncedLyrics = useMemo(() => {
    if (!lyricsData?.syncedLyrics) return null;
    const parsed = parseLrcLines(lyricsData.syncedLyrics);
    return parsed.length > 0 ? parsed : null;
  }, [lyricsData?.syncedLyrics]);

  const activeLyricIndex = useMemo(() => {
    if (!parsedSyncedLyrics) return -1;
    let idx = -1;
    for (let i = 0; i < parsedSyncedLyrics.length; i++) {
      if (currentTime >= parsedSyncedLyrics[i]!.timeSec) {
        idx = i;
      } else {
        break;
      }
    }
    return idx;
  }, [parsedSyncedLyrics, currentTime]);

  const activeCollection = navView === 'search' ? searchData : featuredData;

  return (
    <div
      className={`flex flex-col overflow-hidden bg-black text-zinc-100 ${
        isPopout
          ? 'h-screen min-h-screen rounded-none border-0'
          : 'h-[78vh] min-h-[620px] rounded-xl border border-zinc-800'
      }`}
    >
      <audio
        ref={audioRef}
        crossOrigin="anonymous"
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => {
          if (Number.isFinite(e.currentTarget.duration) && e.currentTarget.duration > 0) {
            setDuration(e.currentTarget.duration);
          }
        }}
        onDurationChange={(e) => {
          if (Number.isFinite(e.currentTarget.duration) && e.currentTarget.duration > 0) {
            setDuration(e.currentTarget.duration);
          }
        }}
        onEnded={handleNextTrack}
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onError={() => {
          setIsPlaying(false);
          setPlaybackError('Audio stream could not be loaded for this track.');
        }}
      />

      {/* Main Layout: Sidebar + Content + Optional Lyrics/Queue Drawer */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Monochrome Minimal Sidebar */}
        <aside className="hidden w-56 shrink-0 flex-col justify-between border-r border-zinc-900 bg-[#070709] p-4 sm:flex">
          <div className="space-y-6">
            <div className="flex items-center gap-2.5 px-1">
              <div className="flex h-7 w-7 items-center justify-center rounded border border-zinc-700 bg-white text-black">
                <Disc3 className="h-4 w-4" aria-hidden="true" />
              </div>
              <div>
                <div className="font-display text-sm font-bold tracking-tight text-white">
                  monochrome
                </div>
                <div className="text-[10px] font-mono text-zinc-500">monochrome-music</div>
              </div>
            </div>

            <nav aria-label="Monochrome navigation" className="space-y-1">
              <button
                type="button"
                onClick={() => {
                  setNavView('explore');
                  setDrillTracks(null);
                }}
                className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors ${
                  navView === 'explore' && !drillTracks
                    ? 'bg-zinc-900 text-white'
                    : 'text-zinc-400 hover:bg-zinc-900/50 hover:text-zinc-200'
                }`}
              >
                <Home className="h-4 w-4" aria-hidden="true" />
                <span>Explore</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setNavView('search');
                  setDrillTracks(null);
                }}
                className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors ${
                  navView === 'search' && !drillTracks
                    ? 'bg-zinc-900 text-white'
                    : 'text-zinc-400 hover:bg-zinc-900/50 hover:text-zinc-200'
                }`}
              >
                <Compass className="h-4 w-4" aria-hidden="true" />
                <span>Search</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setNavView('library');
                  setLibraryTab('liked');
                  setDrillTracks(null);
                }}
                className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors ${
                  navView === 'library' && libraryTab === 'liked' && !drillTracks
                    ? 'bg-zinc-900 text-white'
                    : 'text-zinc-400 hover:bg-zinc-900/50 hover:text-zinc-200'
                }`}
              >
                <Library className="h-4 w-4" aria-hidden="true" />
                <span className="tabular-nums">Liked ({likedTracks.length})</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setNavView('library');
                  setLibraryTab('artists');
                  setDrillTracks(null);
                }}
                className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors ${
                  navView === 'library' && libraryTab === 'artists' && !drillTracks
                    ? 'bg-zinc-900 text-white'
                    : 'text-zinc-400 hover:bg-zinc-900/50 hover:text-zinc-200'
                }`}
              >
                <User className="h-4 w-4" aria-hidden="true" />
                <span className="tabular-nums">Fav Artists ({favoriteArtists.length})</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setNavView('settings');
                  setDrillTracks(null);
                }}
                className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors ${
                  navView === 'settings'
                    ? 'bg-zinc-900 text-white'
                    : 'text-zinc-400 hover:bg-zinc-900/50 hover:text-zinc-200'
                }`}
              >
                <Settings className="h-4 w-4" aria-hidden="true" />
                <span>Audio &amp; API</span>
              </button>
            </nav>

            {/* User Playlists */}
            <div className="border-t border-zinc-900 pt-4">
              <div className="mb-2 flex items-center justify-between px-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                <span>Playlists</span>
              </div>
              <form onSubmit={handleCreatePlaylist} className="mb-2 flex items-center gap-1">
                <input
                  type="text"
                  value={newPlaylistName}
                  onChange={(e) => setNewPlaylistName(e.target.value)}
                  placeholder="New playlist..."
                  className="h-7 min-w-0 flex-1 rounded border border-zinc-800 bg-black px-2 text-[11px] text-white placeholder:text-zinc-600 focus:border-zinc-600 focus:outline-none"
                />
                <button
                  type="submit"
                  aria-label="Create playlist"
                  className="inline-flex h-7 w-7 items-center justify-center rounded border border-zinc-800 bg-zinc-900 text-zinc-300 hover:bg-zinc-800 hover:text-white"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </form>
              <div className="max-h-32 space-y-1 overflow-y-auto">
                {playlists.map((pl) => (
                  <button
                    key={pl.id}
                    type="button"
                    onClick={() => {
                      setLibraryTab(pl.id);
                      setNavView('library');
                      setDrillTracks(null);
                    }}
                    className={`flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-xs transition-colors ${
                      navView === 'library' && libraryTab === pl.id && !drillTracks
                        ? 'bg-zinc-900 text-white'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <span className="truncate">{pl.name}</span>
                    <span className="text-[10px] font-mono text-zinc-500 tabular-nums">
                      {pl.tracks.length}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {/* Quick Favorite Artists List in Sidebar */}
            {favoriteArtists.length > 0 && (
              <div className="border-t border-zinc-900 pt-3">
                <div className="mb-1.5 flex items-center justify-between px-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                  <span>Favorite Artists</span>
                </div>
                <div className="max-h-28 space-y-1 overflow-y-auto">
                  {favoriteArtists.map((ar) => (
                    <button
                      key={`fav-side-${ar.provider}-${ar.id}-${ar.name}`}
                      type="button"
                      onClick={() => void openArtist(ar)}
                      className="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-xs text-zinc-300 transition-colors hover:bg-zinc-900 hover:text-white"
                    >
                      <div className="h-5 w-5 shrink-0 overflow-hidden rounded-full border border-zinc-800 bg-zinc-900">
                        <MonochromeCoverImg
                          src={ar.avatarUrl}
                          alt={ar.name}
                          kind="artist"
                          iconClassName="h-3 w-3"
                        />
                      </div>
                      <span className="truncate">{ar.name}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="text-[11px] text-zinc-600">
            {activeCollection?.providerMode || 'Monochrome Stream Engine'}
          </div>
        </aside>

        {/* Center Viewport */}
        <div className="flex min-w-0 flex-1 flex-col bg-[#050506]">
          {/* Sticky Top Search Bar + Live Recommendations Dropdown */}
          <div className="relative z-20 flex flex-wrap items-center justify-between gap-3 border-b border-zinc-900 bg-black/95 px-5 py-3">
            <form
              ref={searchBoxRef}
              onSubmit={handleSearchSubmit}
              className="relative flex min-w-[240px] flex-1 max-w-2xl items-center gap-2"
            >
              <div className="relative flex-1">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={searchInput}
                  onFocus={() => {
                    if (searchInput.trim()) setSearchDropdownOpen(true);
                  }}
                  onChange={(e) => {
                    const next = e.target.value;
                    setSearchInput(next);
                    setSearchDropdownOpen(next.trim().length > 0);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setSearchDropdownOpen(false);
                    }
                  }}
                  placeholder="Search tracks, albums, artists..."
                  aria-label="Search Monochrome music"
                  className="h-9 w-full rounded-lg border border-zinc-800 bg-zinc-950 pl-9 pr-8 text-xs text-white placeholder:text-zinc-600 focus:border-zinc-500 focus:outline-none"
                />
                {searchInput && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchInput('');
                      setSuggestions(null);
                      setSearchDropdownOpen(false);
                    }}
                    aria-label="Clear search"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}

                {/* Search Dropdown: 3 Typed Search Buttons + Live Recommended Items */}
                {searchDropdownOpen && searchInput.trim().length > 0 && (
                  <div className="absolute left-0 right-0 top-full z-40 mt-1.5 overflow-hidden rounded-xl border border-zinc-800 bg-[#0b0b0e] shadow-2xl">
                    {/* 3 Dedicated Scope Buttons with Icons */}
                    <div className="grid grid-cols-3 gap-1.5 border-b border-zinc-900 bg-black/70 p-2">
                      <button
                        type="button"
                        onClick={() => void executeTypedSearch('songs')}
                        className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-2 text-[11px] font-semibold text-white transition-colors hover:border-zinc-600 hover:bg-zinc-900 whitespace-nowrap"
                      >
                        <Music className="h-3.5 w-3.5 text-zinc-300 shrink-0" aria-hidden="true" />
                        <span>Search as Song</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => void executeTypedSearch('artists')}
                        className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-2 text-[11px] font-semibold text-white transition-colors hover:border-zinc-600 hover:bg-zinc-900 whitespace-nowrap"
                      >
                        <User className="h-3.5 w-3.5 text-zinc-300 shrink-0" aria-hidden="true" />
                        <span>Search as Artist</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => void executeTypedSearch('albums')}
                        className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-2 text-[11px] font-semibold text-white transition-colors hover:border-zinc-600 hover:bg-zinc-900 whitespace-nowrap"
                      >
                        <Disc3 className="h-3.5 w-3.5 text-zinc-300 shrink-0" aria-hidden="true" />
                        <span>Search as Album</span>
                      </button>
                    </div>

                    {/* Live Recommended Items */}
                    <div className="max-h-80 overflow-y-auto p-2 space-y-2">
                      <div className="flex items-center justify-between px-2 pt-0.5 text-[10px] font-mono uppercase tracking-wider text-zinc-500">
                        <span>Recommended while searching</span>
                        {loadingSuggestions && (
                          <Loader2 className="h-3 w-3 animate-spin text-zinc-400" aria-hidden="true" />
                        )}
                      </div>

                      {suggestions ? (
                        <div className="space-y-2">
                          {suggestions.tracks.length > 0 && (
                            <div>
                              <div className="px-2 pb-1 text-[10px] font-semibold text-zinc-400">
                                Songs
                              </div>
                              <div className="space-y-0.5">
                                {suggestions.tracks.slice(0, 4).map((t) => (
                                  <button
                                    key={`rec-t-${t.id}`}
                                    type="button"
                                    onClick={() => {
                                      setSearchDropdownOpen(false);
                                      void playTrackFromList(t, suggestions.tracks);
                                    }}
                                    className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-zinc-900"
                                  >
                                    <div className="h-7 w-7 overflow-hidden rounded border border-zinc-800 bg-zinc-900 shrink-0">
                                      <MonochromeCoverImg
                                        src={t.coverUrl}
                                        alt=""
                                        kind="track"
                                        iconClassName="h-3.5 w-3.5"
                                        loading="eager"
                                      />
                                    </div>
                                    <div className="min-w-0 flex-1">
                                      <div className="truncate text-xs font-medium text-white">
                                        {t.title}
                                      </div>
                                      <div className="truncate text-[10px] text-zinc-400">
                                        {t.artistName}
                                      </div>
                                    </div>
                                    <span className="font-mono text-[10px] text-zinc-500 tabular-nums">
                                      {formatSeconds(t.duration)}
                                    </span>
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}

                          {suggestions.artists.length > 0 && (
                            <div>
                              <div className="px-2 pb-1 text-[10px] font-semibold text-zinc-400">
                                Closest Artists
                              </div>
                              <div className="space-y-0.5">
                                {suggestions.artists.slice(0, 5).map((ar) => (
                                  <button
                                    key={`rec-ar-${ar.provider}-${ar.id}-${ar.name}`}
                                    type="button"
                                    onClick={() => {
                                      setSearchDropdownOpen(false);
                                      void openArtist(ar);
                                    }}
                                    className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-zinc-900"
                                  >
                                    <div className="h-7 w-7 overflow-hidden rounded-full border border-zinc-800 bg-zinc-900 shrink-0">
                                      <MonochromeCoverImg
                                        src={ar.avatarUrl}
                                        alt=""
                                        kind="artist"
                                        iconClassName="h-3.5 w-3.5"
                                        loading="eager"
                                      />
                                    </div>
                                    <div className="min-w-0 flex-1 truncate text-xs font-medium text-white">
                                      {ar.name}
                                    </div>
                                    <span className="font-mono text-[10px] uppercase text-zinc-500">
                                      Artist
                                    </span>
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}

                          {suggestions.albums.length > 0 && (
                            <div>
                              <div className="px-2 pb-1 text-[10px] font-semibold text-zinc-400">
                                Albums
                              </div>
                              <div className="space-y-0.5">
                                {suggestions.albums.slice(0, 3).map((al) => (
                                  <button
                                    key={`rec-al-${al.provider}-${al.id}`}
                                    type="button"
                                    onClick={() => {
                                      setSearchDropdownOpen(false);
                                      void openAlbum(al);
                                    }}
                                    className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-zinc-900"
                                  >
                                    <div className="h-7 w-7 overflow-hidden rounded border border-zinc-800 bg-zinc-900 shrink-0">
                                      <MonochromeCoverImg
                                        src={al.coverUrl}
                                        alt=""
                                        kind="album"
                                        iconClassName="h-3.5 w-3.5"
                                        loading="eager"
                                      />
                                    </div>
                                    <div className="min-w-0 flex-1">
                                      <div className="truncate text-xs font-medium text-white">
                                        {al.title}
                                      </div>
                                      <div className="truncate text-[10px] text-zinc-400">
                                        {al.artistName}
                                      </div>
                                    </div>
                                    <span className="font-mono text-[10px] uppercase text-zinc-500">
                                      Album
                                    </span>
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}

                          {suggestions.tracks.length === 0 &&
                            suggestions.artists.length === 0 &&
                            suggestions.albums.length === 0 &&
                            !loadingSuggestions && (
                              <div className="px-2 py-3 text-center text-[11px] text-zinc-500">
                                No instant matches yet — pick Search as Song, Artist, or Album above.
                              </div>
                            )}
                        </div>
                      ) : (
                        <div className="px-2 py-3 text-center text-[11px] text-zinc-500">
                          {loadingSuggestions
                            ? 'Finding recommendations...'
                            : 'Choose Search as Song, Artist, or Album above.'}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
              <button
                type="submit"
                disabled={searching}
                className="h-9 rounded-lg bg-white px-4 text-xs font-semibold text-black transition-opacity hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
              >
                {searching ? 'Searching...' : 'Search'}
              </button>
            </form>

            {/* Right Toolbar Toggles + Pop Out Tab */}
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowVisualizer((v) => !v)}
                title="Toggle Spectrum Visualizer"
                className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  showVisualizer
                    ? 'border-zinc-600 bg-zinc-900 text-white'
                    : 'border-zinc-800 bg-black text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Waves className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden md:inline">Visualizer</span>
              </button>

              <button
                type="button"
                onClick={() => setSidePanel((p) => (p === 'lyrics' ? 'none' : 'lyrics'))}
                className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  sidePanel === 'lyrics'
                    ? 'border-white bg-white text-black'
                    : 'border-zinc-800 bg-black text-zinc-300 hover:border-zinc-600'
                }`}
              >
                <Mic2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Lyrics</span>
              </button>

              <button
                type="button"
                onClick={() => setSidePanel((p) => (p === 'queue' ? 'none' : 'queue'))}
                className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  sidePanel === 'queue'
                    ? 'border-white bg-white text-black'
                    : 'border-zinc-800 bg-black text-zinc-300 hover:border-zinc-600'
                }`}
              >
                <ListMusic className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="tabular-nums">Queue ({queue.length})</span>
              </button>

              {!isPopout && (
                <a
                  href="/?popout=monochrome"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-950 px-2.5 text-xs font-medium text-zinc-200 transition-colors hover:border-zinc-600 hover:text-white whitespace-nowrap"
                  title="Pop out monochrome into its own browser tab"
                >
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">Pop Out</span>
                </a>
              )}
            </div>
          </div>

          {/* Scrollable Body */}
          <div className="flex-1 overflow-y-auto p-5 space-y-6">
            {feedError && (
              <div className="rounded-lg border border-red-900/70 bg-red-950/40 px-4 py-3 text-xs text-red-300">
                {feedError}
              </div>
            )}

            {navView === 'settings' ? (
              <div className="mx-auto max-w-2xl space-y-5">
                <div>
                  <h2 className="font-display text-lg font-bold text-white">
                    Monochrome Audio &amp; API Instances
                  </h2>
                  <p className="mt-1 text-xs text-zinc-400">
                    Connect an optional custom Hi-Fi / Monochrome API host or stream directly over the
                    built-in Full-Track Hi-Fi + Audius + LRCLIB music pipeline.
                  </p>
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    setCustomApiUrl(customApiDraft.trim());
                  }}
                  className="rounded-xl border border-zinc-800 bg-[#0c0c0e] p-5 space-y-3"
                >
                  <label className="block">
                    <span className="block text-xs font-semibold text-zinc-200">
                      Custom Monochrome / Hi-Fi API Base URL (optional HTTPS)
                    </span>
                    <input
                      type="text"
                      value={customApiDraft}
                      onChange={(e) => setCustomApiDraft(e.target.value)}
                      placeholder="https://api.monochrome.tf"
                      className="mt-2 h-9 w-full rounded-lg border border-zinc-800 bg-black px-3 font-mono text-xs text-white placeholder:text-zinc-600 focus:border-zinc-500 focus:outline-none"
                    />
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="submit"
                      className="rounded-lg bg-white px-4 py-1.5 text-xs font-semibold text-black hover:opacity-90"
                    >
                      Save Instance
                    </button>
                    {customApiUrl && (
                      <button
                        type="button"
                        onClick={() => {
                          setCustomApiDraft('');
                          setCustomApiUrl('');
                        }}
                        className="rounded-lg border border-zinc-800 px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-900"
                      >
                        Reset Default
                      </button>
                    )}
                  </div>
                </form>
              </div>
            ) : drillTracks !== null ? (
              /* Album / Artist Profile Drill-down */
              <div className="space-y-5">
                <button
                  type="button"
                  onClick={() => {
                    setDrillTracks(null);
                    setDrillArtist(null);
                    setDrillAlbums([]);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-xs font-medium text-zinc-300 hover:text-white"
                >
                  <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Back</span>
                </button>

                <div className="flex flex-wrap items-center gap-5 border-b border-zinc-900 pb-5">
                  <div
                    className={`h-28 w-28 overflow-hidden border border-zinc-800 bg-zinc-900 shrink-0 ${
                      drillArtist ? 'rounded-full' : 'rounded-lg'
                    }`}
                  >
                    <MonochromeCoverImg
                      src={drillCover}
                      alt={drillTitle || ''}
                      kind={drillArtist ? 'artist' : 'album'}
                      iconClassName="h-10 w-10"
                      loading="eager"
                    />
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-mono uppercase tracking-wider text-zinc-500">
                      {drillArtist ? (
                        drillSubtitle
                      ) : drillAlbumArtistName ? (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              handleOpenArtistFromTrackOrName({
                                name: drillAlbumArtistName,
                                avatarUrl: drillCover || '',
                              })
                            }
                            className="text-zinc-300 underline-offset-2 hover:text-white hover:underline"
                          >
                            {drillAlbumArtistName}
                          </button>
                          {' · Album'}
                        </>
                      ) : (
                        drillSubtitle
                      )}
                    </div>
                    <div className="mt-1 flex flex-wrap items-baseline gap-3">
                      <h2 className="font-display text-2xl font-bold text-white">{drillTitle}</h2>
                      {drillArtist?.followers !== undefined && drillArtist.followers > 0 && (
                        <span className="font-mono text-xs text-zinc-400 tabular-nums">
                          {drillArtist.followers.toLocaleString()} followers
                        </span>
                      )}
                    </div>

                    {drillArtist?.bio && (
                      <p className="mt-1.5 max-w-2xl line-clamp-2 text-xs leading-relaxed text-zinc-400">
                        {drillArtist.bio}
                      </p>
                    )}

                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      {drillTracks.length > 0 && (
                        <button
                          type="button"
                          onClick={() => playTrackFromList(drillTracks[0]!, drillTracks)}
                          className="inline-flex items-center gap-2 rounded-lg bg-white px-4 py-2 text-xs font-semibold text-black hover:opacity-90 whitespace-nowrap shrink-0"
                        >
                          <Play className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Play All ({drillTracks.length})</span>
                        </button>
                      )}

                      {drillArtist && (
                        <button
                          type="button"
                          onClick={() => toggleFavoriteArtist(drillArtist)}
                          className={`inline-flex items-center gap-2 rounded-lg border px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                            isArtistFavorited(drillArtist)
                              ? 'border-white bg-white text-black'
                              : 'border-zinc-700 bg-zinc-950 text-zinc-100 hover:border-zinc-500 hover:bg-zinc-900'
                          }`}
                        >
                          <Heart
                            className={`h-3.5 w-3.5 ${
                              isArtistFavorited(drillArtist) ? 'fill-current' : ''
                            }`}
                            aria-hidden="true"
                          />
                          <span>
                            {isArtistFavorited(drillArtist) ? 'Favorited Artist' : 'Favorite Artist'}
                          </span>
                        </button>
                      )}

                      {drillTracks.length > 0 &&
                        (albumZipProgress ? (
                          <div className="inline-flex items-center gap-2 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs text-zinc-200">
                            <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0 text-white" aria-hidden="true" />
                            <span className="max-w-[240px] truncate tabular-nums">
                              {albumZipProgress.label}
                            </span>
                            <button
                              type="button"
                              onClick={cancelAlbumZipDownload}
                              className="ml-1 text-[11px] font-medium text-zinc-400 hover:text-white"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              void handleDownloadAlbumZip(
                                drillTitle || 'monochrome-album',
                                drillCover,
                                drillTracks,
                              )
                            }
                            className="inline-flex items-center gap-2 rounded-lg border border-zinc-700 bg-zinc-950 px-3.5 py-2 text-xs font-semibold text-zinc-100 transition-colors hover:border-zinc-500 hover:bg-zinc-900 whitespace-nowrap shrink-0"
                          >
                            <FolderDown className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>
                              {drillArtist ? 'Download Top Tracks (.zip)' : 'Download Album (.zip)'}
                            </span>
                          </button>
                        ))}
                    </div>
                  </div>
                </div>

                {drillError && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-900/70 bg-red-950/40 px-4 py-2.5 text-xs text-red-300">
                    <span>{drillError}</span>
                    {drillArtist && (
                      <button
                        type="button"
                        onClick={() => void openArtist(drillArtist)}
                        className="rounded border border-red-800 bg-red-950 px-2.5 py-1 text-[11px] font-semibold text-red-100 hover:bg-red-900"
                      >
                        Retry Profile
                      </button>
                    )}
                  </div>
                )}

                {loadingDrill ? (
                  <div className="flex items-center justify-center py-12 text-zinc-400">
                    <Loader2 className="h-5 w-5 animate-spin" />
                  </div>
                ) : (
                  <div className="space-y-6">
                    {drillTracks.length === 0 ? (
                      <div className="space-y-3 rounded-xl border border-zinc-900 bg-[#08080a] py-10 text-center text-xs text-zinc-400">
                        <div>
                          No playable tracks loaded yet for this {drillArtist ? 'artist' : 'album'}.
                        </div>
                        {drillArtist && (
                          <button
                            type="button"
                            onClick={() => void executeTypedSearch('songs', drillArtist.name)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-950 px-3.5 py-1.5 text-xs font-semibold text-white hover:border-zinc-500 hover:bg-zinc-900"
                          >
                            <Search className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Search Songs by {drillArtist.name}</span>
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-3">
                        <TrackListTable
                          tracks={drillTracks}
                          currentTrackId={currentTrack?.id}
                          downloadingTrackId={downloadingTrackId}
                          isPlaying={isPlaying}
                          isTrackLiked={isTrackLiked}
                          playlists={playlists}
                          onPlay={(t) => playTrackFromList(t, drillTracks)}
                          onToggleLike={toggleLikeTrack}
                          onAddToPlaylist={addTrackToPlaylist}
                          onDownload={handleDownloadTrack}
                          onSelectArtist={handleOpenArtistFromTrackOrName}
                        />
                        {drillArtist && (
                          <div className="flex justify-center pt-1">
                            <button
                              type="button"
                              disabled={loadingMoreDrill !== null}
                              onClick={() => void handleLoadMoreArtist('songs')}
                              className="inline-flex items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-950 px-5 py-2 text-xs font-semibold text-zinc-200 transition-colors hover:border-zinc-600 hover:bg-zinc-900 hover:text-white disabled:opacity-60"
                            >
                              {loadingMoreDrill === 'songs' ? (
                                <>
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                                  <span>Loading More Songs...</span>
                                </>
                              ) : (
                                <>
                                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>Show More Songs</span>
                                </>
                              )}
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    {drillArtist && drillAlbums.length > 0 && (
                      <div className="space-y-3">
                        <h3 className="font-display text-sm font-bold tracking-tight text-white">
                          Albums &amp; Releases
                        </h3>
                        <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 md:grid-cols-5 lg:grid-cols-6">
                          {drillAlbums.map((album) => (
                            <button
                              key={`artist-alb-${album.provider}-${album.id}`}
                              type="button"
                              onClick={() => void openAlbum(album)}
                              className="group rounded-lg border border-zinc-900 bg-[#0b0b0d] p-2.5 text-left transition-colors hover:border-zinc-700"
                            >
                              <div className="aspect-square overflow-hidden rounded bg-zinc-900">
                                <MonochromeCoverImg
                                  src={album.coverUrl}
                                  alt={album.title}
                                  kind="album"
                                  iconClassName="h-8 w-8"
                                  className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                                />
                              </div>
                              <div className="mt-2 truncate text-xs font-semibold text-white">
                                {album.title}
                              </div>
                              {album.releaseDate && (
                                <div className="mt-0.5 truncate text-[10px] font-mono text-zinc-500">
                                  {album.releaseDate}
                                </div>
                              )}
                            </button>
                          ))}
                        </div>
                        <div className="flex justify-center pt-1">
                          <button
                            type="button"
                            disabled={loadingMoreDrill !== null}
                            onClick={() => void handleLoadMoreArtist('albums')}
                            className="inline-flex items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-950 px-5 py-2 text-xs font-semibold text-zinc-200 transition-colors hover:border-zinc-600 hover:bg-zinc-900 hover:text-white disabled:opacity-60"
                          >
                            {loadingMoreDrill === 'albums' ? (
                              <>
                                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                                <span>Loading More Albums...</span>
                              </>
                            ) : (
                              <>
                                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Show More Albums</span>
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : navView === 'library' ? (
              /* Saved Liked Tracks, Favorite Artists & Playlists */
              <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-900 pb-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setLibraryTab('liked')}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                        libraryTab === 'liked'
                          ? 'border-white bg-white text-black'
                          : 'border-zinc-800 text-zinc-400 hover:text-white'
                      }`}
                    >
                      Liked Songs ({likedTracks.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setLibraryTab('artists')}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                        libraryTab === 'artists'
                          ? 'border-white bg-white text-black'
                          : 'border-zinc-800 text-zinc-400 hover:text-white'
                      }`}
                    >
                      Favorite Artists ({favoriteArtists.length})
                    </button>
                    {playlists.map((pl) => (
                      <button
                        key={pl.id}
                        type="button"
                        onClick={() => setLibraryTab(pl.id)}
                        className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                          libraryTab === pl.id
                            ? 'border-white bg-white text-black'
                            : 'border-zinc-800 text-zinc-400 hover:text-white'
                        }`}
                      >
                        {pl.name} ({pl.tracks.length})
                      </button>
                    ))}
                  </div>

                  {libraryTab !== 'artists' && (
                    <div className="flex items-center gap-3">
                      {(() => {
                        const isPlaylist = libraryTab !== 'liked';
                        const activePl = isPlaylist
                          ? playlists.find((p) => p.id === libraryTab)
                          : undefined;
                        const targetTracks = activePl ? activePl.tracks : likedTracks;
                        const targetName = activePl ? activePl.name : 'Liked Songs';
                        if (targetTracks.length === 0) return null;
                        return albumZipProgress ? (
                          <div className="inline-flex items-center gap-2 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-[11px] text-zinc-200">
                            <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                            <span className="max-w-[180px] truncate tabular-nums">
                              {albumZipProgress.label}
                            </span>
                            <button
                              type="button"
                              onClick={cancelAlbumZipDownload}
                              className="text-zinc-400 hover:text-white"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              void handleDownloadAlbumZip(
                                targetName,
                                targetTracks[0]?.coverUrl ?? null,
                                targetTracks,
                              )
                            }
                            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:border-zinc-600 hover:text-white whitespace-nowrap shrink-0"
                          >
                            <FolderDown className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Download ZIP</span>
                          </button>
                        );
                      })()}

                      {libraryTab !== 'liked' && (
                        <button
                          type="button"
                          onClick={() => {
                            setPlaylists((prev) => prev.filter((p) => p.id !== libraryTab));
                            setLibraryTab('liked');
                          }}
                          className="inline-flex items-center gap-1 text-xs text-red-400 hover:text-red-300"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Delete Playlist</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {libraryTab === 'artists' ? (
                  favoriteArtists.length === 0 ? (
                    <div className="py-16 text-center text-xs text-zinc-500">
                      No favorite artists saved yet. Tap any artist name on a song or album to open
                      their profile and tap &ldquo;Favorite Artist&rdquo;.
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-4 md:grid-cols-6">
                      {favoriteArtists.map((artist) => (
                        <div
                          key={`fav-grid-${artist.provider}-${artist.id}-${artist.name}`}
                          onClick={() => void openArtist(artist)}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              void openArtist(artist);
                            }
                          }}
                          className="group relative flex cursor-pointer flex-col items-center rounded-lg border border-zinc-900 bg-[#0b0b0d] p-3 text-center transition-colors hover:border-zinc-700"
                        >
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleFavoriteArtist(artist);
                            }}
                            aria-label={`Remove ${artist.name} from favorite artists`}
                            title="Remove from Favorite Artists"
                            className="absolute right-2 top-2 rounded-full p-1 text-white hover:bg-zinc-800"
                          >
                            <Heart className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                          </button>

                          <div className="h-20 w-20 overflow-hidden rounded-full border border-zinc-800 bg-zinc-900">
                            <MonochromeCoverImg
                              src={artist.avatarUrl}
                              alt={artist.name}
                              kind="artist"
                              iconClassName="h-7 w-7"
                            />
                          </div>
                          <div className="mt-2 w-full truncate text-xs font-semibold text-white">
                            {artist.name}
                          </div>
                          <div className="text-[10px] font-mono uppercase text-zinc-500">
                            {artist.provider}
                          </div>
                        </div>
                      ))}
                    </div>
                  )
                ) : (
                  (() => {
                    const activePl =
                      libraryTab !== 'liked'
                        ? playlists.find((p) => p.id === libraryTab)
                        : undefined;
                    const targetTracks = activePl ? activePl.tracks : likedTracks;
                    if (targetTracks.length === 0) {
                      return (
                        <div className="py-16 text-center text-xs text-zinc-500">
                          No saved tracks here yet. Heart any track or add it to a playlist.
                        </div>
                      );
                    }
                    return (
                      <TrackListTable
                        tracks={targetTracks}
                        currentTrackId={currentTrack?.id}
                        downloadingTrackId={downloadingTrackId}
                        isPlaying={isPlaying}
                        isTrackLiked={isTrackLiked}
                        playlists={playlists}
                        onPlay={(t) => playTrackFromList(t, targetTracks)}
                        onToggleLike={toggleLikeTrack}
                        onAddToPlaylist={addTrackToPlaylist}
                        onDownload={handleDownloadTrack}
                        onSelectArtist={handleOpenArtistFromTrackOrName}
                      />
                    );
                  })()
                )}
              </div>
            ) : loadingFeed && !activeCollection ? (
              <div className="flex flex-col items-center justify-center py-20 text-zinc-400">
                <Loader2 className="h-6 w-6 animate-spin text-white" />
                <p className="mt-2.5 text-xs">Connecting to Monochrome music feed...</p>
              </div>
            ) : (
              /* Explore or Dedicated Search Results Pages */
              <div className="space-y-7">
                {navView === 'search' && (
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-900 pb-4">
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => {
                          setNavView('explore');
                          setSearchScope('all');
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs font-medium text-zinc-300 hover:text-white"
                      >
                        <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Explore</span>
                      </button>
                      <div>
                        <h2 className="font-display text-lg font-bold text-white">
                          {searchScope === 'songs'
                            ? `Songs: "${searchData?.query || searchInput}"`
                            : searchScope === 'artists'
                              ? `Artists: "${searchData?.query || searchInput}"`
                              : searchScope === 'albums'
                                ? `Albums: "${searchData?.query || searchInput}"`
                                : `Search: "${searchData?.query || searchInput}"`}
                        </h2>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setSearchScope('all')}
                        className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                          searchScope === 'all'
                            ? 'border-white bg-white text-black'
                            : 'border-zinc-800 text-zinc-400 hover:text-white'
                        }`}
                      >
                        All
                      </button>
                      <button
                        type="button"
                        onClick={() => setSearchScope('songs')}
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                          searchScope === 'songs'
                            ? 'border-white bg-white text-black'
                            : 'border-zinc-800 text-zinc-400 hover:text-white'
                        }`}
                      >
                        <Music className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Songs ({activeCollection?.tracks.length ?? 0})</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setSearchScope('artists')}
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                          searchScope === 'artists'
                            ? 'border-white bg-white text-black'
                            : 'border-zinc-800 text-zinc-400 hover:text-white'
                        }`}
                      >
                        <User className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Artists ({activeCollection?.artists.length ?? 0})</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setSearchScope('albums')}
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                          searchScope === 'albums'
                            ? 'border-white bg-white text-black'
                            : 'border-zinc-800 text-zinc-400 hover:text-white'
                        }`}
                      >
                        <Disc3 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Albums ({activeCollection?.albums.length ?? 0})</span>
                      </button>
                    </div>
                  </div>
                )}

                {(navView !== 'search' || searchScope === 'all' || searchScope === 'songs') &&
                  activeCollection &&
                  activeCollection.tracks.length > 0 && (
                    <div>
                      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                        <h2 className="font-display text-sm font-bold tracking-tight text-white">
                          {navView === 'search'
                            ? `Full Tracks matching "${activeCollection.query}"`
                            : 'Featured & Trending Full Tracks'}
                        </h2>
                        <div className="flex items-center gap-3">
                          {navView === 'search' && searchScope === 'songs' && (
                            <button
                              type="button"
                              onClick={() =>
                                playTrackFromList(
                                  activeCollection.tracks[0]!,
                                  activeCollection.tracks,
                                )
                              }
                              className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1 text-xs font-semibold text-black hover:opacity-90"
                            >
                              <Play className="h-3 w-3" aria-hidden="true" />
                              <span>Play All</span>
                            </button>
                          )}
                          <span className="text-[11px] font-mono text-zinc-500 tabular-nums">
                            {activeCollection.tracks.length}{' '}
                            {activeCollection.tracks.length === 1 ? 'track' : 'tracks'}
                          </span>
                        </div>
                      </div>

                      <TrackListTable
                        tracks={activeCollection.tracks}
                        currentTrackId={currentTrack?.id}
                        downloadingTrackId={downloadingTrackId}
                        isPlaying={isPlaying}
                        isTrackLiked={isTrackLiked}
                        playlists={playlists}
                        onPlay={(t) => playTrackFromList(t, activeCollection.tracks)}
                        onToggleLike={toggleLikeTrack}
                        onAddToPlaylist={addTrackToPlaylist}
                        onDownload={handleDownloadTrack}
                        onSelectArtist={handleOpenArtistFromTrackOrName}
                      />

                      <div className="mt-3 flex justify-center">
                        <button
                          type="button"
                          disabled={loadingMoreFeed !== null}
                          onClick={() => void handleLoadMoreCatalog('songs')}
                          className="inline-flex items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-950 px-5 py-2 text-xs font-semibold text-zinc-200 transition-colors hover:border-zinc-600 hover:bg-zinc-900 hover:text-white disabled:opacity-60"
                        >
                          {loadingMoreFeed === 'songs' ? (
                            <>
                              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                              <span>Loading More Songs...</span>
                            </>
                          ) : (
                            <>
                              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Show More Songs</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  )}

                {(navView !== 'search' || searchScope === 'all' || searchScope === 'albums') &&
                  activeCollection &&
                  activeCollection.albums.length > 0 && (
                    <div>
                      <div className="mb-3 flex items-center justify-between">
                        <h2 className="font-display text-sm font-bold tracking-tight text-white">
                          Albums
                        </h2>
                        <span className="text-[11px] font-mono text-zinc-500 tabular-nums">
                          {activeCollection.albums.length}{' '}
                          {activeCollection.albums.length === 1 ? 'album' : 'albums'}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 md:grid-cols-5 lg:grid-cols-6">
                        {activeCollection.albums.map((album) => (
                          <div
                            key={`${album.provider}-${album.id}`}
                            onClick={() => void openAlbum(album)}
                            role="button"
                            tabIndex={0}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                void openAlbum(album);
                              }
                            }}
                            className="group cursor-pointer rounded-lg border border-zinc-900 bg-[#0b0b0d] p-2.5 text-left transition-colors hover:border-zinc-700"
                          >
                            <div className="aspect-square overflow-hidden rounded bg-zinc-900">
                              <MonochromeCoverImg
                                src={album.coverUrl}
                                alt={album.title}
                                kind="album"
                                iconClassName="h-8 w-8"
                                className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                              />
                            </div>
                            <div className="mt-2 truncate text-xs font-semibold text-white">
                              {album.title}
                            </div>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleOpenArtistFromTrackOrName({
                                  name: album.artistName,
                                  provider: album.provider,
                                  avatarUrl: album.coverUrl,
                                });
                              }}
                              className="mt-0.5 block max-w-full truncate text-left text-[11px] text-zinc-400 hover:text-white hover:underline"
                            >
                              {album.artistName}
                            </button>
                          </div>
                        ))}
                      </div>

                      <div className="mt-3 flex justify-center">
                        <button
                          type="button"
                          disabled={loadingMoreFeed !== null}
                          onClick={() => void handleLoadMoreCatalog('albums')}
                          className="inline-flex items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-950 px-5 py-2 text-xs font-semibold text-zinc-200 transition-colors hover:border-zinc-600 hover:bg-zinc-900 hover:text-white disabled:opacity-60"
                        >
                          {loadingMoreFeed === 'albums' ? (
                            <>
                              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                              <span>Loading More Albums...</span>
                            </>
                          ) : (
                            <>
                              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Show More Albums</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  )}

                {(navView !== 'search' || searchScope === 'all' || searchScope === 'artists') &&
                  activeCollection &&
                  activeCollection.artists.length > 0 && (
                    <div>
                      <div className="mb-3 flex items-center justify-between">
                        <h2 className="font-display text-sm font-bold tracking-tight text-white">
                          {navView === 'search' ? 'Closest Artists' : 'Artists'}
                        </h2>
                        <span className="text-[11px] font-mono text-zinc-500 tabular-nums">
                          {activeCollection.artists.length}{' '}
                          {activeCollection.artists.length === 1 ? 'artist' : 'artists'}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-4 md:grid-cols-6">
                        {activeCollection.artists.map((artist) => {
                          const fav = isArtistFavorited(artist);
                          return (
                            <div
                              key={`${artist.provider}-${artist.id}-${artist.name}`}
                              onClick={() => void openArtist(artist)}
                              role="button"
                              tabIndex={0}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  void openArtist(artist);
                                }
                              }}
                              className="group relative flex cursor-pointer flex-col items-center rounded-lg border border-zinc-900 bg-[#0b0b0d] p-3 text-center transition-colors hover:border-zinc-700"
                            >
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleFavoriteArtist(artist);
                                }}
                                aria-label={
                                  fav
                                    ? `Remove ${artist.name} from favorite artists`
                                    : `Favorite ${artist.name}`
                                }
                                title={fav ? 'Favorited Artist' : 'Favorite Artist'}
                                className={`absolute right-2 top-2 rounded-full p-1 transition-colors ${
                                  fav
                                    ? 'text-white'
                                    : 'text-zinc-600 opacity-70 hover:text-white group-hover:opacity-100'
                                }`}
                              >
                                <Heart
                                  className={`h-3.5 w-3.5 ${fav ? 'fill-current' : ''}`}
                                  aria-hidden="true"
                                />
                              </button>

                              <div className="h-20 w-20 overflow-hidden rounded-full border border-zinc-800 bg-zinc-900">
                                <MonochromeCoverImg
                                  src={artist.avatarUrl}
                                  alt={artist.name}
                                  kind="artist"
                                  iconClassName="h-7 w-7"
                                />
                              </div>
                              <div className="mt-2 w-full truncate text-xs font-semibold text-white">
                                {artist.name}
                              </div>
                              <div className="text-[10px] font-mono uppercase text-zinc-500">
                                {artist.provider}
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      <div className="mt-3 flex justify-center">
                        <button
                          type="button"
                          disabled={loadingMoreFeed !== null}
                          onClick={() => void handleLoadMoreCatalog('artists')}
                          className="inline-flex items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-950 px-5 py-2 text-xs font-semibold text-zinc-200 transition-colors hover:border-zinc-600 hover:bg-zinc-900 hover:text-white disabled:opacity-60"
                        >
                          {loadingMoreFeed === 'artists' ? (
                            <>
                              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                              <span>Loading More Artists...</span>
                            </>
                          ) : (
                            <>
                              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Show More Artists</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  )}

                {navView === 'search' &&
                  searchData &&
                  ((searchScope === 'songs' && searchData.tracks.length === 0) ||
                    (searchScope === 'artists' && searchData.artists.length === 0) ||
                    (searchScope === 'albums' && searchData.albums.length === 0) ||
                    (searchScope === 'all' &&
                      searchData.tracks.length === 0 &&
                      searchData.albums.length === 0 &&
                      searchData.artists.length === 0)) && (
                    <div className="py-14 text-center text-xs text-zinc-500">
                      No{' '}
                      {searchScope === 'songs'
                        ? 'songs'
                        : searchScope === 'artists'
                          ? 'artists'
                          : searchScope === 'albums'
                            ? 'albums'
                            : 'results'}{' '}
                      found for &ldquo;{searchData.query}&rdquo;.
                    </div>
                  )}
              </div>
            )}
          </div>
        </div>

        {/* Right Side Panel: Synced Lyrics or Active Queue */}
        {sidePanel !== 'none' && (
          <aside className="w-72 shrink-0 flex-col border-l border-zinc-900 bg-[#070709] hidden lg:flex">
            <div className="flex items-center justify-between border-b border-zinc-900 px-4 py-3">
              <span className="text-xs font-bold uppercase tracking-wider text-zinc-300">
                {sidePanel === 'lyrics' ? 'Lyrics' : 'Play Queue'}
              </span>
              <button
                type="button"
                onClick={() => setSidePanel('none')}
                aria-label="Close side panel"
                className="text-zinc-500 hover:text-white"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {sidePanel === 'queue' ? (
              <div className="flex-1 overflow-y-auto p-3 space-y-1">
                {queue.length === 0 ? (
                  <p className="py-10 text-center text-xs text-zinc-500">Queue is empty.</p>
                ) : (
                  queue.map((t, idx) => {
                    const active = idx === queueIndex;
                    return (
                      <div
                        key={`${t.id}-${idx}`}
                        role="button"
                        tabIndex={0}
                        onClick={() => setQueueIndex(idx)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setQueueIndex(idx);
                          }
                        }}
                        className={`flex w-full cursor-pointer items-center gap-2.5 rounded-lg p-2 text-left transition-colors ${
                          active ? 'bg-zinc-900 text-white' : 'text-zinc-400 hover:bg-zinc-900/50'
                        }`}
                      >
                        <span className="w-4 text-[10px] font-mono text-zinc-500 tabular-nums">
                          {idx + 1}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-medium text-white">{t.title}</div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              const first = t.artists?.[0];
                              handleOpenArtistFromTrackOrName({
                                id: first?.id,
                                name: first?.name || t.artistName,
                                provider: t.provider,
                                avatarUrl: first?.avatar || t.coverUrl,
                              });
                            }}
                            className="block max-w-full truncate text-left text-[11px] text-zinc-500 hover:text-white hover:underline"
                          >
                            {t.artistName}
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            ) : (
              <div className="flex-1 overflow-y-auto p-4">
                {!currentTrack ? (
                  <p className="py-10 text-center text-xs text-zinc-500">
                    Play a track to view synchronized lyrics.
                  </p>
                ) : loadingLyrics ? (
                  <div className="flex items-center justify-center py-12 text-zinc-400">
                    <Loader2 className="h-4 w-4 animate-spin" />
                  </div>
                ) : lyricsData?.instrumental ? (
                  <p className="py-10 text-center text-xs text-zinc-400">
                    Instrumental track — no lyrics.
                  </p>
                ) : parsedSyncedLyrics ? (
                  <div className="space-y-3">
                    {parsedSyncedLyrics.map((line, idx) => {
                      const active = idx === activeLyricIndex;
                      return (
                        <button
                          key={`${line.timeSec}-${idx}`}
                          type="button"
                          onClick={() => {
                            if (audioRef.current) {
                              audioRef.current.currentTime = line.timeSec;
                            }
                          }}
                          className={`block w-full text-left text-xs leading-relaxed transition-colors ${
                            active
                              ? 'font-semibold text-white'
                              : idx < activeLyricIndex
                                ? 'text-zinc-600 hover:text-zinc-400'
                                : 'text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          {line.text}
                        </button>
                      );
                    })}
                  </div>
                ) : lyricsData?.plainLyrics ? (
                  <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed text-zinc-300">
                    {lyricsData.plainLyrics}
                  </pre>
                ) : (
                  <p className="py-10 text-center text-xs text-zinc-500">
                    No lyrics available for this track.
                  </p>
                )}
              </div>
            )}
          </aside>
        )}
      </div>

      {/* Persistent Monochrome Bottom Player Bar */}
      <div className="border-t border-zinc-900 bg-[#08080a] px-5 py-3">
        {playbackError && (
          <div className="mb-2 text-center text-[11px] text-red-400">{playbackError}</div>
        )}

        <div className="grid items-center gap-4 md:grid-cols-[1fr_1.4fr_1fr]">
          {/* Now Playing Metadata */}
          <div className="flex min-w-0 items-center gap-3">
            <div className="h-12 w-12 overflow-hidden rounded border border-zinc-800 bg-zinc-900 shrink-0">
              {currentTrack ? (
                <MonochromeCoverImg
                  src={currentTrack.coverUrl}
                  alt={currentTrack.title}
                  kind="album"
                  iconClassName="h-5 w-5"
                  loading="eager"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-zinc-600">
                  <Disc3 className="h-5 w-5" aria-hidden="true" />
                </div>
              )}
            </div>

            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-semibold text-white">
                {currentTrack ? currentTrack.title : 'Nothing playing'}
              </div>
              <div className="truncate text-[11px] text-zinc-400">
                {currentTrack ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        const first = currentTrack.artists?.[0];
                        handleOpenArtistFromTrackOrName({
                          id: first?.id,
                          name: first?.name || currentTrack.artistName,
                          provider: currentTrack.provider,
                          avatarUrl: first?.avatar || currentTrack.coverUrl,
                        });
                      }}
                      className="text-zinc-300 hover:text-white hover:underline"
                    >
                      {currentTrack.artistName}
                    </button>
                    {` · ${currentTrack.qualityLabel}`}
                  </>
                ) : (
                  'Select a track to stream'
                )}
              </div>
            </div>

            {currentTrack && (
              <div className="flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => handleDownloadTrack(currentTrack)}
                  aria-label={`Download ${currentTrack.title}`}
                  title="Download full song"
                  className="rounded p-1.5 text-zinc-400 transition-colors hover:bg-zinc-900 hover:text-white"
                >
                  {downloadingTrackId === currentTrack.id ? (
                    <Loader2 className="h-4 w-4 animate-spin text-white" aria-hidden="true" />
                  ) : (
                    <Download className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => toggleLikeTrack(currentTrack)}
                  aria-label={isTrackLiked(currentTrack.id) ? 'Unlike track' : 'Like track'}
                  className={`rounded p-1.5 transition-colors ${
                    isTrackLiked(currentTrack.id)
                      ? 'text-white'
                      : 'text-zinc-500 hover:text-zinc-200'
                  }`}
                >
                  <Heart
                    className={`h-4 w-4 ${isTrackLiked(currentTrack.id) ? 'fill-current' : ''}`}
                    aria-hidden="true"
                  />
                </button>
              </div>
            )}
          </div>

          {/* Transport Controls + Scrub Bar */}
          <div className="flex flex-col items-center gap-1.5">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setShuffleOn((s) => !s)}
                aria-label="Toggle shuffle"
                className={`rounded p-1 transition-colors ${
                  shuffleOn ? 'text-white' : 'text-zinc-500 hover:text-zinc-200'
                }`}
              >
                <Shuffle className="h-3.5 w-3.5" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={handlePrevTrack}
                disabled={!currentTrack}
                aria-label="Previous track"
                className="rounded p-1 text-zinc-300 hover:text-white disabled:opacity-30"
              >
                <SkipBack className="h-4 w-4" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={togglePlayPause}
                disabled={!currentTrack}
                aria-label={isPlaying ? 'Pause' : 'Play'}
                className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-white text-black transition-transform hover:scale-105 disabled:opacity-40"
              >
                {isPlaying ? (
                  <Pause className="h-4 w-4 fill-current" aria-hidden="true" />
                ) : (
                  <Play className="h-4 w-4 fill-current ml-0.5" aria-hidden="true" />
                )}
              </button>

              <button
                type="button"
                onClick={handleNextTrack}
                disabled={!currentTrack}
                aria-label="Next track"
                className="rounded p-1 text-zinc-300 hover:text-white disabled:opacity-30"
              >
                <SkipForward className="h-4 w-4" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={() =>
                  setRepeatMode((m) => (m === 'off' ? 'all' : m === 'all' ? 'one' : 'off'))
                }
                aria-label={`Repeat: ${repeatMode}`}
                className={`relative rounded p-1 transition-colors ${
                  repeatMode !== 'off' ? 'text-white' : 'text-zinc-500 hover:text-zinc-200'
                }`}
              >
                <Repeat className="h-3.5 w-3.5" aria-hidden="true" />
                {repeatMode === 'one' && (
                  <span className="absolute -right-0.5 -top-0.5 text-[8px] font-bold text-white">
                    1
                  </span>
                )}
              </button>
            </div>

            <div className="flex w-full items-center gap-2 text-[10px] font-mono text-zinc-400 tabular-nums">
              <span className="w-9 text-right">{formatSeconds(currentTime)}</span>
              <input
                type="range"
                min={0}
                max={Math.max(1, duration)}
                step={0.1}
                value={Math.min(currentTime, Math.max(1, duration))}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  setCurrentTime(next);
                  if (audioRef.current) audioRef.current.currentTime = next;
                }}
                aria-label="Seek track position"
                className="h-1 flex-1 cursor-pointer appearance-none rounded bg-zinc-800 accent-white"
              />
              <span className="w-9">{formatSeconds(duration)}</span>
            </div>
          </div>

          {/* Right: Monochrome Spectrum Visualizer + Volume */}
          <div className="hidden items-center justify-end gap-3 md:flex">
            {showVisualizer && (
              <canvas
                ref={canvasRef}
                width={108}
                height={26}
                aria-label="Audio frequency spectrum visualizer"
                className="rounded border border-zinc-900 bg-black px-1 py-0.5"
              />
            )}

            <button
              type="button"
              onClick={() => setIsMuted((m) => !m)}
              aria-label={isMuted ? 'Unmute' : 'Mute'}
              className="text-zinc-400 hover:text-white"
            >
              {isMuted || volume === 0 ? (
                <VolumeX className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Volume2 className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={isMuted ? 0 : volume}
              onChange={(e) => {
                setVolume(Number(e.target.value));
                if (isMuted) setIsMuted(false);
              }}
              aria-label="Volume"
              className="h-1 w-24 cursor-pointer appearance-none rounded bg-zinc-800 accent-white"
            />
          </div>
        </div>
      </div>
    </div>
  );
}

interface TrackListTableProps {
  tracks: MonochromeTrack[];
  currentTrackId?: string;
  downloadingTrackId?: string | null;
  isPlaying: boolean;
  isTrackLiked: (id: string) => boolean;
  playlists: MonochromePlaylist[];
  onPlay: (track: MonochromeTrack) => void;
  onToggleLike: (track: MonochromeTrack) => void;
  onAddToPlaylist: (playlistId: string, track: MonochromeTrack) => void;
  onDownload: (track: MonochromeTrack) => void;
  onSelectArtist: (artist: {
    id?: string;
    name: string;
    provider?: MonochromeTrack['provider'];
    avatarUrl?: string;
  }) => void;
}

function TrackListTable({
  tracks,
  currentTrackId,
  downloadingTrackId,
  isPlaying,
  isTrackLiked,
  playlists,
  onPlay,
  onToggleLike,
  onAddToPlaylist,
  onDownload,
  onSelectArtist,
}: TrackListTableProps) {
  return (
    <div className="divide-y divide-zinc-900 rounded-xl border border-zinc-900 bg-[#08080a]">
      {tracks.map((track, idx) => {
        const active = track.id === currentTrackId;
        const liked = isTrackLiked(track.id);
        const artistRefs =
          track.artists && track.artists.length > 0
            ? track.artists
            : [{ id: '', name: track.artistName, avatar: track.coverUrl }];

        return (
          <div
            key={`${track.id}-${idx}`}
            onClick={() => onPlay(track)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onPlay(track);
              }
            }}
            className={`group flex cursor-pointer items-center gap-3 px-3.5 py-2.5 transition-colors ${
              active ? 'bg-zinc-900/90' : 'hover:bg-zinc-900/50'
            }`}
          >
            <div className="w-6 text-center font-mono text-[11px] text-zinc-500 tabular-nums shrink-0">
              {active && isPlaying ? (
                <Pause className="mx-auto h-3.5 w-3.5 text-white" aria-hidden="true" />
              ) : (
                idx + 1
              )}
            </div>

            <div className="h-10 w-10 overflow-hidden rounded border border-zinc-800 bg-zinc-900 shrink-0">
              <MonochromeCoverImg
                src={track.coverUrl}
                alt={track.title}
                kind="track"
                iconClassName="h-4 w-4"
              />
            </div>

            <div className="min-w-0 flex-1">
              <div className={`truncate text-xs font-semibold ${active ? 'text-white' : 'text-zinc-100'}`}>
                {track.title}
              </div>
              <div className="truncate text-[11px] text-zinc-400">
                {artistRefs.map((ar, arIdx) => (
                  <span key={`${ar.id || ar.name}-${arIdx}`}>
                    {arIdx > 0 && ', '}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectArtist({
                          id: ar.id,
                          name: ar.name,
                          provider: track.provider,
                          avatarUrl: ar.avatar || track.coverUrl,
                        });
                      }}
                      className="text-zinc-300 hover:text-white hover:underline"
                    >
                      {ar.name}
                    </button>
                  </span>
                ))}
                {` · ${track.albumTitle}`}
              </div>
            </div>

            <span className="hidden text-[10px] font-mono text-zinc-400 sm:inline whitespace-nowrap">
              {track.qualityLabel}
            </span>

            <div
              className="flex items-center gap-1 shrink-0"
              onClick={(e) => e.stopPropagation()}
            >
              {playlists.length > 0 && (
                <select
                  aria-label={`Add ${track.title} to playlist`}
                  value=""
                  onChange={(e) => {
                    if (e.target.value) onAddToPlaylist(e.target.value, track);
                  }}
                  className="h-7 rounded border border-zinc-800 bg-black px-1.5 text-[10px] text-zinc-400 hover:border-zinc-700"
                >
                  <option value="">+ Playlist</option>
                  {playlists.map((pl) => (
                    <option key={pl.id} value={pl.id}>
                      {pl.name}
                    </option>
                  ))}
                </select>
              )}

              <button
                type="button"
                onClick={() => onDownload(track)}
                aria-label={`Download ${track.title}`}
                title="Download full song"
                className="rounded p-1.5 text-zinc-500 transition-colors hover:bg-zinc-800 hover:text-white"
              >
                {downloadingTrackId === track.id ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-white" aria-hidden="true" />
                ) : (
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                )}
              </button>

              <button
                type="button"
                onClick={() => onToggleLike(track)}
                aria-label={liked ? 'Unlike' : 'Like'}
                className={`rounded p-1.5 ${
                  liked ? 'text-white' : 'text-zinc-500 hover:text-zinc-200'
                }`}
              >
                <Heart className={`h-3.5 w-3.5 ${liked ? 'fill-current' : ''}`} aria-hidden="true" />
              </button>
            </div>

            <span className="w-10 text-right font-mono text-[11px] text-zinc-500 tabular-nums shrink-0">
              {formatSeconds(track.duration)}
            </span>
          </div>
        );
      })}
    </div>
  );
}
