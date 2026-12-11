import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Frame } from '@mercuryworkshop/scramjet-controller';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Bookmark,
  ExternalLink,
  Globe,
  Home,
  Loader2,
  Maximize2,
  Minimize2,
  Plus,
  RefreshCw,
  RotateCw,
  Search,
  Settings,
  Shield,
  Trash2,
  X,
} from 'lucide-react';
import {
  getDefaultWispUrl,
  initializeScramjetSession,
  normalizeBrowserInput,
  normalizeWispEndpoint,
  resetScramjetSessionCache,
  type ScramjetSession,
} from '../proxy/scramjetRuntime';
import type { ProxySearchEngine, ProxyTransportKind } from '../types';

interface ProxyBookmark {
  id: string;
  label: string;
  url: string;
  custom?: boolean;
}

interface ProxyBrowserTab {
  id: string;
  title: string;
  url: string;
  isLoading: boolean;
}

interface SecretProxyWorkspaceProps {
  initialUrl?: string | null;
  onConsumeInitialUrl?: () => void;
  embeddedInShell?: boolean;
  isPopout?: boolean;
}

const BOOKMARKS_STORAGE_KEY = 'secret_proxy_bookmarks_v1';
const SETTINGS_STORAGE_KEY = 'secret_proxy_settings_v1';
const MAX_OPEN_TABS = 8;

const DEFAULT_BOOKMARKS: ProxyBookmark[] = [
  { id: 'ddg', label: 'DuckDuckGo', url: 'https://duckduckgo.com' },
  { id: 'wiki', label: 'Wikipedia', url: 'https://en.wikipedia.org' },
  { id: 'github', label: 'GitHub', url: 'https://github.com' },
  { id: 'khan', label: 'Khan Academy', url: 'https://www.khanacademy.org' },
  { id: 'archive', label: 'Internet Archive', url: 'https://archive.org' },
  { id: 'poki', label: 'Poki Games', url: 'https://poki.com' },
  { id: 'coolmath', label: 'Coolmath Games', url: 'https://www.coolmathgames.com' },
  { id: 'scratch', label: 'Scratch', url: 'https://scratch.mit.edu' },
];

const SEARCH_ENGINE_OPTIONS: Array<{ id: ProxySearchEngine; label: string }> = [
  { id: 'duckduckgo', label: 'DuckDuckGo' },
  { id: 'google', label: 'Google' },
  { id: 'startpage', label: 'Startpage' },
  { id: 'bing', label: 'Bing' },
];

function formatTabTitleFromUrl(url: string): string {
  if (!url) return 'New Tab';
  try {
    const parsed = new URL(url);
    return parsed.hostname.replace(/^www\./, '') || 'Browsing';
  } catch {
    return url.slice(0, 28);
  }
}

function readStoredBookmarks(): ProxyBookmark[] {
  try {
    const raw = window.localStorage.getItem(BOOKMARKS_STORAGE_KEY);
    if (!raw) return DEFAULT_BOOKMARKS;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed) || parsed.length === 0) return DEFAULT_BOOKMARKS;
    const valid = parsed.filter(
      (b): b is ProxyBookmark =>
        Boolean(b) &&
        typeof b === 'object' &&
        typeof (b as ProxyBookmark).id === 'string' &&
        typeof (b as ProxyBookmark).label === 'string' &&
        typeof (b as ProxyBookmark).url === 'string',
    );
    return valid.length > 0 ? valid : DEFAULT_BOOKMARKS;
  } catch {
    return DEFAULT_BOOKMARKS;
  }
}

