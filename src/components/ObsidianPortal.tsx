import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  ExternalLink,
  Gamepad2,
  Heart,
  Library,
  Loader2,
  Maximize2,
  Minimize2,
  Play,
  Plus,
  RotateCw,
  Search,
  Settings,
  Shuffle,
  Store,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { ObsidianCatalogResponse, ObsidianGame } from '../types';

interface ObsidianPortalProps {
  onOpenInProxyBrowser?: (url: string) => void;
  isPopout?: boolean;
}

interface ObsidianTheme {
  id: string;
  name: string;
  primary: string;
  surface: string;
  card: string;
}

interface ObsidianStorageState {
  installed: string[];
  favorites: string[];
  playtimeMinutes: Record<string, number>;
  themeId: string;
  cardStyle: 'default' | 'compact';
  tabCloak: string;
}

const OBSIDIAN_STORAGE_KEY = 'obsidian_portal_state_v1';

const OBSIDIAN_THEMES: ObsidianTheme[] = [
  { id: 'obsidian-dark', name: 'Dark', primary: '#e4e4e7', surface: '#0c0c0f', card: '#141418' },
  { id: 'valve', name: 'Valve', primary: '#1a9fff', surface: '#0b1016', card: '#121923' },
  { id: 'turtle', name: 'Turtle', primary: '#028746', surface: '#0a100d', card: '#111915' },
  { id: 'nord', name: 'Nord', primary: '#88c0d0', surface: '#141820', card: '#1c222d' },
  { id: 'fractal', name: 'Fractal', primary: '#f971e4', surface: '#110b14', card: '#1a121f' },
  { id: 'molten', name: 'Molten', primary: '#ff6868', surface: '#130b0c', card: '#1c1113' },
  { id: 'metallic', name: 'Metallic', primary: '#2a7152', surface: '#0b100e', card: '#131a17' },
  { id: 'mocha', name: 'Catppuccin Mocha', primary: '#89b4fa', surface: '#11111b', card: '#181825' },
  { id: 'sunset', name: 'Sunset', primary: '#ff7e5f', surface: '#140e0c', card: '#1d1513' },
  { id: 'oled', name: 'OLED', primary: '#ffffff', surface: '#000000', card: '#0a0a0c' },
  { id: 'tophat', name: 'Top Hat', primary: '#ff5861', surface: '#110c0d', card: '#191214' },
];

const TAB_CLOAK_PRESETS: Array<{ id: string; label: string; title: string }> = [
  { id: 'none', label: 'Off (Default)', title: '' },
  { id: 'drive', label: 'Google Drive', title: 'My Drive - Google Drive' },
  { id: 'docs', label: 'Google Docs', title: 'Untitled document - Google Docs' },
  { id: 'classroom', label: 'Google Classroom', title: 'Home - Classroom' },
  { id: 'khan', label: 'Khan Academy', title: 'Dashboard | Khan Academy' },
];

const ASPECT_OPTIONS: Array<{ id: string; label: string; className: string }> = [
  { id: 'fill', label: 'Fill', className: 'h-full w-full' },
  { id: '16/9', label: '16:9', className: 'aspect-video max-h-full max-w-full w-full' },
  { id: '4/3', label: '4:3', className: 'aspect-[4/3] max-h-full max-w-full h-full' },
  { id: '1/1', label: '1:1', className: 'aspect-square max-h-full max-w-full h-full' },
];