function readStoredSettings(): {
  transport: ProxyTransportKind;
  searchEngine: ProxySearchEngine;
  wispUrl: string;
} {
  const fallback = {
    transport: 'libcurl' as ProxyTransportKind,
    searchEngine: 'duckduckgo' as ProxySearchEngine,
    wispUrl: getDefaultWispUrl(),
  };
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return {
      transport: parsed.transport === 'epoxy' ? 'epoxy' : 'libcurl',
      searchEngine:
        parsed.searchEngine === 'google' ||
        parsed.searchEngine === 'startpage' ||
        parsed.searchEngine === 'bing'
          ? parsed.searchEngine
          : 'duckduckgo',
      wispUrl:
        typeof parsed.wispUrl === 'string' && parsed.wispUrl.trim()
          ? parsed.wispUrl.trim()
          : fallback.wispUrl,
    };
  } catch {
    return fallback;
  }
}

function makeTabId(): string {
  return `ptab-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

export function SecretProxyWorkspace({
  initialUrl,
  onConsumeInitialUrl,
  embeddedInShell = false,
  isPopout = false,
}: SecretProxyWorkspaceProps) {
  const initialSettings = useMemo(() => readStoredSettings(), []);

  const [transportKind, setTransportKind] = useState<ProxyTransportKind>(initialSettings.transport);
  const [searchEngine, setSearchEngine] = useState<ProxySearchEngine>(initialSettings.searchEngine);
  const [wispUrl, setWispUrl] = useState<string>(initialSettings.wispUrl);
  const [wispDraft, setWispDraft] = useState<string>(initialSettings.wispUrl);

  const [engineState, setEngineState] = useState<'booting' | 'ready' | 'error'>('booting');
  const [engineMessage, setEngineMessage] = useState<string>('Starting Scramjet & Wisp relay...');
  const [engineError, setEngineError] = useState<string | null>(null);

  const [tabs, setTabs] = useState<ProxyBrowserTab[]>(() => [
    { id: 'ptab-initial', title: 'New Tab', url: '', isLoading: false },
  ]);
  const [activeTabId, setActiveTabId] = useState<string>('ptab-initial');
  const [omniboxValue, setOmniboxValue] = useState<string>('');
  const [startSearchValue, setStartSearchValue] = useState<string>('');

  const [bookmarks, setBookmarks] = useState<ProxyBookmark[]>(() => readStoredBookmarks());
  const [showAddBookmark, setShowAddBookmark] = useState(false);
  const [newBookmarkLabel, setNewBookmarkLabel] = useState('');
  const [newBookmarkUrl, setNewBookmarkUrl] = useState('');

  const [showSettings, setShowSettings] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const sessionRef = useRef<ScramjetSession | null>(null);
  const framesRef = useRef<Map<string, Frame>>(new Map());
  const iframesRef = useRef<Map<string, HTMLIFrameElement>>(new Map());
  const pendingNavRef = useRef<Map<string, string>>(new Map());
  const shellRef = useRef<HTMLDivElement | null>(null);

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? tabs[0]!,
    [tabs, activeTabId],
  );

  // Sync omnibox text whenever active tab switches
  useEffect(() => {
    setOmniboxValue(activeTab?.url ?? '');
  }, [activeTab?.id, activeTab?.url]);

  // Persist bookmarks & settings
  useEffect(() => {
    try {
      window.localStorage.setItem(BOOKMARKS_STORAGE_KEY, JSON.stringify(bookmarks));
    } catch {
      // Ignore storage quota restrictions
    }
  }, [bookmarks]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        SETTINGS_STORAGE_KEY,
        JSON.stringify({ transport: transportKind, searchEngine, wispUrl }),
      );
    } catch {
      // Ignore storage quota restrictions
    }
  }, [transportKind, searchEngine, wispUrl]);

  // Track browser fullscreen exit (e.g. Escape key)
  useEffect(() => {
    const onFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange);
  }, []);

  const attachFrameToIframe = useCallback(
    (tabId: string, iframe: HTMLIFrameElement, session: ScramjetSession): Frame => {
      const existing = framesRef.current.get(tabId);
      if (existing) return existing;

      const frame = session.createFrameWithPlugins(iframe, (updatedUrl) => {
        setTabs((prev) =>
          prev.map((t) =>
            t.id === tabId
              ? {
                  ...t,
                  url: updatedUrl,
                  title: formatTabTitleFromUrl(updatedUrl),
                  isLoading: false,
                }
              : t,
          ),
        );
        setOmniboxValue((current) => (tabId === activeTabId ? updatedUrl : current));
      });

      framesRef.current.set(tabId, frame);
      return frame;
    },
    [activeTabId],
  );

  const bootEngine = useCallback(
    async (kind: ProxyTransportKind, endpoint: string) => {
      setEngineState('booting');
      setEngineError(null);
      try {
        const session = await initializeScramjetSession({
          transportKind: kind,
          wispUrl: endpoint,
          onStatus: (msg) => setEngineMessage(msg),
        });
        sessionRef.current = session;
        setEngineState('ready');
        setEngineMessage('Ready');

        // Flush any queued navigations requested before engine finished booting
        for (const [tabId, queuedUrl] of pendingNavRef.current.entries()) {
          const iframe = iframesRef.current.get(tabId);
          if (iframe) {
            const frame = attachFrameToIframe(tabId, iframe, session);
            frame.go(queuedUrl);
            pendingNavRef.current.delete(tabId);
          }
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unable to start Scramjet proxy engine.';
        setEngineState('error');
        setEngineError(message);
      }
    },
    [attachFrameToIframe],
  );

  useEffect(() => {
    void bootEngine(transportKind, wispUrl);
    // Boot once on mount; manual setting changes call bootEngine / switchTransport directly
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const navigateTab = useCallback(
    (tabId: string, rawInput: string) => {
      setEngineError(null);
      let targetUrl: string;
      try {
        targetUrl = normalizeBrowserInput(rawInput, searchEngine);
      } catch (err) {
        setActionNotice(err instanceof Error ? err.message : 'Invalid address.');
        return;
      }
      if (!targetUrl) return;

      setTabs((prev) =>
        prev.map((t) =>
          t.id === tabId
            ? {
                ...t,
                url: targetUrl,
                title: formatTabTitleFromUrl(targetUrl),
                isLoading: true,
              }
            : t,
        ),
      );
      if (tabId === activeTabId) {
        setOmniboxValue(targetUrl);
      }

      const session = sessionRef.current;
      if (!session) {
        pendingNavRef.current.set(tabId, targetUrl);
        return;
      }

      requestAnimationFrame(() => {
        const iframe = iframesRef.current.get(tabId);
        if (!iframe) {
          pendingNavRef.current.set(tabId, targetUrl);
          return;
        }
        const frame = attachFrameToIframe(tabId, iframe, session);
        frame.go(targetUrl);
      });
    },
    [activeTabId, attachFrameToIframe, searchEngine],
  );

  // Navigate automatically if opened via CatchEscapedLinksPlugin (?secretGoto=...)
  useEffect(() => {
    if (!initialUrl) return;
    navigateTab(activeTab.id, initialUrl);
    onConsumeInitialUrl?.();
  }, [activeTab.id, initialUrl, navigateTab, onConsumeInitialUrl]);

  function handleBindIframeRef(tabId: string, el: HTMLIFrameElement | null) {
    if (!el) {
      iframesRef.current.delete(tabId);
      framesRef.current.delete(tabId);
      return;
    }
    iframesRef.current.set(tabId, el);

    const session = sessionRef.current;
    const queued = pendingNavRef.current.get(tabId);
    if (session && queued) {
      const frame = attachFrameToIframe(tabId, el, session);
      frame.go(queued);
      pendingNavRef.current.delete(tabId);
    }
  }

  function handleNewTab() {
    if (tabs.length >= MAX_OPEN_TABS) {
      setActionNotice(`Maximum of ${MAX_OPEN_TABS} open proxy tabs reached.`);
      return;
    }
    const id = makeTabId();
    setTabs((prev) => [...prev, { id, title: 'New Tab', url: '', isLoading: false }]);
    setActiveTabId(id);
    setOmniboxValue('');
    setStartSearchValue('');
  }

  function handleCloseTab(tabId: string) {
    framesRef.current.delete(tabId);
    iframesRef.current.delete(tabId);
    pendingNavRef.current.delete(tabId);

    setTabs((prev) => {
      if (prev.length === 1) {
        const resetTab: ProxyBrowserTab = {
          id: makeTabId(),
          title: 'New Tab',
          url: '',
          isLoading: false,
        };
        setActiveTabId(resetTab.id);
        return [resetTab];
      }
      const idx = prev.findIndex((t) => t.id === tabId);
      const nextList = prev.filter((t) => t.id !== tabId);
      if (tabId === activeTabId) {
        const fallback = nextList[Math.max(0, idx - 1)] ?? nextList[0]!;
        setActiveTabId(fallback.id);
      }
      return nextList;
    });
  }

  function handleReturnHome() {
    framesRef.current.delete(activeTab.id);
    pendingNavRef.current.delete(activeTab.id);
    setTabs((prev) =>
      prev.map((t) =>
        t.id === activeTab.id ? { ...t, url: '', title: 'New Tab', isLoading: false } : t,
      ),
    );
    setOmniboxValue('');
  }

  function handleIframeLoad(tabId: string) {
    const iframe = iframesRef.current.get(tabId);
    let docTitle = '';
    try {
      docTitle = iframe?.contentDocument?.title?.trim() ?? '';
    } catch {
      // Cross-origin frame access guard
    }
    setTabs((prev) =>
      prev.map((t) =>
        t.id === tabId
          ? {
              ...t,
              isLoading: false,
              title: docTitle || formatTabTitleFromUrl(t.url),
            }
          : t,
      ),
    );
  }

  async function handleSwitchTransport(nextKind: ProxyTransportKind) {
    setTransportKind(nextKind);
    setActionNotice(null);
    const session = sessionRef.current;
    if (!session) {
      await bootEngine(nextKind, wispUrl);
      return;
    }
    try {
      await session.switchTransport(nextKind, wispUrl);
      setActionNotice(
        `Switched transport to ${nextKind === 'epoxy' ? 'Epoxy (Encrypted TLS)' : 'Libcurl'}.`,
      );
    } catch (err) {
      setActionNotice(err instanceof Error ? err.message : 'Failed to switch transport.');
    }
  }

  async function handleApplyWispEndpoint(e: React.FormEvent) {
    e.preventDefault();
    setActionNotice(null);
    let normalized: string;
    try {
      normalized = normalizeWispEndpoint(wispDraft);
    } catch (err) {
      setActionNotice(err instanceof Error ? err.message : 'Invalid Wisp WebSocket URL.');
      return;
    }
    setWispUrl(normalized);
    setWispDraft(normalized);

    const session = sessionRef.current;
    if (!session) {
      await bootEngine(transportKind, normalized);
      return;
    }
    try {
      await session.switchTransport(transportKind, normalized);
      setActionNotice(`Connected to Wisp relay: ${normalized}`);
    } catch (err) {
      setActionNotice(err instanceof Error ? err.message : 'Failed to connect to Wisp relay.');
    }
  }

  async function handleResetDefaultWisp() {
    const localWisp = getDefaultWispUrl();
    setWispDraft(localWisp);
    setWispUrl(localWisp);
    const session = sessionRef.current;
    if (session) {
      await session.switchTransport(transportKind, localWisp);
      setActionNotice(`Reset to built-in Wisp server (${localWisp}).`);
    }
  }

  async function handleClearCache() {
    const session = sessionRef.current;
    if (!session) return;
    const busted = await session.bustCache();
    setActionNotice(busted ? 'Cleared Scramjet HTTP cache.' : 'Proxy cache is already empty.');
  }

  async function handleRestartEngine() {
    resetScramjetSessionCache();
    sessionRef.current = null;
    framesRef.current.clear();
    await bootEngine(transportKind, wispUrl);
  }

  async function handleToggleFullscreen() {
    const el = shellRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await el.requestFullscreen();
      }
    } catch {
      setIsFullscreen((prev) => !prev);
    }
  }

  const isCurrentBookmarked = useMemo(() => {
    if (!activeTab?.url) return false;
    const clean = activeTab.url.replace(/\/$/, '').toLowerCase();
    return bookmarks.some((b) => b.url.replace(/\/$/, '').toLowerCase() === clean);
  }, [activeTab?.url, bookmarks]);

  function handleToggleCurrentBookmark() {
    if (!activeTab?.url) return;
    const clean = activeTab.url.replace(/\/$/, '').toLowerCase();
    if (isCurrentBookmarked) {
      setBookmarks((prev) => prev.filter((b) => b.url.replace(/\/$/, '').toLowerCase() !== clean));
      return;
    }
    setBookmarks((prev) => [
      ...prev,
      {
        id: `bm-${Date.now()}`,
        label: activeTab.title || formatTabTitleFromUrl(activeTab.url),
        url: activeTab.url,
        custom: true,
      },
    ]);
  }

  function handleAddBookmark(e: React.FormEvent) {
    e.preventDefault();
    const trimmedUrl = newBookmarkUrl.trim();
    if (!trimmedUrl) return;
    let normalized: string;
    try {
      normalized = normalizeBrowserInput(trimmedUrl, searchEngine);
    } catch {
      return;
    }
    const label = newBookmarkLabel.trim() || formatTabTitleFromUrl(normalized);
    setBookmarks((prev) => [
      ...prev,
      {
        id: `bm-${Date.now()}`,
        label,
        url: normalized,
        custom: true,
      },
    ]);
    setNewBookmarkLabel('');
    setNewBookmarkUrl('');
    setShowAddBookmark(false);
  }

  const activeFrame = framesRef.current.get(activeTab.id);

  return (
    <div
      aria-label="Custom Wisp and Scramjet Web Proxy"
      className={
        isPopout
          ? 'flex min-h-screen flex-col px-3 py-3'
          : embeddedInShell
            ? ''
            : 'mx-auto max-w-[1360px] px-6 py-6'
      }
    >
      {/* Clean Page Header */}
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-4">
        <div>
          {!embeddedInShell && (
            <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
              super secret thing!
            </h1>
          )}
          <div className={`${embeddedInShell ? '' : 'mt-1 '}flex flex-wrap items-center gap-2 text-xs text-slate-500`}>
            <span>Scramjet Rewriter</span>
            <span aria-hidden="true">·</span>
            <span>Wisp-JS WebSocket Relay</span>
            <span aria-hidden="true">·</span>
            <span>
              {transportKind === 'epoxy' ? 'Epoxy Encrypted Transport' : 'Libcurl Transport'}
            </span>
            <span aria-hidden="true">·</span>
            <span
              className={`font-medium ${
                engineState === 'ready'
                  ? 'text-emerald-700'
                  : engineState === 'error'
                    ? 'text-red-700'
                    : 'text-blue-700'
              }`}
            >
              {engineState === 'ready'
                ? 'Relay Connected'
                : engineState === 'error'
                  ? 'Engine Error'
                  : engineMessage}
            </span>
          </div>
        </div>

        {actionNotice && (
          <div className="flex items-center gap-2 text-xs font-medium text-slate-700">
            <span>{actionNotice}</span>
            <button
              type="button"
              onClick={() => setActionNotice(null)}
              className="text-slate-400 hover:text-slate-700"
              aria-label="Dismiss notice"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        )}
      </div>

      {/* Custom Browser Frame */}
      <div
        ref={shellRef}
        className={`flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white ${
          isFullscreen && !document.fullscreenElement
            ? 'fixed inset-3 z-50 h-auto'
            : 'h-[76vh] min-h-[600px]'
        }`}
      >
        {/* Top Tab Strip */}
        <div className="flex items-center justify-between gap-2 border-b border-slate-200 bg-slate-900 px-3 pt-2">
          <div
            role="tablist"
            aria-label="Proxy browser tabs"
            className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto"
          >
            {tabs.map((tab) => {
              const isSelected = tab.id === activeTab.id;
              return (
                <div
                  key={tab.id}
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => setActiveTabId(tab.id)}
                  className={`group flex min-w-[130px] max-w-[210px] cursor-pointer items-center justify-between gap-2 rounded-t-lg px-3 py-2 text-xs font-medium transition-colors shrink-0 ${
                    isSelected
                      ? 'bg-white text-slate-900'
                      : 'bg-slate-800/70 text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    {tab.isLoading ? (
                      <Loader2
                        className="h-3.5 w-3.5 shrink-0 animate-spin text-blue-600"
                        aria-hidden="true"
                      />
                    ) : (
                      <Globe
                        className={`h-3.5 w-3.5 shrink-0 ${
                          isSelected ? 'text-slate-500' : 'text-slate-400'
                        }`}
                        aria-hidden="true"
                      />
                    )}
                    <span className="truncate">{tab.title}</span>
                  </div>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleCloseTab(tab.id);
                    }}
                    aria-label={`Close ${tab.title}`}
                    className={`rounded p-0.5 transition-colors ${
                      isSelected
                        ? 'text-slate-400 hover:bg-slate-100 hover:text-slate-700'
                        : 'text-slate-400 hover:bg-slate-700 hover:text-white'
                    }`}
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                  </button>
                </div>
              );
            })}

            <button
              type="button"
              onClick={handleNewTab}
              title="New Proxy Tab"
              aria-label="New Proxy Tab"
              className="mb-1 inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-300 transition-colors hover:bg-slate-800 hover:text-white shrink-0"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Navigation & Omnibox Toolbar */}
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-3 py-2.5">
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => activeFrame?.back()}
              disabled={!activeTab.url || !activeFrame}
              title="Back"
              aria-label="Back"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => activeFrame?.forward()}
              disabled={!activeTab.url || !activeFrame}
              title="Forward"
              aria-label="Forward"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => activeFrame?.reload()}
              disabled={!activeTab.url || !activeFrame}
              title="Reload"
              aria-label="Reload"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <RotateCw className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={handleReturnHome}
              title="Home Start Page"
              aria-label="Home Start Page"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900"
            >
              <Home className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              navigateTab(activeTab.id, omniboxValue);
            }}
            className="flex min-w-[220px] flex-1 items-center gap-2"
          >
            <div className="relative flex-1">
              <Shield
                className={`pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 ${
                  engineState === 'ready' ? 'text-emerald-600' : 'text-slate-400'
                }`}
                aria-hidden="true"
              />
              <input
                type="text"
                value={omniboxValue}
                onChange={(e) => setOmniboxValue(e.target.value)}
                spellCheck={false}
                placeholder="Enter URL or search privately..."
                aria-label="Proxy address bar"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pl-9 pr-9 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/15"
              />
              {omniboxValue && (
                <button
                  type="button"
                  onClick={() => setOmniboxValue('')}
                  aria-label="Clear address bar"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:text-slate-700"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>

            <button
              type="submit"
              disabled={!omniboxValue.trim()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-blue-600 px-4 text-xs font-semibold text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500 whitespace-nowrap shrink-0"
            >
              <span>Go</span>
            </button>
          </form>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={handleToggleCurrentBookmark}
              disabled={!activeTab.url}
              title={isCurrentBookmarked ? 'Remove bookmark' : 'Bookmark this page'}
              aria-label={isCurrentBookmarked ? 'Remove bookmark' : 'Bookmark this page'}
              className={`inline-flex h-9 w-9 items-center justify-center rounded-lg transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                isCurrentBookmarked
                  ? 'bg-blue-50 text-blue-600 hover:bg-blue-100'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Bookmark className="h-4 w-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => setShowSettings((prev) => !prev)}
              aria-expanded={showSettings}
              title="Proxy Transport & Relay Settings"
              className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                showSettings
                  ? 'border-blue-600 bg-blue-50 text-blue-700'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Settings className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Settings</span>
            </button>

            {!isPopout && (
              <a
                href="/?popout=browser"
                target="_blank"
                rel="noopener noreferrer"
                title="Pop out Proxy Browser into its own browser tab"
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Pop Out</span>
              </a>
            )}

            <button
              type="button"
              onClick={() => void handleToggleFullscreen()}
              title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
              aria-label={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 transition-colors hover:bg-slate-50"
            >
              {isFullscreen ? (
                <Minimize2 className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Maximize2 className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {/* Inline Proxy Settings Bar */}
        {showSettings && (
          <div className="border-b border-slate-200 bg-slate-50 px-4 py-3.5">
            <div className="flex flex-wrap items-end gap-5">
              <div>
                <div className="mb-1.5 text-xs font-semibold text-slate-700">Wisp Transport</div>
                <div className="inline-flex items-center gap-1 rounded-lg bg-slate-200/70 p-1">
                  <button
                    type="button"
                    onClick={() => void handleSwitchTransport('libcurl')}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      transportKind === 'libcurl'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Libcurl
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSwitchTransport('epoxy')}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      transportKind === 'epoxy'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Epoxy (Encrypted)
                  </button>
                </div>
              </div>

              <label className="block">
                <span className="mb-1.5 block text-xs font-semibold text-slate-700">
                  Search Engine
                </span>
                <select
                  value={searchEngine}
                  onChange={(e) => setSearchEngine(e.target.value as ProxySearchEngine)}
                  className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                >
                  {SEARCH_ENGINE_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>

              <form onSubmit={handleApplyWispEndpoint} className="flex min-w-[260px] flex-1 items-end gap-2">
                <label className="block flex-1">
                  <span className="mb-1.5 block text-xs font-semibold text-slate-700">
                    Wisp WebSocket Relay
                  </span>
                  <input
                    type="text"
                    value={wispDraft}
                    onChange={(e) => setWispDraft(e.target.value)}
                    placeholder="wss://.../wisp/"
                    className="h-9 w-full rounded-lg border border-slate-200 bg-white px-3 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </label>
                <button
                  type="submit"
                  className="h-9 rounded-lg bg-slate-900 px-3.5 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  Apply
                </button>
                <button
                  type="button"
                  onClick={() => void handleResetDefaultWisp()}
                  className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
                >
                  Use Local
                </button>
              </form>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleClearCache()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Clear Cache</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleRestartEngine()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Restart Engine</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Engine Error Banner */}
        {engineState === 'error' && engineError && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 border-b border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900"
          >
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-red-600 shrink-0" aria-hidden="true" />
              <span>{engineError}</span>
            </div>
            <button
              type="button"
              onClick={() => void handleRestartEngine()}
              className="rounded-md bg-red-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-800 whitespace-nowrap shrink-0"
            >
              Retry Connection
            </button>
          </div>
        )}

        {/* Viewport Area: Custom Start Page OR Active Proxied Iframes */}
        <div className="relative flex-1 overflow-hidden bg-slate-50">
          {!activeTab.url && (
            <div className="flex h-full flex-col items-center justify-center overflow-y-auto px-6 py-10">
              <div className="w-full max-w-2xl">
                <div className="text-center">
                  <h2 className="font-display text-3xl font-bold tracking-tight text-slate-900 [text-wrap:balance]">
                    Browse through Wisp &amp; Scramjet
                  </h2>
                  <p className="mt-2 text-sm text-slate-600">
                    Requests are rewritten locally by Scramjet and tunneled over WebSockets through
                    this server&apos;s Wisp relay.
                  </p>
                </div>

                {/* Primary Start Page Search Box */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    navigateTab(activeTab.id, startSearchValue);
                  }}
                  className="mt-6 flex flex-col gap-2.5 sm:flex-row"
                >
                  <div className="relative flex-1">
                    <Search
                      className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                      aria-hidden="true"
                    />
                    <input
                      type="text"
                      value={startSearchValue}
                      onChange={(e) => setStartSearchValue(e.target.value)}
                      placeholder="Type a website address or search query..."
                      aria-label="Search or enter website URL"
                      className="h-11 w-full rounded-lg border border-slate-200 bg-white pl-10 pr-4 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={!startSearchValue.trim()}
                    className="h-11 rounded-lg bg-blue-600 px-6 text-sm font-semibold text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500 whitespace-nowrap shrink-0"
                  >
                    Open Site
                  </button>
                </form>

                {/* Quick Launch Shortcuts */}
                <div className="mt-8">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-slate-700">Quick Launch</h3>
                    <button
                      type="button"
                      onClick={() => setShowAddBookmark((prev) => !prev)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700 whitespace-nowrap shrink-0"
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{showAddBookmark ? 'Cancel' : 'Add Shortcut'}</span>
                    </button>
                  </div>

                  {showAddBookmark && (
                    <form
                      onSubmit={handleAddBookmark}
                      className="mt-3 flex flex-col gap-2 sm:flex-row"
                    >
                      <input
                        type="text"
                        value={newBookmarkLabel}
                        onChange={(e) => setNewBookmarkLabel(e.target.value)}
                        placeholder="Name (optional)"
                        className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900 sm:w-40 focus:border-blue-600 focus:outline-none"
                      />
                      <input
                        type="text"
                        value={newBookmarkUrl}
                        onChange={(e) => setNewBookmarkUrl(e.target.value)}
                        placeholder="https://example.com"
                        className="h-9 flex-1 rounded-lg border border-slate-200 bg-white px-3 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={!newBookmarkUrl.trim()}
                        className="h-9 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap shrink-0"
                      >
                        Save
                      </button>
                    </form>
                  )}

                  <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    {bookmarks.map((bm) => (
                      <div
                        key={bm.id}
                        className="group relative flex items-center justify-between rounded-lg border border-slate-200 bg-white transition-colors hover:border-blue-300 hover:bg-blue-50/40"
                      >
                        <button
                          type="button"
                          onClick={() => navigateTab(activeTab.id, bm.url)}
                          className="flex min-w-0 flex-1 flex-col items-start px-3.5 py-3 text-left"
                        >
                          <span className="w-full truncate text-xs font-semibold text-slate-900">
                            {bm.label}
                          </span>
                          <span className="mt-0.5 w-full truncate font-mono text-[11px] text-slate-500">
                            {formatTabTitleFromUrl(bm.url)}
                          </span>
                        </button>

                        {bm.custom && (
                          <button
                            type="button"
                            onClick={() =>
                              setBookmarks((prev) => prev.filter((item) => item.id !== bm.id))
                            }
                            aria-label={`Remove ${bm.label}`}
                            className="mr-2 rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                          >
                            <X className="h-3 w-3" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Mounted Scramjet Frames per active/navigated tab */}
          {tabs.map((tab) => {
            if (!tab.url) return null;
            const isVisible = tab.id === activeTab.id;
            return (
              <iframe
                key={tab.id}
                ref={(el) => handleBindIframeRef(tab.id, el)}
                title={`Proxied tab: ${tab.title}`}
                onLoad={() => handleIframeLoad(tab.id)}
                className={isVisible ? 'block h-full w-full border-0 bg-white' : 'hidden'}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}