function readObsidianState(): ObsidianStorageState {
  const fallback: ObsidianStorageState = {
    installed: [],
    favorites: [],
    playtimeMinutes: {},
    themeId: 'valve',
    cardStyle: 'default',
    tabCloak: 'none',
  };
  try {
    const raw = window.localStorage.getItem(OBSIDIAN_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<ObsidianStorageState>;
    return {
      installed: Array.isArray(parsed.installed)
        ? parsed.installed.filter((id): id is string => typeof id === 'string')
        : [],
      favorites: Array.isArray(parsed.favorites)
        ? parsed.favorites.filter((id): id is string => typeof id === 'string')
        : [],
      playtimeMinutes:
        parsed.playtimeMinutes && typeof parsed.playtimeMinutes === 'object'
          ? parsed.playtimeMinutes
          : {},
      themeId: typeof parsed.themeId === 'string' ? parsed.themeId : 'valve',
      cardStyle: parsed.cardStyle === 'compact' ? 'compact' : 'default',
      tabCloak: typeof parsed.tabCloak === 'string' ? parsed.tabCloak : 'none',
    };
  } catch {
    return fallback;
  }
}

function formatPlaytime(minutes: number): string {
  if (!minutes || minutes <= 0) return '0m';
  if (minutes < 60) return `${minutes}m`;
  const hrs = Math.floor(minutes / 60);
  const rem = minutes % 60;
  return rem > 0 ? `${hrs}h ${rem}m` : `${hrs}h`;
}

export function ObsidianPortal({ onOpenInProxyBrowser, isPopout = false }: ObsidianPortalProps) {
  const [catalog, setCatalog] = useState<ObsidianCatalogResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [view, setView] = useState<'store' | 'library' | 'settings'>('store');
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'ALL' | 'HTML' | 'Flash' | 'Emulation'>('ALL');
  const [selectedTag, setSelectedTag] = useState<string>('ALL');
  const [libraryFilter, setLibraryFilter] = useState<'all' | 'favorites'>('all');

  const [carouselIdx, setCarouselIdx] = useState(0);
  const [detailGame, setDetailGame] = useState<ObsidianGame | null>(null);
  const [runningGame, setRunningGame] = useState<ObsidianGame | null>(null);
  const [aspectId, setAspectId] = useState<string>('fill');
  const [frameKey, setFrameKey] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const [storageState, setStorageState] = useState<ObsidianStorageState>(() => readObsidianState());
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const [downloadedGameId, setDownloadedGameId] = useState<string | null>(null);

  const playerShellRef = useRef<HTMLDivElement | null>(null);
  const originalTitleRef = useRef<string>(typeof document !== 'undefined' ? document.title : '');

  const activeTheme = useMemo(
    () => OBSIDIAN_THEMES.find((t) => t.id === storageState.themeId) ?? OBSIDIAN_THEMES[1]!,
    [storageState.themeId],
  );

  // Persist user library, favorites, playtime, and preferences
  useEffect(() => {
    try {
      window.localStorage.setItem(OBSIDIAN_STORAGE_KEY, JSON.stringify(storageState));
    } catch {
      // ignore storage quota errors
    }
  }, [storageState]);

  // Apply tab cloak title cleanly while active
  useEffect(() => {
    const preset = TAB_CLOAK_PRESETS.find((c) => c.id === storageState.tabCloak);
    if (preset && preset.title) {
      document.title = preset.title;
    } else if (originalTitleRef.current) {
      document.title = originalTitleRef.current;
    }
    return () => {
      if (originalTitleRef.current) {
        document.title = originalTitleRef.current;
      }
    };
  }, [storageState.tabCloak]);

  // Fetch real catalog from /api/obsidian/catalog
  async function loadCatalog() {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch('/api/obsidian/catalog');
      const data = (await res.json()) as ObsidianCatalogResponse & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || `Failed to load Obsidian catalog (HTTP ${res.status})`);
      }
      setCatalog(data);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to fetch Obsidian catalog.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadCatalog();
  }, []);

  // Track playtime while a game is actively open
  useEffect(() => {
    if (!runningGame) return;
    const gameId = runningGame.id;
    const interval = window.setInterval(() => {
      setStorageState((prev) => ({
        ...prev,
        playtimeMinutes: {
          ...prev.playtimeMinutes,
          [gameId]: (prev.playtimeMinutes[gameId] ?? 0) + 1,
        },
      }));
    }, 60_000);
    return () => window.clearInterval(interval);
  }, [runningGame]);

  const games = catalog?.games ?? [];

  const carouselGames = useMemo(() => {
    if (!catalog) return [];
    const byId = new Map(catalog.games.map((g) => [g.id, g]));
    const resolved = catalog.carouselIds
      .map((id) => byId.get(id))
      .filter((g): g is ObsidianGame => Boolean(g));
    return resolved.length > 0 ? resolved : catalog.games.slice(0, 6);
  }, [catalog]);

  const featuredGames = useMemo(() => {
    if (!catalog) return [];
    const byId = new Map(catalog.games.map((g) => [g.id, g]));
    const resolved = catalog.featuredIds
      .map((id) => byId.get(id))
      .filter((g): g is ObsidianGame => Boolean(g));
    return resolved.length > 0 ? resolved : catalog.games.slice(0, 10);
  }, [catalog]);

  const topTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const g of games) {
      for (const tag of g.tags) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 18)
      .map(([tag]) => tag);
  }, [games]);

  const filteredStoreGames = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return games.filter((g) => {
      if (typeFilter !== 'ALL' && g.type !== typeFilter) return false;
      if (selectedTag !== 'ALL' && !g.tags.includes(selectedTag)) return false;
      if (q) {
        const hay = `${g.title} ${g.developer} ${g.tags.join(' ')} ${g.description}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [games, searchQuery, typeFilter, selectedTag]);

  const libraryGames = useMemo(() => {
    const installedSet = new Set(storageState.installed);
    const favSet = new Set(storageState.favorites);
    const q = searchQuery.trim().toLowerCase();
    return games.filter((g) => {
      if (!installedSet.has(g.id)) return false;
      if (libraryFilter === 'favorites' && !favSet.has(g.id)) return false;
      if (q) {
        const hay = `${g.title} ${g.developer} ${g.tags.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [games, storageState.installed, storageState.favorites, libraryFilter, searchQuery]);

  function isInstalled(id: string): boolean {
    return storageState.installed.includes(id);
  }

  function isFavorite(id: string): boolean {
    return storageState.favorites.includes(id);
  }

  function toggleInstall(id: string) {
    setStorageState((prev) => {
      const exists = prev.installed.includes(id);
      return {
        ...prev,
        installed: exists ? prev.installed.filter((x) => x !== id) : [...prev.installed, id],
        favorites: exists ? prev.favorites.filter((x) => x !== id) : prev.favorites,
      };
    });
  }

  function toggleFavorite(id: string) {
    setStorageState((prev) => {
      const exists = prev.favorites.includes(id);
      const installed = prev.installed.includes(id) ? prev.installed : [...prev.installed, id];
      return {
        ...prev,
        installed,
        favorites: exists ? prev.favorites.filter((x) => x !== id) : [...prev.favorites, id],
      };
    });
  }

  function launchGame(game: ObsidianGame) {
    // Auto-add to library on play, matching Obsidian's Steam-like UX
    setStorageState((prev) => ({
      ...prev,
      installed: prev.installed.includes(game.id) ? prev.installed : [...prev.installed, game.id],
    }));
    setDetailGame(null);
    setRunningGame(game);
    setFrameKey((k) => k + 1);
  }

  function escapeHtmlText(raw: string): string {
    return raw
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function handleDownloadGame(game: ObsidianGame) {
    let safeLaunchUrl: string;
    try {
      const parsed = new URL(game.launchUrl);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return;
      safeLaunchUrl = parsed.toString();
    } catch {
      return;
    }

    const safeFileBase =
      game.title
        .replace(/[\r\n\t\0]/g, ' ')
        .replace(/[<>:"/\\|?*]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 90) || 'obsidian-game';

    const escTitle = escapeHtmlText(game.title);
    const escDev = escapeHtmlText(game.developer);
    const escType = escapeHtmlText(game.type);
    const escUrl = escapeHtmlText(safeLaunchUrl);

    const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escTitle}</title>
  <style>
    html, body { margin: 0; padding: 0; width: 100%; height: 100%; background: #000; overflow: hidden; font-family: system-ui, -apple-system, sans-serif; }
    iframe { width: 100%; height: 100%; border: 0; display: block; background: #000; }
    .bar { position: fixed; top: 10px; right: 10px; z-index: 9999; display: flex; gap: 6px; opacity: 0.22; transition: opacity 0.18s ease; }
    .bar:hover { opacity: 1; }
    .btn { background: rgba(18, 18, 22, 0.92); color: #f4f4f5; border: 1px solid rgba(255,255,255,0.18); border-radius: 6px; padding: 5px 10px; font-size: 12px; font-weight: 600; cursor: pointer; text-decoration: none; }
    .btn:hover { background: #27272a; }
  </style>
</head>
<body>
  <!-- ${escTitle} · ${escDev} · ${escType} -->
  <div class="bar">
    <button class="btn" type="button" onclick="document.getElementById('game-frame').src='${escUrl}'">Reload</button>
    <button class="btn" type="button" onclick="document.documentElement.requestFullscreen && document.documentElement.requestFullscreen()">Fullscreen</button>
    <a class="btn" href="${escUrl}" target="_blank" rel="noopener noreferrer">Direct Link</a>
  </div>
  <iframe id="game-frame" src="${escUrl}" title="${escTitle}" allow="autoplay; fullscreen; gamepad; pointer-lock" allowfullscreen></iframe>
</body>
</html>
`;

    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const objectUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objectUrl;
    a.download = `${safeFileBase}.html`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);

    setDownloadedGameId(game.id);
    window.setTimeout(() => {
      setDownloadedGameId((prev) => (prev === game.id ? null : prev));
    }, 1500);
  }

  function handleRandomGame() {
    if (games.length === 0) return;
    const pick = games[Math.floor(Math.random() * games.length)]!;
    setDetailGame(pick);
  }

  async function toggleFullscreen() {
    const el = playerShellRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        setIsFullscreen(false);
      } else {
        await el.requestFullscreen();
        setIsFullscreen(true);
      }
    } catch {
      setIsFullscreen((v) => !v);
    }
  }

  function handleExportBackup() {
    const blob = new Blob([JSON.stringify(storageState, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `obsidian-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function handleImportBackup(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || '{}')) as Partial<ObsidianStorageState>;
        if (!Array.isArray(parsed.installed)) {
          setImportNotice('Invalid Obsidian backup file.');
          return;
        }
        setStorageState((prev) => ({
          ...prev,
          installed: parsed.installed!.filter((x): x is string => typeof x === 'string'),
          favorites: Array.isArray(parsed.favorites)
            ? parsed.favorites.filter((x): x is string => typeof x === 'string')
            : prev.favorites,
          playtimeMinutes:
            parsed.playtimeMinutes && typeof parsed.playtimeMinutes === 'object'
              ? parsed.playtimeMinutes
              : prev.playtimeMinutes,
        }));
        setImportNotice('Restored Obsidian library backup.');
      } catch {
        setImportNotice('Could not parse backup JSON file.');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  }

  const currentHero = carouselGames[carouselIdx % Math.max(1, carouselGames.length)] ?? null;
  const activeAspectClass =
    ASPECT_OPTIONS.find((a) => a.id === aspectId)?.className ?? 'h-full w-full';

  return (
    <div
      className={`flex flex-col overflow-hidden text-zinc-100 ${
        isPopout
          ? 'min-h-screen rounded-none border-0'
          : 'min-h-[76vh] rounded-xl border border-zinc-800'
      }`}
      style={{ backgroundColor: activeTheme.surface }}
    >
      {/* Obsidian Top Navigation Bar */}
      <div
        className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-800/80 px-5 py-3.5"
        style={{ backgroundColor: activeTheme.card }}
      >
        <div className="flex items-center gap-6">
          <div className="flex items-center gap-2.5">
            <div
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-700/80 text-zinc-950 font-bold"
              style={{ backgroundColor: activeTheme.primary }}
            >
              <Gamepad2 className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <div className="font-display text-sm font-bold tracking-tight text-white">
                Obsidian
              </div>
              <div className="text-[11px] text-zinc-400">
                titaniumnetwork-dev/Obsidian · {games.length.toLocaleString()} titles
              </div>
            </div>
          </div>

          <nav aria-label="Obsidian sections" className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                setView('store');
                setRunningGame(null);
              }}
              className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                view === 'store' && !runningGame
                  ? 'bg-zinc-800 text-white'
                  : 'text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-100'
              }`}
            >
              <Store className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Store</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setView('library');
                setRunningGame(null);
              }}
              className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                view === 'library' && !runningGame
                  ? 'bg-zinc-800 text-white'
                  : 'text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-100'
              }`}
            >
              <Library className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="tabular-nums">Library ({storageState.installed.length})</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setView('settings');
                setRunningGame(null);
              }}
              className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                view === 'settings' && !runningGame
                  ? 'bg-zinc-800 text-white'
                  : 'text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-100'
              }`}
            >
              <Settings className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Settings</span>
            </button>
          </nav>
        </div>

        <div className="flex items-center gap-2.5">
          {view !== 'settings' && !runningGame && (
            <div className="relative w-64">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500"
                aria-hidden="true"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search games, studios, tags..."
                aria-label="Search Obsidian games"
                className="h-9 w-full rounded-lg border border-zinc-700/80 bg-zinc-900/90 pl-9 pr-8 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-500 focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={handleRandomGame}
            disabled={games.length === 0}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-zinc-700/80 bg-zinc-900 px-3 text-xs font-semibold text-zinc-200 transition-colors hover:bg-zinc-800 disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            <Shuffle className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Random</span>
          </button>

          {!isPopout && (
            <a
              href="/?popout=obsidian"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-zinc-700/80 bg-zinc-900 px-3 text-xs font-semibold text-zinc-200 transition-colors hover:bg-zinc-800 whitespace-nowrap shrink-0"
              title="Pop out Obsidian into its own browser tab"
            >
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Pop Out</span>
            </a>
          )}
        </div>
      </div>

      {/* Active Game Runner Theater */}
      {runningGame ? (
        <div
          ref={playerShellRef}
          className="flex flex-1 flex-col bg-black"
        >
          <div
            className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 px-4 py-2.5"
            style={{ backgroundColor: activeTheme.card }}
          >
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setRunningGame(null)}
                className="inline-flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs font-semibold text-zinc-200 hover:bg-zinc-800 whitespace-nowrap shrink-0"
              >
                <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Back</span>
              </button>
              <div className="min-w-0">
                <div className="truncate text-xs font-bold text-white">{runningGame.title}</div>
                <div className="truncate text-[11px] text-zinc-400">
                  {runningGame.developer} · {runningGame.type} · Playtime{' '}
                  {formatPlaytime(storageState.playtimeMinutes[runningGame.id] ?? 0)}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <div className="inline-flex items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900 p-0.5">
                {ASPECT_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setAspectId(opt.id)}
                    className={`rounded px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                      aspectId === opt.id
                        ? 'bg-zinc-700 text-white'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {onOpenInProxyBrowser && (
                <button
                  type="button"
                  onClick={() => onOpenInProxyBrowser(runningGame.launchUrl)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800 whitespace-nowrap shrink-0"
                >
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Open in Proxy Browser</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => handleDownloadGame(runningGame)}
                title="Download standalone HTML launcher"
                aria-label={`Download ${runningGame.title}`}
                className="inline-flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800 whitespace-nowrap shrink-0"
              >
                {downloadedGameId === runningGame.id ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                    <span>Saved</span>
                  </>
                ) : (
                  <>
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Download</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => setFrameKey((k) => k + 1)}
                title="Reload game"
                aria-label="Reload game"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-zinc-700 bg-zinc-900 text-zinc-200 hover:bg-zinc-800"
              >
                <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={() => void toggleFullscreen()}
                title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
                aria-label={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
                className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-zinc-700 bg-zinc-900 text-zinc-200 hover:bg-zinc-800"
              >
                {isFullscreen ? (
                  <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>

          <div className="flex flex-1 items-center justify-center bg-black p-2 min-h-[540px]">
            <iframe
              key={`${runningGame.id}-${frameKey}`}
              src={runningGame.launchUrl}
              title={`Obsidian Game: ${runningGame.title}`}
              allow="autoplay; fullscreen; gamepad; pointer-lock"
              className={`${activeAspectClass} rounded border border-zinc-900 bg-black`}
            />
          </div>
        </div>
      ) : loading ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 py-24 text-zinc-400">
          <Loader2 className="h-7 w-7 animate-spin" style={{ color: activeTheme.primary }} />
          <p className="text-sm font-medium text-zinc-300">Loading Obsidian catalog...</p>
        </div>
      ) : loadError ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-24 text-center">
          <p className="text-sm font-medium text-red-400">{loadError}</p>
          <button
            type="button"
            onClick={() => void loadCatalog()}
            className="inline-flex items-center gap-2 rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-2 text-xs font-semibold text-white hover:bg-zinc-800"
          >
            <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Retry Catalog Load</span>
          </button>
        </div>
      ) : view === 'settings' ? (
        <div className="flex-1 overflow-y-auto p-6">
          <div className="mx-auto max-w-3xl space-y-6">
            <div>
              <h2 className="font-display text-lg font-bold text-white">Obsidian Preferences</h2>
              <p className="mt-1 text-xs text-zinc-400">
                Themes, card layout, tab cloaking, and local save backup stored in this browser.
              </p>
            </div>

            <div
              className="rounded-xl border border-zinc-800 p-5"
              style={{ backgroundColor: activeTheme.card }}
            >
              <div className="text-xs font-semibold text-zinc-200">Color Theme</div>
              <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                {OBSIDIAN_THEMES.map((theme) => {
                  const selected = theme.id === storageState.themeId;
                  return (
                    <button
                      key={theme.id}
                      type="button"
                      onClick={() =>
                        setStorageState((prev) => ({ ...prev, themeId: theme.id }))
                      }
                      className={`flex items-center gap-2.5 rounded-lg border px-3 py-2 text-left text-xs font-medium transition-colors ${
                        selected
                          ? 'border-zinc-400 bg-zinc-800 text-white'
                          : 'border-zinc-800 bg-zinc-900/70 text-zinc-300 hover:border-zinc-700'
                      }`}
                    >
                      <span
                        className="h-3.5 w-3.5 rounded-sm border border-white/20 shrink-0"
                        style={{ backgroundColor: theme.primary }}
                      />
                      <span className="truncate">{theme.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div
              className="grid gap-4 rounded-xl border border-zinc-800 p-5 sm:grid-cols-2"
              style={{ backgroundColor: activeTheme.card }}
            >
              <div>
                <div className="text-xs font-semibold text-zinc-200">Card Aspect Style</div>
                <div className="mt-2.5 flex items-center gap-2">
                  {(['default', 'compact'] as const).map((style) => (
                    <button
                      key={style}
                      type="button"
                      onClick={() =>
                        setStorageState((prev) => ({ ...prev, cardStyle: style }))
                      }
                      className={`rounded-lg border px-3.5 py-2 text-xs font-semibold capitalize transition-colors ${
                        storageState.cardStyle === style
                          ? 'border-zinc-400 bg-zinc-800 text-white'
                          : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {style === 'default' ? 'Poster (2:3)' : 'Compact (1:1)'}
                    </button>
                  ))}
                </div>
              </div>

              <label className="block">
                <span className="block text-xs font-semibold text-zinc-200">Tab Cloak</span>
                <select
                  value={storageState.tabCloak}
                  onChange={(e) =>
                    setStorageState((prev) => ({ ...prev, tabCloak: e.target.value }))
                  }
                  className="mt-2.5 h-9 w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 text-xs text-zinc-100 focus:border-zinc-500 focus:outline-none"
                >
                  {TAB_CLOAK_PRESETS.map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div
              className="rounded-xl border border-zinc-800 p-5"
              style={{ backgroundColor: activeTheme.card }}
            >
              <div className="text-xs font-semibold text-zinc-200">Library &amp; Playtime Backup</div>
              <p className="mt-1 text-xs text-zinc-400">
                Export or restore your Obsidian installed titles, favorites, and playtime minutes.
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={handleExportBackup}
                  className="inline-flex items-center gap-2 rounded-lg border border-zinc-700 bg-zinc-900 px-3.5 py-2 text-xs font-semibold text-zinc-100 hover:bg-zinc-800"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Export JSON Backup</span>
                </button>
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-zinc-700 bg-zinc-900 px-3.5 py-2 text-xs font-semibold text-zinc-100 hover:bg-zinc-800">
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Import JSON Backup</span>
                  <input
                    type="file"
                    accept="application/json"
                    onChange={handleImportBackup}
                    className="hidden"
                  />
                </label>
                {importNotice && (
                  <span className="text-xs font-medium text-emerald-400">{importNotice}</span>
                )}
              </div>
            </div>
          </div>
        </div>
      ) : view === 'library' ? (
        <div className="flex-1 overflow-y-auto p-6">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-800/80 pb-4">
            <div>
              <h2 className="font-display text-lg font-bold text-white">Your Obsidian Library</h2>
              <p className="mt-0.5 text-xs text-zinc-400 tabular-nums">
                {storageState.installed.length} saved titles · {storageState.favorites.length}{' '}
                favorites
              </p>
            </div>
            <div className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 p-1">
              <button
                type="button"
                onClick={() => setLibraryFilter('all')}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                  libraryFilter === 'all'
                    ? 'bg-zinc-800 text-white'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                All Installed
              </button>
              <button
                type="button"
                onClick={() => setLibraryFilter('favorites')}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                  libraryFilter === 'favorites'
                    ? 'bg-zinc-800 text-white'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                Favorites
              </button>
            </div>
          </div>

          {libraryGames.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 text-center">
              <Library className="h-9 w-9 text-zinc-600" aria-hidden="true" />
              <p className="mt-3 text-sm font-semibold text-zinc-200">
                {storageState.installed.length === 0
                  ? 'Your library is empty'
                  : 'No library games match your filter'}
              </p>
              <p className="mt-1 text-xs text-zinc-400">
                Browse the Obsidian Store and click any game to launch or add it to your library.
              </p>
              <button
                type="button"
                onClick={() => setView('store')}
                className="mt-4 rounded-lg px-4 py-2 text-xs font-semibold text-zinc-950"
                style={{ backgroundColor: activeTheme.primary }}
              >
                Browse Obsidian Store
              </button>
            </div>
          ) : (
            <div
              className={`mt-5 grid gap-4 ${
                storageState.cardStyle === 'compact'
                  ? 'grid-cols-2 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6'
                  : 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6'
              }`}
            >
              {libraryGames.map((game) => {
                const mins = storageState.playtimeMinutes[game.id] ?? 0;
                const fav = isFavorite(game.id);
                return (
                  <div
                    key={game.id}
                    className="group relative flex flex-col overflow-hidden rounded-xl border border-zinc-800/90 transition-colors hover:border-zinc-600"
                    style={{ backgroundColor: activeTheme.card }}
                  >
                    <button
                      type="button"
                      onClick={() => launchGame(game)}
                      className={`relative w-full overflow-hidden bg-zinc-900 ${
                        storageState.cardStyle === 'compact' ? 'aspect-square' : 'aspect-[2/3]'
                      }`}
                    >
                      <img
                        src={game.coverUrl}
                        alt={game.title}
                        loading="lazy"
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                      />
                      <div className="absolute inset-0 flex items-end bg-gradient-to-t from-black/85 via-black/15 to-transparent p-3 opacity-90">
                        <div className="w-full text-left">
                          <div className="truncate text-xs font-bold text-white">{game.title}</div>
                          <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-zinc-300 tabular-nums">
                            <Clock className="h-3 w-3" aria-hidden="true" />
                            <span>{formatPlaytime(mins)}</span>
                          </div>
                        </div>
                      </div>
                    </button>

                    <div className="flex items-center justify-between border-t border-zinc-800/80 px-2.5 py-2">
                      <button
                        type="button"
                        onClick={() => launchGame(game)}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-white hover:opacity-80"
                      >
                        <Play className="h-3 w-3" aria-hidden="true" />
                        <span>Play</span>
                      </button>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleDownloadGame(game)}
                          aria-label={`Download ${game.title}`}
                          title="Download HTML game launcher"
                          className="rounded p-1 text-zinc-500 transition-colors hover:text-white"
                        >
                          {downloadedGameId === game.id ? (
                            <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                          ) : (
                            <Download className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleFavorite(game.id)}
                          aria-label={fav ? 'Remove from favorites' : 'Add to favorites'}
                          className={`rounded p-1 transition-colors ${
                            fav ? 'text-rose-400' : 'text-zinc-500 hover:text-zinc-200'
                          }`}
                        >
                          <Heart className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleInstall(game.id)}
                          aria-label={`Remove ${game.title} from library`}
                          className="rounded p-1 text-zinc-500 hover:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        /* Store View */
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* Featured Spotlight Carousel */}
          {!searchQuery && typeFilter === 'ALL' && selectedTag === 'ALL' && currentHero && (
            <div
              className="relative overflow-hidden rounded-xl border border-zinc-800"
              style={{ backgroundColor: activeTheme.card }}
            >
              <div className="grid gap-6 p-5 md:grid-cols-[240px_1fr] md:items-center">
                <div className="relative mx-auto aspect-[2/3] w-44 overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900 md:w-full">
                  <img
                    src={currentHero.coverUrl}
                    alt={currentHero.title}
                    className="h-full w-full object-cover"
                  />
                </div>

                <div className="min-w-0 space-y-3">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                    <span className="font-semibold" style={{ color: activeTheme.primary }}>
                      Featured Spotlight
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{currentHero.type}</span>
                    <span aria-hidden="true">·</span>
                    <span>{currentHero.developer}</span>
                    {currentHero.version && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">{currentHero.version}</span>
                      </>
                    )}
                  </div>

                  <h2 className="font-display text-2xl font-bold tracking-tight text-white">
                    {currentHero.title}
                  </h2>

                  <p className="line-clamp-3 text-xs leading-relaxed text-zinc-300">
                    {currentHero.description || 'Playable full title on Obsidian.'}
                  </p>

                  {currentHero.tags.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-400">
                      {currentHero.tags.slice(0, 6).map((tag, i) => (
                        <span key={tag}>
                          {i > 0 && <span className="mr-1.5 text-zinc-600">·</span>}
                          <button
                            type="button"
                            onClick={() => setSelectedTag(tag)}
                            className="hover:text-white"
                          >
                            {tag}
                          </button>
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2.5 pt-2">
                    <button
                      type="button"
                      onClick={() => launchGame(currentHero)}
                      className="inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-bold text-zinc-950 transition-opacity hover:opacity-90 whitespace-nowrap"
                      style={{ backgroundColor: activeTheme.primary }}
                    >
                      <Play className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Play Now</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleInstall(currentHero.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3.5 py-2 text-xs font-semibold text-zinc-200 hover:bg-zinc-800 whitespace-nowrap"
                    >
                      {isInstalled(currentHero.id) ? (
                        <>
                          <Library className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>In Library</span>
                        </>
                      ) : (
                        <>
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Add to Library</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDownloadGame(currentHero)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3.5 py-2 text-xs font-semibold text-zinc-200 hover:bg-zinc-800 whitespace-nowrap"
                    >
                      {downloadedGameId === currentHero.id ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                          <span>Downloaded</span>
                        </>
                      ) : (
                        <>
                          <Download className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Download</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setDetailGame(currentHero)}
                      className="rounded-lg border border-zinc-800 bg-zinc-900/70 px-3.5 py-2 text-xs font-medium text-zinc-300 hover:text-white whitespace-nowrap"
                    >
                      Details
                    </button>

                    <div className="ml-auto flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setCarouselIdx(
                            (idx) =>
                              (idx - 1 + carouselGames.length) % Math.max(1, carouselGames.length),
                          )
                        }
                        aria-label="Previous featured game"
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-700 bg-zinc-900 text-zinc-300 hover:text-white"
                      >
                        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setCarouselIdx((idx) => (idx + 1) % Math.max(1, carouselGames.length))
                        }
                        aria-label="Next featured game"
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-700 bg-zinc-900 text-zinc-300 hover:text-white"
                      >
                        <ChevronRight className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Type + Tag Filters */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {(['ALL', 'HTML', 'Flash', 'Emulation'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTypeFilter(t)}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                    typeFilter === t
                      ? 'border-zinc-500 bg-zinc-800 text-white'
                      : 'border-zinc-800 bg-zinc-900/80 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {t === 'ALL' ? `All Formats (${games.length})` : t}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <label className="flex items-center gap-2 text-xs text-zinc-400">
                <span>Tag</span>
                <select
                  value={selectedTag}
                  onChange={(e) => setSelectedTag(e.target.value)}
                  className="h-8 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 text-xs text-zinc-100 focus:border-zinc-600 focus:outline-none"
                >
                  <option value="ALL">All Tags</option>
                  {topTags.map((tag) => (
                    <option key={tag} value={tag}>
                      {tag}
                    </option>
                  ))}
                </select>
              </label>
              <span className="text-xs text-zinc-500 tabular-nums">
                {filteredStoreGames.length} shown
              </span>
            </div>
          </div>

          {/* Curated Featured Row when unfiltered */}
          {!searchQuery && typeFilter === 'ALL' && selectedTag === 'ALL' && featuredGames.length > 0 && (
            <div>
              <h3 className="mb-3 font-display text-sm font-bold text-white">
                Popular on Obsidian
              </h3>
              <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 md:grid-cols-5 lg:grid-cols-6">
                {featuredGames.slice(0, 6).map((game) => (
                  <div
                    key={`feat-${game.id}`}
                    role="button"
                    tabIndex={0}
                    onClick={() => setDetailGame(game)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setDetailGame(game);
                      }
                    }}
                    className="group relative flex cursor-pointer flex-col overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900 text-left transition-colors hover:border-zinc-500"
                  >
                    <div
                      className={`overflow-hidden ${
                        storageState.cardStyle === 'compact' ? 'aspect-square' : 'aspect-[2/3]'
                      }`}
                    >
                      <img
                        src={game.coverUrl}
                        alt={game.title}
                        loading="lazy"
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2 p-2.5">
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-semibold text-white">{game.title}</div>
                        <div className="mt-0.5 truncate text-[11px] text-zinc-400">
                          {game.developer} · {game.type}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDownloadGame(game);
                        }}
                        aria-label={`Download ${game.title}`}
                        title="Download HTML game file"
                        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-zinc-700/80 bg-zinc-800/80 text-zinc-300 transition-colors hover:border-zinc-500 hover:bg-zinc-700 hover:text-white"
                      >
                        {downloadedGameId === game.id ? (
                          <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                        ) : (
                          <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Full Catalog Grid */}
          <div>
            <h3 className="mb-3 font-display text-sm font-bold text-white">
              {searchQuery || typeFilter !== 'ALL' || selectedTag !== 'ALL'
                ? 'Matching Titles'
                : 'Complete Catalog'}
            </h3>
            {filteredStoreGames.length === 0 ? (
              <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 py-14 text-center text-xs text-zinc-400">
                No Obsidian games matched that filter.
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 md:grid-cols-5 lg:grid-cols-6">
                {filteredStoreGames.map((game) => {
                  const saved = isInstalled(game.id);
                  return (
                    <div
                      key={game.id}
                      onClick={() => setDetailGame(game)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setDetailGame(game);
                        }
                      }}
                      className="group cursor-pointer overflow-hidden rounded-xl border border-zinc-800/90 transition-colors hover:border-zinc-500"
                      style={{ backgroundColor: activeTheme.card }}
                    >
                      <div
                        className={`relative overflow-hidden bg-zinc-900 ${
                          storageState.cardStyle === 'compact' ? 'aspect-square' : 'aspect-[2/3]'
                        }`}
                      >
                        <img
                          src={game.coverUrl}
                          alt={game.title}
                          loading="lazy"
                          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                        />
                        {saved && (
                          <div className="absolute right-2 top-2 rounded bg-black/80 px-1.5 py-0.5 text-[10px] font-semibold text-zinc-100">
                            Saved
                          </div>
                        )}
                      </div>
                      <div className="flex items-center justify-between gap-2 p-2.5">
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-semibold text-white">
                            {game.title}
                          </div>
                          <div className="mt-0.5 truncate text-[11px] text-zinc-400">
                            {game.developer} · {game.type}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDownloadGame(game);
                          }}
                          aria-label={`Download ${game.title}`}
                          title="Download HTML game file"
                          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-zinc-700/80 bg-zinc-900/90 text-zinc-300 transition-colors hover:border-zinc-500 hover:bg-zinc-800 hover:text-white"
                        >
                          {downloadedGameId === game.id ? (
                            <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                          ) : (
                            <Download className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Game Detail Modal */}
      {detailGame && !runningGame && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={detailGame.title}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          onClick={() => setDetailGame(null)}
        >
          <div
            className="w-full max-w-2xl overflow-hidden rounded-xl border border-zinc-700 text-zinc-100 shadow-2xl"
            style={{ backgroundColor: activeTheme.card }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="grid gap-5 p-6 sm:grid-cols-[180px_1fr]">
              <div className="aspect-[2/3] overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900">
                <img
                  src={detailGame.coverUrl}
                  alt={detailGame.title}
                  className="h-full w-full object-cover"
                />
              </div>

              <div className="flex flex-col justify-between gap-4 min-w-0">
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="font-display text-xl font-bold text-white">
                        {detailGame.title}
                      </h3>
                      <div className="mt-1 text-xs text-zinc-400">
                        {detailGame.developer} · {detailGame.type}
                        {detailGame.version ? ` · v${detailGame.version}` : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setDetailGame(null)}
                      aria-label="Close details"
                      className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>

                  <p className="mt-3 text-xs leading-relaxed text-zinc-300">
                    {detailGame.description || 'No description provided for this title.'}
                  </p>

                  {detailGame.tags.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-1.5 text-[11px] text-zinc-400">
                      {detailGame.tags.map((tag, idx) => (
                        <span key={tag}>
                          {idx > 0 && <span className="mr-1.5 text-zinc-600">·</span>}
                          <span>{tag}</span>
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => launchGame(detailGame)}
                    className="inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-bold text-zinc-950 hover:opacity-90 whitespace-nowrap"
                    style={{ backgroundColor: activeTheme.primary }}
                  >
                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Launch Game</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleDownloadGame(detailGame)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-semibold text-zinc-200 hover:bg-zinc-800 whitespace-nowrap"
                  >
                    {downloadedGameId === detailGame.id ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                        <span>Downloaded</span>
                      </>
                    ) : (
                      <>
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Download</span>
                      </>
                    )}
                  </button>

                  {onOpenInProxyBrowser && (
                    <button
                      type="button"
                      onClick={() => {
                        const target = detailGame.launchUrl;
                        setDetailGame(null);
                        onOpenInProxyBrowser(target);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-semibold text-zinc-200 hover:bg-zinc-800 whitespace-nowrap"
                    >
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Via Proxy Browser</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => toggleInstall(detailGame.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-semibold text-zinc-200 hover:bg-zinc-800 whitespace-nowrap"
                  >
                    {isInstalled(detailGame.id) ? (
                      <>
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Remove Library</span>
                      </>
                    ) : (
                      <>
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Add Library</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => toggleFavorite(detailGame.id)}
                    aria-label={isFavorite(detailGame.id) ? 'Unfavorite' : 'Favorite'}
                    className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-700 bg-zinc-900 ${
                      isFavorite(detailGame.id)
                        ? 'text-rose-400'
                        : 'text-zinc-400 hover:text-zinc-100'
                    }`}
                  >
                    <Heart className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
