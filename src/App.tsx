import { useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query as firestoreQuery,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Compass,
  Copy,
  ExternalLink,
  FileText,
  Globe,
  Layers,
  ListChecks,
  Loader2,
  MessageSquare,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { AddCustomSourceModal } from './components/AddCustomSourceModal';
import { AdminPanelModal } from './components/AdminPanelModal';
import { DeployTab } from './components/DeployTab';
import { Header } from './components/Header';
import { MonochromePlayer } from './components/MonochromePlayer';
import { ObsidianPortal } from './components/ObsidianPortal';
import { OpenHtmlTab } from './components/OpenHtmlTab';
import { RESULTS_SORT_OPTIONS, ResultsTable } from './components/ResultsTable';
import { SecretProxyWorkspace } from './components/SecretProxyWorkspace';
import { SecretThingShell } from './components/SecretThingShell';
import { StartScreen } from './components/StartScreen';
import type {
  CheckBatchResponse,
  CheckedLinkResult,
  DiscordChannelSummary,
  DiscordServerScanResponse,
  ExtractResponse,
  ExtractedDocTab,
  ExtractedLinkItem,
  FindProxiesResponse,
  GitHubAccountRepoSummary,
  GitHubAccountScanResponse,
  HostProviderFilter,
  LinkBucket,
  LiveSearchFocus,
  LiveSearchResponse,
  LiveSecurlyStatusFilter,
  ResultsSortOption,
  SourceDefinition,
  SourceId,
  SourceSearchResponse,
  WorkspaceMode,
} from './types';
import {
  SAMPLE_BULK_LINKS,
  extractBulkTextFromClipboard,
  parseBulkLinks,
  sanitizeBulkInputText,
} from './utils/parseLinks';
import { LINK_CATEGORY_LABELS } from './constants/categories';
import {
  HOST_PROVIDER_OPTIONS,
  formatHostProvidersLabel,
  matchesHostProviders,
  toggleHostProviderSelection,
} from './constants/providers';
import {
  DEFAULT_SITE_CONTENT,
  sanitizeSiteContent,
  type SiteContentFields,
} from './constants/siteContent';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  OperationType,
  auth,
  db,
  handleFirestoreError,
  signInWithGoogle,
  signOutUser,
} from './lib/firebase';

const DEFAULT_EMAIL = 'Testing@eusd.org';
const DEFAULT_EXTENSION_ID = 'ckecmkbnoanpgplccmnoikfmpcdladkc';

const EXTENSION_OPTIONS = [
  { id: 'ckecmkbnoanpgplccmnoikfmpcdladkc', label: 'Securly Chrome Extension (Primary)' },
  { id: 'joflmkccibkooplaeoinecjbmdebglab', label: 'Securly Classroom / Legacy Extension' },
  { id: 'iheobagjkfklnlikgihanlhcddjoihkg', label: 'Securly Enterprise Extension' },
];

const BATCH_SIZE = 25;
const SEEN_LIVE_HOSTS_KEY = 'securly_inspector_seen_live_hosts_v1';
const SEEN_LIVE_URLS_KEY = 'securly_inspector_seen_live_urls_v1';
const SEEN_SOURCE_HOSTS_KEY = 'securly_inspector_seen_source_hosts_v1';
const SEEN_SOURCE_URLS_KEY = 'securly_inspector_seen_source_urls_v1';
const LOCAL_CUSTOM_SOURCES_KEY = 'securly_inspector_local_sources_v1';
const ADMIN_PANEL_UNLOCKED_KEY = 'securly_inspector_admin_unlocked_v1';
const KEEP_SEARCH_OPEN_KEY = 'securly_inspector_keep_search_open_v1';
const MAX_SEEN_HISTORY = 1500;
const MAX_AUTO_SEARCH_PAGE = 40;
const MAX_CONSECUTIVE_ZERO_SCAN_ROUNDS = 4;

function readStoredLocalSources(): SourceDefinition[] {
  try {
    const raw = window.localStorage.getItem(LOCAL_CUSTOM_SOURCES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is SourceDefinition =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof (item as SourceDefinition).id === 'string' &&
          typeof (item as SourceDefinition).name === 'string' &&
          typeof (item as SourceDefinition).repoUrl === 'string',
      )
      .map((item) => ({
        ...item,
        origin: 'local' as const,
      }));
  } catch {
    return [];
  }
}

function writeStoredLocalSources(items: SourceDefinition[]): void {
  try {
    window.localStorage.setItem(LOCAL_CUSTOM_SOURCES_KEY, JSON.stringify(items));
  } catch {
    // ignore storage quota errors
  }
}

function readAdminUnlocked(): boolean {
  try {
    return window.localStorage.getItem(ADMIN_PANEL_UNLOCKED_KEY) === 'true';
  } catch {
    return false;
  }
}

function readKeepSearchOpen(): boolean {
  try {
    return window.localStorage.getItem(KEEP_SEARCH_OPEN_KEY) === 'true';
  } catch {
    return false;
  }
}

function abortableDelay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function toggleSecurlyCategorySelection(prev: string[], target: string): string[] {
  if (target === 'all') return ['all'];
  const withoutAll = prev.filter((item) => item !== 'all');
  if (withoutAll.includes(target)) {
    const next = withoutAll.filter((item) => item !== target);
    return next.length === 0 ? ['all'] : next;
  }
  return [...withoutAll, target];
}

const AVAILABLE_SOURCES: SourceDefinition[] = [
  {
    id: 'dogeub',
    name: 'DogeUB',
    repoUrl: 'https://github.com/xorynix/dogeub',
    tagline: 'xorynix/dogeub · Official Mirrors, Forks & Live Web Matches',
    description:
      'Pulls direct instances from xorynix/dogeub forks and official mirrors, plus live web searches for matching DogeUB websites hosted outside GitHub.',
  },
  {
    id: 'invisiproxy',
    name: 'InvisiProxy LTS',
    repoUrl: 'https://github.com/InvisiProxy/InvisiProxyLTS',
    tagline: 'InvisiProxy/InvisiProxyLTS · Forks & Live Web Matches',
    description:
      'Pulls deployments from InvisiProxy/InvisiProxyLTS forks and official endpoints, plus live web searches for matching InvisiProxy sites outside GitHub.',
  },
  {
    id: 'interstellar',
    name: 'Interstellar',
    repoUrl: 'https://github.com/UseInterstellar/Interstellar',
    tagline: 'UseInterstellar/Interstellar · Forks & Live Web Matches',
    description:
      'Pulls deployments from UseInterstellar/Interstellar forks and mirrors, plus live web searches for matching Interstellar links hosted outside GitHub.',
  },
  {
    id: 'metallic',
    name: 'Metallic',
    repoUrl: 'https://github.com/Metallic-Web/Metallic',
    tagline: 'Metallic-Web/Metallic · Forks & Live Web Matches',
    description:
      'Pulls Svelte builds from Metallic-Web/Metallic forks and mirrors, plus live web searches for matching Metallic deployments outside GitHub.',
  },
  {
    id: 'obsidian',
    name: 'Obsidian',
    repoUrl: 'https://github.com/titaniumnetwork-dev/Obsidian',
    tagline: 'titaniumnetwork-dev/Obsidian · Forks & Live Web Matches',
    description:
      'Pulls unblocked game portals from titaniumnetwork-dev/Obsidian forks and playobsidian.com, plus live web searches for matching Obsidian portals outside GitHub.',
  },
  {
    id: 'shuttle',
    name: 'Shuttle',
    repoUrl: 'https://github.com/shuttlenetwork/shuttle',
    tagline: 'shuttlenetwork/shuttle · Forks & Live Web Matches',
    description:
      'Pulls Shuttle proxy deployments from shuttlenetwork/shuttle forks and official domains, plus live web searches for matching Shuttle links outside GitHub.',
  },
  {
    id: 'gust',
    name: 'GUST',
    repoUrl: 'https://github.com/nautilus-os/GUST',
    tagline: 'nautilus-os/GUST · Forks & Live Web Matches',
    description:
      'Pulls single-file proxy deployments from nautilus-os/GUST forks and mirrors, plus live web searches for matching GUST links hosted outside GitHub.',
  },
];

function readStoredHistory(key: string): string[] {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is string => typeof item === 'string' && item.length > 0)
      .slice(-MAX_SEEN_HISTORY);
  } catch {
    return [];
  }
}

function writeStoredHistory(key: string, values: string[]): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(values.slice(-MAX_SEEN_HISTORY)));
  } catch {
    // Ignore storage quota / private mode restrictions
  }
}

function PopoutWorkspace({ target }: { target: string }) {
  useEffect(() => {
    const titles: Record<string, string> = {
      browser: 'Proxy Browser',
      obsidian: 'Obsidian',
      monochrome: 'monochrome',
      html: 'Open HTML',
      deploy: 'Deploy Website',
    };
    document.title = titles[target] || 'super secret thing!';
  }, [target]);

  if (target === 'browser') {
    return (
      <div className="min-h-screen bg-slate-50 text-slate-900">
        <SecretProxyWorkspace isPopout />
      </div>
    );
  }
  if (target === 'obsidian') {
    return (
      <div className="min-h-screen bg-black">
        <ObsidianPortal isPopout />
      </div>
    );
  }
  if (target === 'monochrome') {
    return (
      <div className="min-h-screen bg-black">
        <MonochromePlayer isPopout />
      </div>
    );
  }
  if (target === 'deploy') {
    return (
      <div className="min-h-screen bg-slate-50 p-4 text-slate-900">
        <DeployTab isPopout />
      </div>
    );
  }
  return (
    <div className="min-h-screen bg-slate-50 p-4 text-slate-900">
      <OpenHtmlTab isPopout />
    </div>
  );
}

export default function App() {
  const popoutTarget = useMemo(() => {
    try {
      const raw = new URLSearchParams(window.location.search).get('popout')?.toLowerCase() ?? '';
      if (['browser', 'obsidian', 'monochrome', 'html', 'deploy'].includes(raw)) {
        return raw;
      }
    } catch {
      // ignore invalid query
    }
    return null;
  }, []);

  if (popoutTarget) {
    return <PopoutWorkspace target={popoutTarget} />;
  }

  return <InspectorMainApp />;
}

function InspectorMainApp() {
  const [pendingProxyUrl, setPendingProxyUrl] = useState<string | null>(() => {
    try {
      const goto = new URLSearchParams(window.location.search).get('secretGoto');
      if (goto && /^https?:\/\//i.test(goto)) return goto;
    } catch {
      // ignore invalid query
    }
    return null;
  });
  const [activeMode, setActiveMode] = useState<WorkspaceMode>(() =>
    pendingProxyUrl ? 'proxy' : 'bulk',
  );
  const [showStartScreen, setShowStartScreen] = useState<boolean>(() => !pendingProxyUrl);
  const [bulkText, setBulkText] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [useremail, setUseremail] = useState(DEFAULT_EMAIL);
  const [extensionId, setExtensionId] = useState(DEFAULT_EXTENSION_ID);
  const [showBlockedInLiveSearch, setShowBlockedInLiveSearch] = useState(false);
  const [keepSearchOpenTilFindLink, setKeepSearchOpenTilFindLink] = useState<boolean>(() =>
    readKeepSearchOpen(),
  );
  const keepSearchOpenRef = useRef(keepSearchOpenTilFindLink);
  const [liveSearchRound, setLiveSearchRound] = useState(0);
  const [sourceSearchRound, setSourceSearchRound] = useState(0);

  function handleSetKeepSearchOpen(enabled: boolean) {
    setKeepSearchOpenTilFindLink(enabled);
    keepSearchOpenRef.current = enabled;
    try {
      window.localStorage.setItem(KEEP_SEARCH_OPEN_KEY, enabled ? 'true' : 'false');
    } catch {
      // ignore storage quota errors
    }
  }

  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.has('secretGoto')) {
        params.delete('secretGoto');
        const nextSearch = params.toString();
        const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
        window.history.replaceState(null, '', nextUrl);
      }
    } catch {
      // ignore
    }
  }, []);

  const [results, setResults] = useState<CheckedLinkResult[]>([]);
  const [liveResults, setLiveResults] = useState<CheckedLinkResult[]>([]);
  const [sourceResults, setSourceResults] = useState<CheckedLinkResult[]>([]);
  const [isChecking, setIsChecking] = useState(false);
  const [isExtracting, setIsExtracting] = useState(false);
  const [isFindingProxies, setIsFindingProxies] = useState(false);
  const [isLiveSearching, setIsLiveSearching] = useState(false);
  const [isSourceSearching, setIsSourceSearching] = useState(false);
  const [progress, setProgress] = useState<{ completed: number; total: number } | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [liveQuery, setLiveQuery] = useState('');
  const [liveFocus, setLiveFocus] = useState<LiveSearchFocus>('all');
  const [liveProviders, setLiveProviders] = useState<HostProviderFilter[]>(['all']);
  const [liveSecurlyStatus, setLiveSecurlyStatus] = useState<LiveSecurlyStatusFilter>('unblocked');
  const [liveSecurlyCategories, setLiveSecurlyCategories] = useState<string[]>(['all']);
  const [liveSortBy, setLiveSortBy] = useState<ResultsSortOption>('default');
  const [liveSearchPage, setLiveSearchPage] = useState(0);
  const [seenLiveHosts, setSeenLiveHosts] = useState<string[]>(() =>
    readStoredHistory(SEEN_LIVE_HOSTS_KEY),
  );
  const [seenLiveUrls, setSeenLiveUrls] = useState<string[]>(() =>
    readStoredHistory(SEEN_LIVE_URLS_KEY),
  );
  const [liveSearchMeta, setLiveSearchMeta] = useState<{
    query: string;
    providers: HostProviderFilter[];
    githubIoOnly: boolean;
    unblockedFound: number;
    scannedCount: number;
    filteredOutCount: number;
    shutDownFilteredCount: number;
    lowSubstanceFilteredCount: number;
    sourcesChecked: string[];
  } | null>(null);

  const [selectedSourceId, setSelectedSourceId] = useState<SourceId>('dogeub');
  const [sourceProviders, setSourceProviders] = useState<HostProviderFilter[]>(['all']);
  const [sourceIdenticalCodeOnly, setSourceIdenticalCodeOnly] = useState(true);
  const [sourceQuery, setSourceQuery] = useState('');
  const [sourceSearchPage, setSourceSearchPage] = useState(0);
  const [accountScanInput, setAccountScanInput] = useState('');
  const [isScanningAccount, setIsScanningAccount] = useState(false);
  const [accountScanRepoFilter, setAccountScanRepoFilter] = useState<string>('all');
  const [accountScanMeta, setAccountScanMeta] = useState<{
    account: string;
    accountUrl: string;
    totalReposFound: number;
    reposScanned: number;
    totalLinks: number;
    unblockedCount: number;
    blockedCount: number;
    reposSummary: GitHubAccountRepoSummary[];
  } | null>(null);
  const [discordScanInput, setDiscordScanInput] = useState('');
  const [discordTokenInput, setDiscordTokenInput] = useState('');
  const [showDiscordTokenField, setShowDiscordTokenField] = useState(false);
  const [isScanningDiscord, setIsScanningDiscord] = useState(false);
  const [discordScanChannelFilter, setDiscordScanChannelFilter] = useState<string>('all');
  const [discordScanMeta, setDiscordScanMeta] = useState<{
    discordUrl: string;
    guildId?: string;
    guildName: string;
    guildDescription?: string | null;
    guildIconUrl?: string | null;
    memberCount?: number | null;
    usedToken: boolean;
    channelsScanned: number;
    messagesScanned: number;
    totalLinks: number;
    unblockedCount: number;
    blockedCount: number;
    channelsSummary: DiscordChannelSummary[];
    note?: string | null;
  } | null>(null);
  const [localCustomSources, setLocalCustomSources] = useState<SourceDefinition[]>(() =>
    readStoredLocalSources(),
  );
  const [liveGlobalSources, setLiveGlobalSources] = useState<SourceDefinition[]>([]);
  const [showAddCustomSourceModal, setShowAddCustomSourceModal] = useState(false);

  // Admin panel secret unlock + Firebase Auth + live editable site content
  const [adminUnlocked, setAdminUnlocked] = useState<boolean>(() => readAdminUnlocked());
  const [showAdminUnlockPopup, setShowAdminUnlockPopup] = useState(false);
  const [showAdminPanelModal, setShowAdminPanelModal] = useState(false);
  const [inlineEditMode, setInlineEditMode] = useState(false);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [siteContent, setSiteContent] = useState<SiteContentFields>(DEFAULT_SITE_CONTENT);

  const [seenSourceHosts, setSeenSourceHosts] = useState<string[]>(() =>
    readStoredHistory(SEEN_SOURCE_HOSTS_KEY),
  );
  const [seenSourceUrls, setSeenSourceUrls] = useState<string[]>(() =>
    readStoredHistory(SEEN_SOURCE_URLS_KEY),
  );
  const [sourceSearchMeta, setSourceSearchMeta] = useState<{
    sourceName: string;
    repoUrl: string;
    query: string;
    providers: HostProviderFilter[];
    identicalCodeOnly: boolean;
    fingerprintSourceUrl: string | null;
    fingerprintSignalsCount: number;
    identicalMatchesCount: number;
    searchStage: 'source_page' | 'web_fallback' | 'web_search';
    sourcePageCheckedCount: number;
    sourcePageMatchesCount: number;
    unblockedFound: number;
    githubMatchesCount: number;
    webMatchesCount: number;
    scannedCount: number;
    filteredOutCount: number;
    shutDownFilteredCount: number;
    rejectedMismatchCount: number;
    sourcesChecked: string[];
  } | null>(null);

  const [extractMeta, setExtractMeta] = useState<{
    title: string;
    sourceType: ExtractResponse['sourceType'];
    pagesScanned?: number;
    totalFound: number;
    sourceUrl: string;
    extractedText: string;
    extractedLinks: ExtractedLinkItem[];
    tabs: ExtractedDocTab[];
  } | null>(null);
  const [activeDocTabId, setActiveDocTabId] = useState<string>('all');
  const [checkedTabScope, setCheckedTabScope] = useState<string | null>(null);
  const [showExtractedText, setShowExtractedText] = useState(false);
  const [copiedDocText, setCopiedDocText] = useState(false);
  const [proxyDiscoverMeta, setProxyDiscoverMeta] = useState<{
    totalFound: number;
    sourcesChecked: string[];
  } | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const parsedBulkPreview = parseBulkLinks(bulkText);

  const activeDocTab = useMemo(() => {
    if (!extractMeta || activeDocTabId === 'all') return null;
    return extractMeta.tabs.find((tab) => tab.id === activeDocTabId) ?? null;
  }, [extractMeta, activeDocTabId]);

  const activeTabUrlSet = useMemo(() => {
    if (!activeDocTab) return null;
    return new Set(activeDocTab.urls);
  }, [activeDocTab]);

  const displayedResults = useMemo(() => {
    if (!activeTabUrlSet) return results;
    return results.filter((row) => activeTabUrlSet.has(row.url));
  }, [results, activeTabUrlSet]);

  const displayedExtractedText = useMemo(() => {
    if (!extractMeta) return '';
    if (activeDocTab) return activeDocTab.extractedText;
    return extractMeta.extractedText;
  }, [extractMeta, activeDocTab]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setAuthUser(user);
      if (!user || !user.emailVerified) {
        setIsAdmin(false);
        setInlineEditMode(false);
        setAuthReady(true);
        return;
      }
      if (user.email?.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase()) {
        setIsAdmin(true);
        setAuthReady(true);
        return;
      }
      try {
        const snap = await getDoc(doc(db, 'admins', user.uid));
        setIsAdmin(snap.exists());
      } catch {
        setIsAdmin(false);
      } finally {
        setAuthReady(true);
      }
    });
    return unsubscribe;
  }, []);

  // Live sync editable site copy from Firestore (/site_content/main)
  useEffect(() => {
    const contentRef = doc(db, 'site_content', 'main');
    const unsubscribe = onSnapshot(
      contentRef,
      (snapshot) => {
        if (!snapshot.exists()) {
          setSiteContent(DEFAULT_SITE_CONTENT);
          return;
        }
        setSiteContent(sanitizeSiteContent(snapshot.data() as Partial<SiteContentFields>));
      },
      (error) => {
        console.error('Failed to sync live site content:', error);
      },
    );
    return unsubscribe;
  }, []);

  // Live sync global sources added by admins (/live_sources)
  useEffect(() => {
    if (!authReady) return;
    const sourcesCol = collection(db, 'live_sources');
    const q = isAdmin
      ? firestoreQuery(sourcesCol, limit(50))
      : firestoreQuery(sourcesCol, where('isPublished', '==', true), limit(50));

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const loaded: SourceDefinition[] = snapshot.docs.map((docSnap) => {
          const data = docSnap.data() as Record<string, unknown>;
          return {
            id: typeof data.id === 'string' ? data.id : docSnap.id,
            name: typeof data.name === 'string' ? data.name : docSnap.id,
            repoUrl: typeof data.repoUrl === 'string' ? data.repoUrl : '',
            owner: typeof data.owner === 'string' ? data.owner : undefined,
            repo: typeof data.repo === 'string' ? data.repo : undefined,
            tagline: typeof data.tagline === 'string' ? data.tagline : 'Live Global Source',
            description: typeof data.description === 'string' ? data.description : '',
            defaultBucket: data.defaultBucket === 'game' ? 'game' : 'proxy',
            isPublished: data.isPublished !== false,
            origin: 'live',
          };
        });
        setLiveGlobalSources(loaded);
      },
      (error) => {
        console.error('Failed to sync live global sources:', error);
      },
    );
    return unsubscribe;
  }, [authReady, isAdmin]);

  const allSources = useMemo<SourceDefinition[]>(() => {
    const seenRepoUrls = new Set<string>();
    const combined: SourceDefinition[] = [];
    for (const src of AVAILABLE_SOURCES) {
      seenRepoUrls.add(src.repoUrl.toLowerCase());
      combined.push({ ...src, origin: 'builtin' });
    }
    for (const src of liveGlobalSources) {
      if (src.isPublished === false) continue;
      if (src.repoUrl && !seenRepoUrls.has(src.repoUrl.toLowerCase())) {
        seenRepoUrls.add(src.repoUrl.toLowerCase());
        combined.push(src);
      }
    }
    for (const src of localCustomSources) {
      if (src.repoUrl && !seenRepoUrls.has(src.repoUrl.toLowerCase())) {
        seenRepoUrls.add(src.repoUrl.toLowerCase());
        combined.push({ ...src, origin: 'local' });
      }
    }
    return combined;
  }, [liveGlobalSources, localCustomSources]);

  const activeSource = useMemo(
    () => allSources.find((s) => s.id === selectedSourceId) ?? allSources[0]!,
    [allSources, selectedSourceId],
  );

  const isAllSourceProviders = sourceProviders.includes('all');
  const sourceProvidersLabel = useMemo(
    () => formatHostProvidersLabel(sourceProviders),
    [sourceProviders],
  );

  const isAllLiveProviders = liveProviders.includes('all');
  const liveProvidersLabel = useMemo(
    () => formatHostProvidersLabel(liveProviders),
    [liveProviders],
  );

  const isAllLiveSecurlyCategories = liveSecurlyCategories.includes('all');

  const liveStatusAndProviderResults = useMemo(() => {
    const statusFiltered = liveResults.filter((row) => {
      if (liveSecurlyStatus === 'unblocked') return row.status === 'allowed';
      if (liveSecurlyStatus === 'blocked') return row.status === 'blocked' || row.status === 'warned';
      if (liveSecurlyStatus === 'unknown') return row.status === 'unknown';
      return true;
    });
    if (isAllLiveProviders) return statusFiltered;
    return statusFiltered.filter((row) => matchesHostProviders(row.host, liveProviders));
  }, [liveResults, liveSecurlyStatus, isAllLiveProviders, liveProviders]);

  const liveSecurlyCategoryOptions = useMemo(() => {
    const countsMap = new Map<string, number>();
    let noneCount = 0;
    for (const row of liveStatusAndProviderResults) {
      if (row.securlyCategories.length === 0) {
        noneCount++;
      } else {
        for (const cat of row.securlyCategories) {
          countsMap.set(cat, (countsMap.get(cat) ?? 0) + 1);
        }
      }
    }
    const sorted = [...countsMap.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([name, count]) => ({ name, count }));
    return { sorted, noneCount };
  }, [liveStatusAndProviderResults]);

  const displayedLiveResults = useMemo(() => {
    if (isAllLiveSecurlyCategories) return liveStatusAndProviderResults;
    const selectedSet = new Set(liveSecurlyCategories);
    const includeNone = selectedSet.has('__none__');
    return liveStatusAndProviderResults.filter((row) => {
      if (row.securlyCategories.length === 0) return includeNone;
      return row.securlyCategories.some((cat) => selectedSet.has(cat));
    });
  }, [liveStatusAndProviderResults, isAllLiveSecurlyCategories, liveSecurlyCategories]);

  function handleLiveSecurlyStatusChange(next: LiveSecurlyStatusFilter) {
    setLiveSecurlyStatus(next);
    setLiveSecurlyCategories(['all']);
    setShowBlockedInLiveSearch(next !== 'unblocked');
  }

  function handleToggleShowBlockedSetting(next: boolean) {
    setShowBlockedInLiveSearch(next);
    setLiveSecurlyStatus(next ? 'all' : 'unblocked');
    setLiveSecurlyCategories(['all']);
  }

  const displayedSourceResults = useMemo(() => {
    let base = sourceResults;
    if (accountScanMeta && accountScanRepoFilter !== 'all') {
      const targetRepoLower = accountScanRepoFilter.toLowerCase();
      base = base.filter((row) => {
        const reasonLower = row.bucketReason.toLowerCase();
        const labelLower = row.label.toLowerCase();
        return (
          reasonLower.includes(`repo: ${targetRepoLower}`) ||
          reasonLower.includes(`, ${targetRepoLower}`) ||
          labelLower.startsWith(targetRepoLower)
        );
      });
    } else if (discordScanMeta && discordScanChannelFilter !== 'all') {
      const targetChanLower = discordScanChannelFilter.toLowerCase();
      base = base.filter((row) => {
        const reasonLower = row.bucketReason.toLowerCase();
        const labelLower = row.label.toLowerCase();
        return (
          reasonLower.includes(targetChanLower) ||
          labelLower.includes(targetChanLower)
        );
      });
    }
    if (isAllSourceProviders) return base;
    return base.filter((row) => matchesHostProviders(row.host, sourceProviders));
  }, [
    sourceResults,
    accountScanMeta,
    accountScanRepoFilter,
    discordScanMeta,
    discordScanChannelFilter,
    isAllSourceProviders,
    sourceProviders,
  ]);

  const activeTableResults =
    activeMode === 'liveSearch'
      ? displayedLiveResults
      : activeMode === 'sources'
        ? displayedSourceResults
        : displayedResults;

  function handleUnlockAdminPanel() {
    setAdminUnlocked(true);
    try {
      window.localStorage.setItem(ADMIN_PANEL_UNLOCKED_KEY, 'true');
    } catch {
      // ignore storage errors
    }
    setShowAdminUnlockPopup(true);
  }

  function handleAddLocalCustomSource(newSource: SourceDefinition) {
    setLocalCustomSources((prev) => {
      const next = [...prev.filter((s) => s.id !== newSource.id), { ...newSource, origin: 'local' as const }];
      writeStoredLocalSources(next);
      return next;
    });
    setSelectedSourceId(newSource.id);
    setSourceSearchPage(0);
    setErrorMessage(null);
  }

  function handleRemoveLocalCustomSource(sourceId: string) {
    setLocalCustomSources((prev) => {
      const next = prev.filter((s) => s.id !== sourceId);
      writeStoredLocalSources(next);
      return next;
    });
    if (selectedSourceId === sourceId) {
      setSelectedSourceId('dogeub');
      setSourceSearchPage(0);
    }
  }

  async function handleCreateLiveSource(input: {
    id: string;
    name: string;
    repoUrl: string;
    owner: string;
    repo: string;
    tagline: string;
    description: string;
    defaultBucket: 'proxy' | 'game';
  }) {
    if (!authUser) throw new Error('You must be signed in as an admin.');
    const path = `live_sources/${input.id}`;
    try {
      await setDoc(doc(db, 'live_sources', input.id), {
        id: input.id,
        name: input.name.trim().slice(0, 80),
        repoUrl: input.repoUrl.trim().slice(0, 200),
        owner: input.owner.trim().slice(0, 60),
        repo: input.repo.trim().slice(0, 100),
        tagline: input.tagline.trim().slice(0, 140),
        description: input.description.trim().slice(0, 400),
        defaultBucket: input.defaultBucket === 'game' ? 'game' : 'proxy',
        isPublished: true,
        createdByUid: authUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  }

  async function handleToggleLiveSourcePublished(sourceId: string, nextPublished: boolean) {
    const path = `live_sources/${sourceId}`;
    try {
      await updateDoc(doc(db, 'live_sources', sourceId), {
        isPublished: nextPublished,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }

  async function handleDeleteLiveSource(sourceId: string) {
    const path = `live_sources/${sourceId}`;
    try {
      await deleteDoc(doc(db, 'live_sources', sourceId));
      if (selectedSourceId === sourceId) {
        setSelectedSourceId('dogeub');
        setSourceSearchPage(0);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  }

  async function handleSaveSiteContent(next: SiteContentFields) {
    if (!authUser) throw new Error('You must be signed in as an admin.');
    const clean = sanitizeSiteContent(next);
    const path = 'site_content/main';
    try {
      await setDoc(doc(db, 'site_content', 'main'), {
        ...clean,
        updatedByUid: authUser.uid,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  }

  async function checkLinksInBatches(items: Array<{ url: string; label?: string }>) {
    if (items.length === 0) {
      setErrorMessage('No valid URLs or domains were found to check.');
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setErrorMessage(null);
    setIsChecking(true);
    setResults([]);
    setProgress({ completed: 0, total: items.length });

    try {
      let completed = 0;
      for (let i = 0; i < items.length; i += BATCH_SIZE) {
        if (controller.signal.aborted) break;
        const slice = items.slice(i, i + BATCH_SIZE);

        const res = await fetch('/api/securly/check-batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            links: slice,
            useremail: useremail.trim() || DEFAULT_EMAIL,
            extensionId,
          }),
        });

        if (!res.ok) {
          const payload = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(payload.error || `Securly check failed (HTTP ${res.status})`);
        }

        const data = (await res.json()) as CheckBatchResponse;
        completed += slice.length;
        setResults((prev) => [...prev, ...data.results]);
        setProgress({ completed, total: items.length });
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setErrorMessage(err instanceof Error ? err.message : 'Failed to check links.');
      }
    } finally {
      setIsChecking(false);
      abortRef.current = null;
    }
  }

  async function handleBulkCheckSubmit(e: React.FormEvent) {
    e.preventDefault();
    setExtractMeta(null);
    setActiveDocTabId('all');
    setCheckedTabScope(null);
    const sanitizedText = sanitizeBulkInputText(bulkText);
    if (sanitizedText !== bulkText) {
      setBulkText(sanitizedText);
    }
    const parsed = parseBulkLinks(sanitizedText);
    if (parsed.length === 0) {
      setErrorMessage('Paste at least one URL or domain (for example, coolmathgames.com).');
      return;
    }
    await checkLinksInBatches(parsed);
  }

  function handleSanitizeBulkInput() {
    const sanitizedText = sanitizeBulkInputText(bulkText);
    setBulkText(sanitizedText);
  }

  function handleBulkPaste(e: React.ClipboardEvent<HTMLTextAreaElement>) {
    const plainText = e.clipboardData.getData('text/plain');
    const htmlText = e.clipboardData.getData('text/html');
    const uriList = e.clipboardData.getData('text/uri-list');
    if (!plainText && !htmlText && !uriList) return;

    const extracted = extractBulkTextFromClipboard({
      plainText,
      htmlText,
      uriList,
    });
    if (extracted === plainText) return;

    e.preventDefault();
    const target = e.currentTarget;
    const start = target.selectionStart ?? bulkText.length;
    const end = target.selectionEnd ?? bulkText.length;
    const nextValue = `${bulkText.slice(0, start)}${extracted}${bulkText.slice(end)}`;
    setBulkText(nextValue);

    const nextCursor = start + extracted.length;
    requestAnimationFrame(() => {
      target.selectionStart = nextCursor;
      target.selectionEnd = nextCursor;
    });
  }

  async function handleExtractorSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = sourceUrl.trim();
    if (!trimmed) {
      setErrorMessage('Enter a public Google Document link or website URL.');
      return;
    }

    abortRef.current?.abort();
    setErrorMessage(null);
    setExtractMeta(null);
    setActiveDocTabId('all');
    setCheckedTabScope(null);
    setIsExtracting(true);
    setResults([]);
    setProgress(null);

    try {
      const res = await fetch('/api/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sourceUrl: trimmed }),
      });

      const payload = (await res.json()) as ExtractResponse & { error?: string };
      if (!res.ok) {
        throw new Error(payload.error || `Failed to scan URL (HTTP ${res.status})`);
      }

      const extractedText = payload.extractedText ?? '';
      const tabs = payload.tabs ?? [];
      setExtractMeta({
        title: payload.title,
        sourceType: payload.sourceType,
        pagesScanned: payload.pagesScanned,
        totalFound: payload.totalFound,
        sourceUrl: payload.sourceUrl,
        extractedText,
        extractedLinks: payload.links,
        tabs,
      });
      setCopiedDocText(false);
      setShowExtractedText(payload.links.length === 0 && Boolean(extractedText));

      if (payload.links.length === 0) {
        if (!extractedText) {
          setErrorMessage('No text or external links were found inside that document or webpage.');
        }
        setIsExtracting(false);
        return;
      }

      setIsExtracting(false);
      setCheckedTabScope('all');
      await checkLinksInBatches(
        payload.links.map((item) => ({
          url: item.url,
          label: item.label,
        })),
      );
    } catch (err) {
      setIsExtracting(false);
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to extract links from the provided URL.',
      );
    }
  }

  function handleSelectDocTab(tabId: string) {
    setActiveDocTabId(tabId);
    setCopiedDocText(false);
    if (tabId !== 'all' && extractMeta) {
      const targetTab = extractMeta.tabs.find((t) => t.id === tabId);
      if (targetTab && targetTab.linksCount === 0 && targetTab.extractedText) {
        setShowExtractedText(true);
      }
    }
  }

  async function handleCheckDocScope(scopeId: string) {
    if (!extractMeta) return;
    if (scopeId === 'all') {
      setActiveDocTabId('all');
      setCheckedTabScope('all');
      await checkLinksInBatches(
        extractMeta.extractedLinks.map((item) => ({
          url: item.url,
          label: item.label,
        })),
      );
      return;
    }

    const tab = extractMeta.tabs.find((t) => t.id === scopeId);
    if (!tab || tab.linksCount === 0) return;
    const tabUrlSet = new Set(tab.urls);
    const tabItems = extractMeta.extractedLinks.filter((item) => tabUrlSet.has(item.url));
    if (tabItems.length === 0) return;

    setCheckedTabScope(tab.id);
    await checkLinksInBatches(
      tabItems.map((item) => ({
        url: item.url,
        label: item.label,
      })),
    );
  }

  function handleStopChecking() {
    abortRef.current?.abort();
    setIsChecking(false);
  }

  async function handleCopyExtractedText() {
    if (!displayedExtractedText) return;
    try {
      await navigator.clipboard.writeText(displayedExtractedText);
      setCopiedDocText(true);
      setTimeout(() => setCopiedDocText(false), 2000);
    } catch {
      setShowExtractedText(true);
    }
  }

  function handleQuickCheckSample() {
    setActiveMode('bulk');
    setBulkText(SAMPLE_BULK_LINKS);
    setExtractMeta(null);
    setActiveDocTabId('all');
    setCheckedTabScope(null);
    setProxyDiscoverMeta(null);
    void checkLinksInBatches(parseBulkLinks(SAMPLE_BULK_LINKS));
  }

  async function handleFindProxies() {
    abortRef.current?.abort();
    setErrorMessage(null);
    setExtractMeta(null);
    setActiveDocTabId('all');
    setCheckedTabScope(null);
    setProxyDiscoverMeta(null);
    setIsFindingProxies(true);
    setResults([]);
    setProgress(null);

    try {
      const res = await fetch('/api/proxies/find', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const payload = (await res.json()) as FindProxiesResponse & { error?: string };
      if (!res.ok) {
        throw new Error(payload.error || `Failed to find proxy links (HTTP ${res.status})`);
      }

      setProxyDiscoverMeta({
        totalFound: payload.totalFound,
        sourcesChecked: payload.sourcesChecked,
      });

      if (payload.links.length === 0) {
        setErrorMessage('No proxy or game links were found from internet sources.');
        setIsFindingProxies(false);
        return;
      }

      setActiveMode('bulk');
      setBulkText(payload.links.map((item) => item.url).join('\n'));
      setIsFindingProxies(false);

      await checkLinksInBatches(
        payload.links.map((item) => ({
          url: item.url,
          label: item.label,
        })),
      );
    } catch (err) {
      setIsFindingProxies(false);
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Unable to search the internet for proxy and game links.',
      );
    }
  }

  async function executeLiveWebSearch(options: {
    append: boolean;
    nextPage: number;
    providersOverride?: HostProviderFilter[];
  }) {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const effectiveProviders = options.providersOverride ?? liveProviders;
    const isAllSelected = effectiveProviders.includes('all');
    const effectiveLabel = formatHostProvidersLabel(effectiveProviders);

    setErrorMessage(null);
    setIsLiveSearching(true);
    setLiveSearchRound(1);
    if (!options.append) {
      setLiveResults([]);
    }

    const includeBlocked = showBlockedInLiveSearch || liveSecurlyStatus !== 'unblocked';
    let currentPage = options.nextPage;
    let runningHosts = [...seenLiveHosts];
    let runningUrls = [...seenLiveUrls];
    let totalScanned = 0;
    let totalFilteredOut = 0;
    let totalShutDown = 0;
    let totalLowSubstance = 0;
    let round = 0;
    let consecutiveZeroScan = 0;
    let foundAny = false;
    let stoppedReason: 'found' | 'single' | 'exhausted' | 'max_pages' = 'single';

    try {
      while (!controller.signal.aborted) {
        round++;
        setLiveSearchRound(round);

        const res = await fetch('/api/search/live', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            query: liveQuery.trim(),
            focus: liveFocus,
            providers: effectiveProviders,
            provider: effectiveProviders.length === 1 ? effectiveProviders[0] : 'all',
            githubIoOnly:
              effectiveProviders.length === 1 && effectiveProviders[0] === 'github_io',
            showBlocked: includeBlocked,
            page: currentPage,
            excludeHosts: runningHosts,
            excludeUrls: runningUrls,
            useremail: useremail.trim() || DEFAULT_EMAIL,
            extensionId,
          }),
        });

        const payload = (await res.json()) as LiveSearchResponse & { error?: string };
        if (!res.ok) {
          throw new Error(payload.error || `Live search failed (HTTP ${res.status})`);
        }

        const filteredPayloadResults = includeBlocked
          ? payload.results
          : payload.results.filter((item) => item.status === 'allowed');

        const visibleMatches = filteredPayloadResults.filter((row) => {
          if (liveSecurlyStatus === 'unblocked' && row.status !== 'allowed') return false;
          if (liveSecurlyStatus === 'blocked' && row.status !== 'blocked' && row.status !== 'warned') {
            return false;
          }
          if (liveSecurlyStatus === 'unknown' && row.status !== 'unknown') return false;
          if (!isAllSelected && !matchesHostProviders(row.host, effectiveProviders)) return false;
          return true;
        });

        // Persist all checked hosts & URLs (both unblocked and blocked) so they are never shown again
        const nextHostsSet = new Set(runningHosts);
        for (const h of payload.checkedHosts ?? []) {
          nextHostsSet.add(h);
        }
        runningHosts = [...nextHostsSet].slice(-MAX_SEEN_HISTORY);
        setSeenLiveHosts(runningHosts);
        writeStoredHistory(SEEN_LIVE_HOSTS_KEY, runningHosts);

        const nextUrlsSet = new Set(runningUrls);
        for (const u of payload.checkedUrls ?? []) {
          nextUrlsSet.add(u);
        }
        runningUrls = [...nextUrlsSet].slice(-MAX_SEEN_HISTORY);
        setSeenLiveUrls(runningUrls);
        writeStoredHistory(SEEN_LIVE_URLS_KEY, runningUrls);

        const nextPageToTry = payload.page + 1;
        setLiveSearchPage(nextPageToTry);

        totalScanned += payload.scannedCount;
        totalFilteredOut += payload.filteredOutCount;
        totalShutDown += payload.shutDownFilteredCount ?? 0;
        totalLowSubstance += payload.lowSubstanceFilteredCount ?? 0;

        if (filteredPayloadResults.length > 0) {
          if (options.append || round > 1) {
            setLiveResults((prev) => {
              const existingKeys = new Set(prev.map((r) => r.url.toLowerCase()));
              const additions = filteredPayloadResults.filter(
                (r) => !existingKeys.has(r.url.toLowerCase()),
              );
              return [...prev, ...additions];
            });
          } else {
            setLiveResults(filteredPayloadResults);
          }
        }

        setLiveSearchMeta({
          query: payload.query,
          providers: payload.providers ?? effectiveProviders,
          githubIoOnly: payload.githubIoOnly,
          unblockedFound: filteredPayloadResults.filter((i) => i.status === 'allowed').length,
          scannedCount: totalScanned,
          filteredOutCount: totalFilteredOut,
          shutDownFilteredCount: totalShutDown,
          lowSubstanceFilteredCount: totalLowSubstance,
          sourcesChecked: payload.sourcesChecked,
        });

        if (visibleMatches.length > 0) {
          foundAny = true;
          stoppedReason = 'found';
          break;
        }

        if (!keepSearchOpenRef.current) {
          stoppedReason = 'single';
          break;
        }

        if (payload.scannedCount === 0) {
          consecutiveZeroScan++;
        } else {
          consecutiveZeroScan = 0;
        }

        if (nextPageToTry > MAX_AUTO_SEARCH_PAGE) {
          stoppedReason = 'max_pages';
          break;
        }
        if (consecutiveZeroScan >= MAX_CONSECUTIVE_ZERO_SCAN_ROUNDS) {
          stoppedReason = 'exhausted';
          break;
        }

        currentPage = nextPageToTry;
        await abortableDelay(350, controller.signal);
      }

      if (!foundAny && !controller.signal.aborted) {
        const providerNote = isAllSelected ? '' : ` on ${effectiveLabel}`;
        const roundNote = round > 1 ? ` across ${round} rounds` : '';
        if (stoppedReason === 'max_pages') {
          setErrorMessage(
            `Scanned ${totalScanned} unseen sites${providerNote}${roundNote} and reached the end of available search pages without finding a matching link. Try resetting seen-sites history, switching host providers, or changing your keyword.`,
          );
        } else if (stoppedReason === 'exhausted') {
          setErrorMessage(
            `No more unseen sites were returned${providerNote}${roundNote} (${totalScanned} checked total). Try resetting seen-sites history, switching host providers, or using a different keyword.`,
          );
        } else {
          setErrorMessage(
            totalScanned > 0
              ? `Checked ${totalScanned} unseen sites${providerNote} (${totalFilteredOut} blocked by Securly, ${totalShutDown} shut down or offline, ${totalLowSubstance} text-only/empty) and found no active sites. Try switching host providers, searching again, or enabling show blocked in settings.`
              : `No unseen sites matched that search round${providerNote}. Try switching host providers, using a different keyword, or resetting your seen-sites history.`,
          );
        }
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setErrorMessage(
          err instanceof Error ? err.message : 'Unable to complete live web search.',
        );
      }
    } finally {
      setIsLiveSearching(false);
      setLiveSearchRound(0);
      abortRef.current = null;
    }
  }

  function handleLiveSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    void executeLiveWebSearch({ append: false, nextPage: liveSearchPage });
  }

  function handleResetSeenHistory() {
    setSeenLiveHosts([]);
    setSeenLiveUrls([]);
    setLiveSearchPage(0);
    setLiveSearchMeta(null);
    setErrorMessage(null);
    writeStoredHistory(SEEN_LIVE_HOSTS_KEY, []);
    writeStoredHistory(SEEN_LIVE_URLS_KEY, []);
  }

  async function executeSourceSearch(options: {
    append: boolean;
    nextPage: number;
    providersOverride?: HostProviderFilter[];
  }) {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const effectiveProviders = options.providersOverride ?? sourceProviders;
    const isAllSelected = effectiveProviders.includes('all');
    const effectiveLabel = formatHostProvidersLabel(effectiveProviders);
    const isCustomSource = activeSource.origin === 'local' || activeSource.origin === 'live';

    setErrorMessage(null);
    setAccountScanMeta(null);
    setAccountScanRepoFilter('all');
    setDiscordScanMeta(null);
    setDiscordScanChannelFilter('all');
    setIsSourceSearching(true);
    setSourceSearchRound(1);
    if (!options.append) {
      setSourceResults([]);
    }

    let currentPage = options.nextPage;
    let runningHosts = [...seenSourceHosts];
    let runningUrls = [...seenSourceUrls];
    let totalScanned = 0;
    let totalFilteredOut = 0;
    let totalShutDown = 0;
    let totalRejectedMismatch = 0;
    let totalGithubMatches = 0;
    let totalWebMatches = 0;
    let totalIdenticalMatches = 0;
    let round = 0;
    let consecutiveZeroScan = 0;
    let foundAny = false;
    let lastSourceName = activeSource.name;
    let stoppedReason: 'found' | 'single' | 'exhausted' | 'max_pages' = 'single';

    try {
      while (!controller.signal.aborted) {
        round++;
        setSourceSearchRound(round);

        const res = await fetch('/api/sources/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            sourceId: activeSource.id,
            customSource: isCustomSource
              ? {
                  id: activeSource.id,
                  name: activeSource.name,
                  repoUrl: activeSource.repoUrl,
                  tagline: activeSource.tagline,
                  description: activeSource.description,
                  defaultBucket: activeSource.defaultBucket ?? 'proxy',
                }
              : undefined,
            query: sourceQuery.trim(),
            providers: effectiveProviders,
            provider: effectiveProviders.length === 1 ? effectiveProviders[0] : 'all',
            identicalCodeOnly: sourceIdenticalCodeOnly,
            page: currentPage,
            excludeHosts: runningHosts,
            excludeUrls: runningUrls,
            useremail: useremail.trim() || DEFAULT_EMAIL,
            extensionId,
          }),
        });

        const payload = (await res.json()) as SourceSearchResponse & { error?: string };
        if (!res.ok) {
          throw new Error(payload.error || `Source lookup failed (HTTP ${res.status})`);
        }

        lastSourceName = payload.source.name;
        const freshUnblocked = payload.results.filter((item) => item.status === 'allowed');

        const nextHostsSet = new Set(runningHosts);
        for (const h of payload.checkedHosts ?? []) {
          nextHostsSet.add(h);
        }
        runningHosts = [...nextHostsSet].slice(-MAX_SEEN_HISTORY);
        setSeenSourceHosts(runningHosts);
        writeStoredHistory(SEEN_SOURCE_HOSTS_KEY, runningHosts);

        const nextUrlsSet = new Set(runningUrls);
        for (const u of payload.checkedUrls ?? []) {
          nextUrlsSet.add(u);
        }
        runningUrls = [...nextUrlsSet].slice(-MAX_SEEN_HISTORY);
        setSeenSourceUrls(runningUrls);
        writeStoredHistory(SEEN_SOURCE_URLS_KEY, runningUrls);

        const nextPageToTry = payload.page + 1;
        setSourceSearchPage(nextPageToTry);

        totalScanned += payload.scannedCount;
        totalFilteredOut += payload.filteredOutCount;
        totalShutDown += payload.shutDownFilteredCount ?? 0;
        totalRejectedMismatch += payload.rejectedMismatchCount ?? 0;
        totalGithubMatches += payload.githubMatchesCount ?? 0;
        totalWebMatches += payload.webMatchesCount ?? 0;
        totalIdenticalMatches += payload.identicalMatchesCount ?? 0;

        if (freshUnblocked.length > 0) {
          if (options.append || round > 1) {
            setSourceResults((prev) => {
              const existingKeys = new Set(prev.map((r) => r.url.toLowerCase()));
              const additions = freshUnblocked.filter(
                (r) => !existingKeys.has(r.url.toLowerCase()),
              );
              return [...prev, ...additions];
            });
          } else {
            setSourceResults(freshUnblocked);
          }
        }

        setSourceSearchMeta({
          sourceName: payload.source.name,
          repoUrl: payload.source.repoUrl,
          query: payload.query,
          providers: payload.providers ?? effectiveProviders,
          identicalCodeOnly: payload.identicalCodeOnly ?? sourceIdenticalCodeOnly,
          fingerprintSourceUrl: payload.fingerprintSourceUrl ?? null,
          fingerprintSignalsCount: payload.fingerprintSignalsCount ?? 0,
          identicalMatchesCount: totalIdenticalMatches,
          searchStage: payload.searchStage ?? 'web_search',
          sourcePageCheckedCount: payload.sourcePageCheckedCount ?? 0,
          sourcePageMatchesCount: payload.sourcePageMatchesCount ?? 0,
          unblockedFound: freshUnblocked.length,
          githubMatchesCount: totalGithubMatches,
          webMatchesCount: totalWebMatches,
          scannedCount: totalScanned,
          filteredOutCount: totalFilteredOut,
          shutDownFilteredCount: totalShutDown,
          rejectedMismatchCount: totalRejectedMismatch,
          sourcesChecked: payload.sourcesChecked,
        });

        if (freshUnblocked.length > 0) {
          foundAny = true;
          stoppedReason = 'found';
          break;
        }

        if (!keepSearchOpenRef.current) {
          stoppedReason = 'single';
          break;
        }

        if (payload.scannedCount === 0) {
          consecutiveZeroScan++;
        } else {
          consecutiveZeroScan = 0;
        }

        if (nextPageToTry > MAX_AUTO_SEARCH_PAGE) {
          stoppedReason = 'max_pages';
          break;
        }
        if (consecutiveZeroScan >= MAX_CONSECUTIVE_ZERO_SCAN_ROUNDS) {
          stoppedReason = 'exhausted';
          break;
        }

        currentPage = nextPageToTry;
        await abortableDelay(350, controller.signal);
      }

      if (!foundAny && !controller.signal.aborted) {
        const providerNote = isAllSelected ? '' : ` on ${effectiveLabel}`;
        const roundNote = round > 1 ? ` across ${round} rounds` : '';
        if (stoppedReason === 'max_pages') {
          setErrorMessage(
            `Checked ${totalScanned} unseen ${lastSourceName} candidates${providerNote}${roundNote} and reached the end of available pages without finding an active unblocked link. Try resetting source history, adjusting host providers, or switching to Broad Name + Code.`,
          );
        } else if (stoppedReason === 'exhausted') {
          setErrorMessage(
            `No more unseen ${lastSourceName} candidates were found${providerNote}${roundNote} (${totalScanned} checked total). Try resetting source history, adjusting host providers, or switching to Broad Name + Code.`,
          );
        } else {
          setErrorMessage(
            totalScanned > 0
              ? `Checked ${totalScanned} unseen ${lastSourceName} candidates${providerNote} (${totalFilteredOut} blocked by Securly, ${totalShutDown} offline/shut down, ${totalRejectedMismatch} non-${lastSourceName} skipped) and found no active unblocked links. Try fetching the next page, adjusting host providers, or resetting source history.`
              : `No new ${lastSourceName} links were found${providerNote}. Try adjusting host providers, clearing the text filter, or resetting source history.`,
          );
        }
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setErrorMessage(
          err instanceof Error ? err.message : 'Unable to fetch links from that source.',
        );
      }
    } finally {
      setIsSourceSearching(false);
      setSourceSearchRound(0);
      abortRef.current = null;
    }
  }

  function handleSourceSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    void executeSourceSearch({ append: false, nextPage: sourceSearchPage });
  }

  async function handleScanGitHubAccount() {
    const trimmed = accountScanInput.trim();
    if (!trimmed) {
      setErrorMessage(
        'Enter a GitHub username or profile link (e.g. xorynix or https://github.com/xorynix).',
      );
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setErrorMessage(null);
    setSourceSearchMeta(null);
    setAccountScanMeta(null);
    setAccountScanRepoFilter('all');
    setDiscordScanMeta(null);
    setDiscordScanChannelFilter('all');
    setSourceResults([]);
    setIsScanningAccount(true);

    try {
      const res = await fetch('/api/sources/account-scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          account: trimmed,
          useremail: useremail.trim() || DEFAULT_EMAIL,
          extensionId,
        }),
      });
      const payload = (await res.json()) as GitHubAccountScanResponse & { error?: string };
      if (!res.ok) {
        throw new Error(payload.error || `GitHub account scan failed (HTTP ${res.status})`);
      }

      setSourceResults(payload.results);
      setAccountScanMeta({
        account: payload.account,
        accountUrl: payload.accountUrl,
        totalReposFound: payload.totalReposFound,
        reposScanned: payload.reposScanned,
        totalLinks: payload.totalLinks,
        unblockedCount: payload.unblockedCount,
        blockedCount: payload.blockedCount,
        reposSummary: payload.reposSummary,
      });

      if (payload.results.length === 0) {
        setErrorMessage(
          `Scanned ${payload.reposScanned} public repositories for @${payload.account} and found no external links.`,
        );
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setErrorMessage(
          err instanceof Error ? err.message : 'Unable to scan that GitHub account.',
        );
      }
    } finally {
      setIsScanningAccount(false);
      abortRef.current = null;
    }
  }

  async function handleScanDiscordServer() {
    const trimmed = discordScanInput.trim();
    if (!trimmed) {
      setErrorMessage(
        'Enter a Discord invite link (e.g. https://discord.gg/unblock) or discord.com/channels/... link.',
      );
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setErrorMessage(null);
    setSourceSearchMeta(null);
    setAccountScanMeta(null);
    setAccountScanRepoFilter('all');
    setDiscordScanMeta(null);
    setDiscordScanChannelFilter('all');
    setSourceResults([]);
    setIsScanningDiscord(true);

    try {
      const res = await fetch('/api/sources/discord-scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          discordLink: trimmed,
          token: discordTokenInput.trim() || undefined,
          useremail: useremail.trim() || DEFAULT_EMAIL,
          extensionId,
        }),
      });
      const payload = (await res.json()) as DiscordServerScanResponse & { error?: string };
      if (!res.ok) {
        throw new Error(payload.error || `Discord server scan failed (HTTP ${res.status})`);
      }

      setSourceResults(payload.results);
      setDiscordScanMeta({
        discordUrl: payload.discordUrl,
        guildId: payload.guildId,
        guildName: payload.guildName,
        guildDescription: payload.guildDescription,
        guildIconUrl: payload.guildIconUrl,
        memberCount: payload.memberCount,
        usedToken: payload.usedToken,
        channelsScanned: payload.channelsScanned,
        messagesScanned: payload.messagesScanned,
        totalLinks: payload.totalLinks,
        unblockedCount: payload.unblockedCount,
        blockedCount: payload.blockedCount,
        channelsSummary: payload.channelsSummary,
        note: payload.note,
      });

      if (payload.results.length === 0) {
        setErrorMessage(
          `Scanned ${payload.guildName} and found no external links.${payload.note ? ` ${payload.note}` : ''}`,
        );
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setErrorMessage(
          err instanceof Error ? err.message : 'Unable to scan that Discord server.',
        );
      }
    } finally {
      setIsScanningDiscord(false);
      abortRef.current = null;
    }
  }

  function handleResetSourceHistory() {
    setSeenSourceHosts([]);
    setSeenSourceUrls([]);
    setSourceSearchPage(0);
    setSourceSearchMeta(null);
    setErrorMessage(null);
    writeStoredHistory(SEEN_SOURCE_HOSTS_KEY, []);
    writeStoredHistory(SEEN_SOURCE_URLS_KEY, []);
  }

  function handleUpdateBucket(id: string, bucket: LinkBucket) {
    const updater = (prev: CheckedLinkResult[]) =>
      prev.map((row) =>
        row.id === id
          ? {
              ...row,
              bucket,
              bucketReason: 'Manually assigned',
            }
          : row,
      );
    if (activeMode === 'liveSearch') {
      setLiveResults(updater);
    } else if (activeMode === 'sources') {
      setSourceResults(updater);
    } else {
      setResults(updater);
    }
  }

  if (showStartScreen) {
    return (
      <StartScreen
        appTitle={siteContent.appTitle}
        onEnter={() => setShowStartScreen(false)}
      />
    );
  }

  return (
    <div id="top" className="min-h-screen bg-slate-50 text-slate-900">
      <Header
        activeMode={activeMode}
        onSelectMode={(mode) => {
          setActiveMode(mode);
          setErrorMessage(null);
        }}
        useremail={useremail}
        setUseremail={setUseremail}
        extensionId={extensionId}
        setExtensionId={setExtensionId}
        showBlockedInLiveSearch={showBlockedInLiveSearch}
        setShowBlockedInLiveSearch={handleToggleShowBlockedSetting}
        keepSearchOpenTilFindLink={keepSearchOpenTilFindLink}
        setKeepSearchOpenTilFindLink={handleSetKeepSearchOpen}
        appTitle={siteContent.appTitle}
        linkChecksTabLabel={siteContent.linkChecksTabLabel}
        secretTabLabel={siteContent.secretTabLabel}
        adminUnlocked={adminUnlocked}
        isAdmin={isAdmin}
        onOpenAdminPanel={() => setShowAdminPanelModal(true)}
      />

      {/* Admin On-Page Live Edit Toolbar */}
      {isAdmin && inlineEditMode && (
        <div className="border-b border-blue-200 bg-blue-50 px-6 py-2.5 text-xs text-blue-900">
          <div className="mx-auto flex max-w-[1360px] flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-medium">
              <Pencil className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
              <span>
                On-Page Live Edit Mode active — click any edit button below to update live site
                text for all visitors.
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowAdminPanelModal(true)}
                className="rounded-md border border-blue-300 bg-white px-2.5 py-1 font-semibold text-blue-700 hover:bg-blue-100"
              >
                Open Full Editor
              </button>
              <button
                type="button"
                onClick={() => setInlineEditMode(false)}
                className="rounded-md bg-blue-600 px-2.5 py-1 font-semibold text-white hover:bg-blue-700"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {activeMode === 'proxy' ? (
        <SecretThingShell
          initialUrl={pendingProxyUrl}
          onConsumeInitialUrl={() => setPendingProxyUrl(null)}
          onUnlockAdminPanel={handleUnlockAdminPanel}
          secretTitle={siteContent.secretTitle}
          secretSubtitle={siteContent.secretSubtitle}
        />
      ) : (
        <main className="mx-auto max-w-[1360px] px-6 py-8">
        {/* Optional Live Announcement Banner */}
        {siteContent.announcementBanner.trim().length > 0 && (
          <div
            role="status"
            className="mb-5 flex items-center justify-between gap-3 rounded-lg border border-blue-200 bg-blue-50/80 px-4 py-2.5 text-xs font-medium text-blue-900"
          >
            <span>{siteContent.announcementBanner}</span>
            {isAdmin && inlineEditMode && (
              <button
                type="button"
                onClick={() => setShowAdminPanelModal(true)}
                className="inline-flex items-center gap-1 rounded border border-blue-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-blue-700 hover:bg-blue-100 shrink-0"
              >
                <Pencil className="h-3 w-3" aria-hidden="true" />
                <span>Edit</span>
              </button>
            )}
          </div>
        )}

        {/* Intro Block */}
        <div className="max-w-3xl">
          <div className="flex items-start gap-2">
            <h1 className="font-display text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl [text-wrap:balance]">
              {siteContent.heroTitle}
            </h1>
            {isAdmin && inlineEditMode && (
              <button
                type="button"
                onClick={() => setShowAdminPanelModal(true)}
                title="Edit live heading"
                className="mt-1 inline-flex items-center gap-1 rounded-md border border-blue-300 bg-blue-50 px-2 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-100 shrink-0"
              >
                <Pencil className="h-3 w-3" aria-hidden="true" />
                <span>Edit</span>
              </button>
            )}
          </div>
          {siteContent.heroSubtitle && (
            <p className="mt-2.5 text-base text-slate-600 leading-relaxed">
              {siteContent.heroSubtitle}
            </p>
          )}
        </div>

        {/* Main Workspace Panel */}
        <section
          id="workspace"
          className="mt-7 rounded-xl border border-slate-200 bg-white p-6"
        >
          {/* Mode Switcher + Securly Profile Settings */}
          <div className="flex flex-col gap-4 border-b border-slate-200 pb-5 lg:flex-row lg:items-center lg:justify-between">
            <div
              role="tablist"
              aria-label="Workspace mode"
              className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1 self-start"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeMode === 'bulk'}
                onClick={() => {
                  setActiveMode('bulk');
                  setErrorMessage(null);
                }}
                className={`inline-flex items-center gap-2 rounded-md px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  activeMode === 'bulk'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <ListChecks className="h-4 w-4" aria-hidden="true" />
                <span>{siteContent.bulkTabLabel}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeMode === 'extractor'}
                onClick={() => {
                  setActiveMode('extractor');
                  setErrorMessage(null);
                }}
                className={`inline-flex items-center gap-2 rounded-md px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  activeMode === 'extractor'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <FileText className="h-4 w-4" aria-hidden="true" />
                <span>{siteContent.extractorTabLabel}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeMode === 'liveSearch'}
                onClick={() => {
                  setActiveMode('liveSearch');
                  setErrorMessage(null);
                }}
                className={`inline-flex items-center gap-2 rounded-md px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  activeMode === 'liveSearch'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Search className="h-4 w-4" aria-hidden="true" />
                <span>{siteContent.liveSearchTabLabel}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeMode === 'sources'}
                onClick={() => {
                  setActiveMode('sources');
                  setErrorMessage(null);
                }}
                className={`inline-flex items-center gap-2 rounded-md px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  activeMode === 'sources'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Layers className="h-4 w-4" aria-hidden="true" />
                <span>{siteContent.sourcesTabLabel}</span>
              </button>
            </div>

            {/* Securly Policy Target Controls + Find Proxy Action */}
            <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
              <label className="flex items-center gap-2 text-xs font-medium text-slate-600">
                <span className="whitespace-nowrap">{siteContent.schoolEmailLabel}</span>
                <input
                  type="email"
                  value={useremail}
                  onChange={(e) => setUseremail(e.target.value)}
                  placeholder="student@school.org"
                  className="w-48 rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
                />
              </label>

              <label className="flex items-center gap-2 text-xs font-medium text-slate-600">
                <span className="whitespace-nowrap">{siteContent.extensionLabel}</span>
                <select
                  value={extensionId}
                  onChange={(e) => setExtensionId(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
                >
                  {EXTENSION_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>

              <button
                type="button"
                onClick={handleFindProxies}
                disabled={
                  isFindingProxies ||
                  isExtracting ||
                  isChecking ||
                  isLiveSearching ||
                  isSourceSearching
                }
                className="inline-flex items-center gap-2 rounded-lg border border-slate-900 bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-200 disabled:text-slate-500 whitespace-nowrap shrink-0"
              >
                {isFindingProxies ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    <span>Finding Proxies &amp; Games...</span>
                  </>
                ) : (
                  <>
                    <Compass className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{siteContent.findProxyButtonLabel}</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {proxyDiscoverMeta && (
            <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-slate-600">
              <span className="font-semibold text-slate-900">
                Internet Discovery (GitHub.io, Rammerhead, Ultraviolet, Void Network, Fern &amp;
                Games)
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums font-medium text-slate-800">
                {proxyDiscoverMeta.totalFound} links found
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                {proxyDiscoverMeta.sourcesChecked.length} live sources scanned
              </span>
            </div>
          )}

          {/* Active Input Form */}
          {activeMode === 'bulk' ? (
            <form onSubmit={handleBulkCheckSubmit} className="mt-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="bulk-links-input"
                  className="text-sm font-semibold text-slate-900"
                >
                  {siteContent.bulkTitle}
                </label>
                <div className="flex items-center gap-3 text-xs text-slate-500">
                  <span className="tabular-nums">
                    {parsedBulkPreview.length} unique{' '}
                    {parsedBulkPreview.length === 1 ? 'link' : 'links'} detected
                  </span>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => setBulkText(SAMPLE_BULK_LINKS)}
                    className="font-medium text-blue-600 hover:text-blue-700"
                  >
                    Load Sample Links
                  </button>
                  {bulkText.trim() && (
                    <>
                      <span aria-hidden="true">·</span>
                      <button
                        type="button"
                        onClick={handleSanitizeBulkInput}
                        className="font-medium text-slate-700 hover:text-slate-900"
                      >
                        Sanitize URLs
                      </button>
                      <span aria-hidden="true">·</span>
                      <button
                        type="button"
                        onClick={() => setBulkText('')}
                        className="font-medium text-slate-600 hover:text-slate-900"
                      >
                        Clear Input
                      </button>
                    </>
                  )}
                </div>
              </div>

              <textarea
                id="bulk-links-input"
                rows={7}
                value={bulkText}
                onChange={(e) => setBulkText(e.target.value)}
                onPaste={handleBulkPaste}
                placeholder={
                  'Paste one link per line, comma-separated, or raw text containing URLs:\nhttps://coolmathgames.com\nhttps://rammerhead.org\npoki.com\nnetflix.com'
                }
                className="mt-2.5 w-full rounded-lg border border-slate-200 bg-slate-50/50 p-3.5 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/15"
              />

              <div className="mt-4 flex flex-wrap items-center justify-between gap-4">
                <p className="text-xs text-slate-500">{siteContent.bulkSubtitle}</p>

                <div className="flex items-center gap-3">
                  {isChecking && (
                    <button
                      type="button"
                      onClick={handleStopChecking}
                      className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                    >
                      <Square className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Stop</span>
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={isChecking || parsedBulkPreview.length === 0}
                    className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500 whitespace-nowrap shrink-0"
                  >
                    {isChecking ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        <span>Checking Links...</span>
                      </>
                    ) : (
                      <>
                        <Play className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>
                          {siteContent.bulkButtonLabel} ({parsedBulkPreview.length})
                        </span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </form>
          ) : activeMode === 'extractor' ? (
            <form onSubmit={handleExtractorSubmit} className="mt-5">
              <label
                htmlFor="source-url-input"
                className="text-sm font-semibold text-slate-900"
              >
                {siteContent.extractorTitle}
              </label>
              <p className="mt-1 text-xs text-slate-500">{siteContent.extractorSubtitle}</p>

              <div className="mt-3 flex flex-col gap-3 sm:flex-row">
                <div className="relative flex-1">
                  <Globe
                    className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                    aria-hidden="true"
                  />
                  <input
                    id="source-url-input"
                    type="text"
                    value={sourceUrl}
                    onChange={(e) => setSourceUrl(e.target.value)}
                    placeholder="https://docs.google.com/document/d/... , https://discord.gg/... , or https://example.com/links"
                    className="w-full rounded-lg border border-slate-200 bg-slate-50/50 py-2.5 pl-10 pr-4 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/15"
                  />
                </div>

                <div className="flex items-center gap-2.5 shrink-0">
                  {isChecking && (
                    <button
                      type="button"
                      onClick={handleStopChecking}
                      className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                    >
                      <Square className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Stop</span>
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={isExtracting || isChecking || !sourceUrl.trim()}
                    className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500 whitespace-nowrap shrink-0"
                  >
                    {isExtracting ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        <span>Scanning Source...</span>
                      </>
                    ) : isChecking ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        <span>Checking Extracted Links...</span>
                      </>
                    ) : (
                      <>
                        <Play className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{siteContent.extractorButtonLabel}</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {extractMeta && (
                <div className="mt-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                      <span className="font-semibold text-slate-900">{extractMeta.title}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {extractMeta.sourceType === 'google_doc'
                          ? 'Google Document'
                          : extractMeta.sourceType === 'google_sheet'
                            ? 'Google Sheet'
                            : 'Website'}
                      </span>
                      {extractMeta.pagesScanned && extractMeta.pagesScanned > 1 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums font-medium text-slate-700">
                            {extractMeta.pagesScanned} pages/tabs scanned
                          </span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums font-medium text-slate-800">
                        {activeDocTab
                          ? `${activeDocTab.linksCount} links in tab`
                          : `${extractMeta.totalFound} links extracted`}
                      </span>
                      {displayedExtractedText && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums text-slate-600">
                            {displayedExtractedText.length.toLocaleString()} chars of text
                          </span>
                        </>
                      )}
                    </div>

                    {displayedExtractedText && (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={handleCopyExtractedText}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
                        >
                          {copiedDocText ? (
                            <>
                              <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                              <span className="text-emerald-700">Copied Text</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>
                                {activeDocTab ? 'Copy Tab Text' : 'Copy Document Text'}
                              </span>
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => setShowExtractedText((prev) => !prev)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
                        >
                          <span>{showExtractedText ? 'Hide Text' : 'View Text'}</span>
                          {showExtractedText ? (
                            <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                        </button>
                      </div>
                    )}
                  </div>

                  {extractMeta.tabs.length > 1 && (
                    <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2.5">
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                          <span className="font-semibold text-slate-900">Document Tabs</span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">
                            {extractMeta.tabs.length} tabs found
                          </span>
                          {activeDocTab && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono text-[11px] text-slate-500">
                                {activeDocTab.tabUrl.replace(/^https?:\/\//, '')}
                              </span>
                            </>
                          )}
                        </div>

                        <div className="flex items-center gap-2">
                          {activeDocTab &&
                            activeDocTab.linksCount > 0 &&
                            checkedTabScope !== activeDocTab.id && (
                              <button
                                type="button"
                                onClick={() => void handleCheckDocScope(activeDocTab.id)}
                                className="inline-flex items-center gap-1.5 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700 transition-colors hover:bg-blue-100 whitespace-nowrap shrink-0 tabular-nums"
                              >
                                <Play className="h-3 w-3" aria-hidden="true" />
                                <span>Check Only This Tab ({activeDocTab.linksCount})</span>
                              </button>
                            )}
                          {checkedTabScope !== 'all' && extractMeta.totalFound > 0 && (
                            <button
                              type="button"
                              onClick={() => void handleCheckDocScope('all')}
                              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0 tabular-nums"
                            >
                              <Play className="h-3 w-3" aria-hidden="true" />
                              <span>Check All Tabs ({extractMeta.totalFound})</span>
                            </button>
                          )}
                        </div>
                      </div>

                      <div
                        role="tablist"
                        aria-label="Extracted document tabs"
                        className="mt-2.5 flex max-h-40 flex-wrap gap-1.5 overflow-y-auto pr-1"
                      >
                        <button
                          type="button"
                          role="tab"
                          aria-selected={activeDocTabId === 'all'}
                          onClick={() => handleSelectDocTab('all')}
                          className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                            activeDocTabId === 'all'
                              ? 'border-blue-600 bg-blue-600 text-white'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          <span>All Tabs ({extractMeta.totalFound})</span>
                        </button>

                        {extractMeta.tabs.map((tab) => {
                          const isSelected = activeDocTabId === tab.id;
                          return (
                            <button
                              key={tab.id}
                              type="button"
                              role="tab"
                              aria-selected={isSelected}
                              title={tab.tabUrl}
                              onClick={() => handleSelectDocTab(tab.id)}
                              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                                isSelected
                                  ? 'border-blue-600 bg-blue-600 text-white'
                                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                              }`}
                            >
                              <span>
                                {tab.index + 1}. {tab.title}
                              </span>
                              <span
                                className={
                                  isSelected ? 'text-blue-100' : 'text-slate-400'
                                }
                              >
                                ({tab.linksCount})
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {showExtractedText && displayedExtractedText && (
                    <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                      {extractMeta.totalFound === 0 && (
                        <p className="mb-2 text-xs text-slate-600">
                          No external links were detected, but the document text was extracted below.
                        </p>
                      )}
                      <textarea
                        readOnly
                        rows={7}
                        value={displayedExtractedText}
                        aria-label="Extracted document text"
                        onFocus={(e) => e.currentTarget.select()}
                        className="w-full rounded-md border border-slate-200 bg-white p-3 font-mono text-xs leading-relaxed text-slate-800 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
                      />
                    </div>
                  )}
                </div>
              )}
            </form>
          ) : activeMode === 'liveSearch' ? (
            <form onSubmit={handleLiveSearchSubmit} className="mt-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <label
                    htmlFor="live-search-input"
                    className="text-sm font-semibold text-slate-900"
                  >
                    {siteContent.liveSearchTitle}
                  </label>
                  <p className="mt-1 text-xs text-slate-500">{siteContent.liveSearchSubtitle}</p>
                </div>

                {seenLiveHosts.length > 0 && (
                  <div className="flex items-center gap-2.5 text-xs text-slate-500">
                    <span className="tabular-nums">
                      {seenLiveHosts.length} seen sites excluded
                    </span>
                    <span aria-hidden="true">·</span>
                    <button
                      type="button"
                      onClick={handleResetSeenHistory}
                      disabled={isLiveSearching}
                      className="inline-flex items-center gap-1 font-medium text-slate-700 hover:text-slate-900 disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      <RotateCcw className="h-3 w-3" aria-hidden="true" />
                      <span>Reset History</span>
                    </button>
                  </div>
                )}
              </div>

              <div
                role="note"
                className="mt-3 flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50/70 px-4 py-3 text-xs leading-relaxed text-amber-900"
              >
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 text-amber-600 shrink-0"
                  aria-hidden="true"
                />
                <p>
                  <span className="font-semibold">Live Search Disclaimer:</span> Results come
                  directly from live open web search sources and are probed on the fly, so this
                  may not give perfect results—some pages may still be broken, parked, or
                  miscategorized. Only sites verified online (not shut down) and marked Unblocked by
                  Securly are shown, and previously returned websites are never repeated.
                </p>
              </div>

              <div className="mt-3 flex flex-col gap-3 xl:flex-row xl:items-center">
                <div className="relative flex-1">
                  <Search
                    className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                    aria-hidden="true"
                  />
                  <input
                    id="live-search-input"
                    type="text"
                    value={liveQuery}
                    onChange={(e) => setLiveQuery(e.target.value)}
                    placeholder="Search GitHub.io games or proxies (e.g. slope, ubg, ultraviolet, rammerhead) or leave blank"
                    className="w-full rounded-lg border border-slate-200 bg-slate-50/50 py-2.5 pl-10 pr-4 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/15"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div
                    role="group"
                    aria-label="Live search focus"
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1"
                  >
                    {(
                      [
                        { id: 'all', label: 'All' },
                        { id: 'games', label: 'Unblocked Games' },
                        { id: 'proxies', label: 'Proxies' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setLiveFocus(opt.id)}
                        className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                          liveFocus === opt.id
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {isLiveSearching && (
                    <button
                      type="button"
                      onClick={() => abortRef.current?.abort()}
                      className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                    >
                      <Square className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Stop</span>
                    </button>
                  )}

                  <button
                    type="submit"
                    disabled={isLiveSearching || isChecking || isExtracting || isSourceSearching}
                    className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500 whitespace-nowrap shrink-0"
                  >
                    {isLiveSearching ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        <span>
                          Searching Live Web
                          {!isAllLiveProviders ? ` (${liveProvidersLabel})` : ''}
                          {liveSearchRound > 1 ? ` · Round ${liveSearchRound}` : ''}
                          ...
                        </span>
                      </>
                    ) : (
                      <>
                        <Search className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>
                          {siteContent.liveSearchButtonLabel}
                          {!isAllLiveProviders ? ` · ${liveProvidersLabel}` : ''}
                        </span>
                      </>
                    )}
                  </button>

                  {(liveResults.length > 0 || liveSearchMeta !== null) && !isLiveSearching && (
                    <button
                      type="button"
                      onClick={() =>
                        void executeLiveWebSearch({ append: true, nextPage: liveSearchPage })
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
                    >
                      <Play className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{siteContent.liveSearchLoadMoreLabel}</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Multi-Select Host Provider Filter Buttons */}
              <div className="mt-3">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold text-slate-700">
                      {siteContent.hostProviderHeading}
                    </span>
                    <span className="text-slate-400" aria-hidden="true">·</span>
                    <span className="text-[11px] text-slate-500">Tick one or more</span>
                  </div>
                  {liveResults.length > 0 && !isAllLiveProviders && (
                    <span className="text-slate-500 tabular-nums">
                      Showing {displayedLiveResults.length} of{' '}
                      {showBlockedInLiveSearch
                        ? liveResults.length
                        : liveResults.filter((r) => r.status === 'allowed').length}{' '}
                      loaded on {liveProvidersLabel}
                    </span>
                  )}
                </div>
                <div
                  role="group"
                  aria-label="Filter live search links by hosting provider (multi-select)"
                  className="flex flex-wrap items-center gap-1.5"
                >
                  {HOST_PROVIDER_OPTIONS.map((opt) => {
                    const isActive =
                      opt.id === 'all' ? isAllLiveProviders : liveProviders.includes(opt.id);
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={isActive}
                        disabled={isLiveSearching}
                        onClick={() => {
                          setLiveProviders((prev) => toggleHostProviderSelection(prev, opt.id));
                          setLiveSearchPage(0);
                          setErrorMessage(null);
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 disabled:cursor-not-allowed disabled:opacity-60 ${
                          isActive
                            ? 'border-blue-600 bg-blue-50 text-blue-700'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        {isActive && <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Securly Filters & Sort */}
              <div className="mt-3 border-t border-slate-100 pt-3">
                <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-slate-700 whitespace-nowrap">
                      Securly Filter
                    </span>
                    <div
                      role="group"
                      aria-label="Filter live search by Securly verdict status"
                      className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1"
                    >
                      {(
                        [
                          { id: 'unblocked', label: 'Unblocked Only' },
                          { id: 'all', label: 'All Verdicts' },
                          { id: 'blocked', label: 'Blocked / Paused' },
                          { id: 'unknown', label: 'Unknown' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={isLiveSearching}
                          onClick={() => handleLiveSecurlyStatusChange(opt.id)}
                          className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 ${
                            liveSecurlyStatus === opt.id
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                    {liveSecurlyStatus !== 'unblocked' &&
                      liveResults.length > 0 &&
                      liveResults.every((r) => r.status === 'allowed') && (
                        <span className="text-[11px] text-amber-700">
                          Search or Load More to fetch blocked verdicts
                        </span>
                      )}
                  </div>

                  <label className="flex items-center gap-2 text-xs font-medium text-slate-600">
                    <span className="font-semibold text-slate-700 whitespace-nowrap">
                      Sort by Securly
                    </span>
                    <select
                      aria-label="Sort live search results by Securly filter"
                      value={liveSortBy}
                      onChange={(e) => setLiveSortBy(e.target.value as ResultsSortOption)}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
                    >
                      {RESULTS_SORT_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                {(liveSecurlyCategoryOptions.sorted.length > 0 ||
                  liveSecurlyCategoryOptions.noneCount > 0) && (
                  <div className="mt-2.5">
                    <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] font-medium text-slate-600">
                          Detected Securly Categories
                        </span>
                        <span className="text-slate-400" aria-hidden="true">·</span>
                        <span className="text-[11px] text-slate-500">Tick one or more</span>
                      </div>
                      {!isAllLiveSecurlyCategories && (
                        <button
                          type="button"
                          onClick={() => setLiveSecurlyCategories(['all'])}
                          className="text-[11px] font-medium text-blue-600 hover:text-blue-700"
                        >
                          Clear category filter
                        </button>
                      )}
                    </div>
                    <div
                      role="group"
                      aria-label="Filter live search by detected Securly categories (multi-select)"
                      className="flex flex-wrap items-center gap-1.5"
                    >
                      <button
                        type="button"
                        aria-pressed={isAllLiveSecurlyCategories}
                        onClick={() => setLiveSecurlyCategories(['all'])}
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                          isAllLiveSecurlyCategories
                            ? 'border-blue-600 bg-blue-50 text-blue-700'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        {isAllLiveSecurlyCategories && (
                          <Check className="h-3 w-3 shrink-0" aria-hidden="true" />
                        )}
                        <span>All Categories ({liveStatusAndProviderResults.length})</span>
                      </button>

                      {liveSecurlyCategoryOptions.sorted.map((cat) => {
                        const isActive =
                          !isAllLiveSecurlyCategories && liveSecurlyCategories.includes(cat.name);
                        return (
                          <button
                            key={cat.name}
                            type="button"
                            aria-pressed={isActive}
                            onClick={() =>
                              setLiveSecurlyCategories((prev) =>
                                toggleSecurlyCategorySelection(prev, cat.name),
                              )
                            }
                            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                              isActive
                                ? 'border-blue-600 bg-blue-50 text-blue-700'
                                : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                            }`}
                          >
                            {isActive && <Check className="h-3 w-3 shrink-0" aria-hidden="true" />}
                            <span>
                              {cat.name} ({cat.count})
                            </span>
                          </button>
                        );
                      })}

                      {liveSecurlyCategoryOptions.noneCount > 0 && (() => {
                        const isActive =
                          !isAllLiveSecurlyCategories &&
                          liveSecurlyCategories.includes('__none__');
                        return (
                          <button
                            type="button"
                            aria-pressed={isActive}
                            onClick={() =>
                              setLiveSecurlyCategories((prev) =>
                                toggleSecurlyCategorySelection(prev, '__none__'),
                              )
                            }
                            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                              isActive
                                ? 'border-blue-600 bg-blue-50 text-blue-700'
                                : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                            }`}
                          >
                            {isActive && <Check className="h-3 w-3 shrink-0" aria-hidden="true" />}
                            <span>No Category ({liveSecurlyCategoryOptions.noneCount})</span>
                          </button>
                        );
                      })()}
                    </div>
                  </div>
                )}
              </div>

              {liveSearchMeta && (
                <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                  <span className="font-semibold text-slate-900">
                    Live Query: {liveSearchMeta.query}
                  </span>
                  {!liveSearchMeta.providers.includes('all') && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-blue-700">
                        Providers: {formatHostProvidersLabel(liveSearchMeta.providers)}
                      </span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums font-medium text-emerald-700">
                    {liveSearchMeta.unblockedFound} active unblocked shown
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">
                    {liveSearchMeta.filteredOutCount} blocked hidden
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">
                    {liveSearchMeta.shutDownFilteredCount} shut-down/offline skipped
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">
                    {liveSearchMeta.lowSubstanceFilteredCount} text-only/empty skipped
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">
                    {liveSearchMeta.scannedCount} checked this round
                  </span>
                </div>
              )}
            </form>
          ) : (
            <form onSubmit={handleSourceSearchSubmit} className="mt-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <label
                    htmlFor="source-filter-input"
                    className="text-sm font-semibold text-slate-900"
                  >
                    {siteContent.sourcesTitle}
                  </label>
                  <p className="mt-1 text-xs text-slate-500">{siteContent.sourcesSubtitle}</p>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 text-xs text-slate-500">
                  {seenSourceHosts.length > 0 && (
                    <>
                      <span className="tabular-nums">
                        {seenSourceHosts.length} seen source sites excluded
                      </span>
                      <span aria-hidden="true">·</span>
                      <button
                        type="button"
                        onClick={handleResetSourceHistory}
                        disabled={isSourceSearching}
                        className="inline-flex items-center gap-1 font-medium text-slate-700 hover:text-slate-900 disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        <RotateCcw className="h-3 w-3" aria-hidden="true" />
                        <span>Reset Source History</span>
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowAddCustomSourceModal(true)}
                    disabled={isSourceSearching}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 transition-colors hover:border-blue-600 hover:bg-blue-50 hover:text-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{siteContent.addCustomSourceLabel}</span>
                  </button>
                </div>
              </div>

              {/* GitHub Account Link Scanner */}
              <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <label
                      htmlFor="github-account-scan-input"
                      className="text-xs font-semibold text-slate-900"
                    >
                      Scan a GitHub Account for All Links
                    </label>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      Enter a GitHub username or profile link to scan all public repos and list every link marked with its source repo.
                    </p>
                  </div>
                  {accountScanMeta && (
                    <a
                      href={accountScanMeta.accountUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 hover:underline"
                    >
                      <span>github.com/{accountScanMeta.account}</span>
                      <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    </a>
                  )}
                </div>

                <div className="mt-2.5 flex flex-col gap-2 sm:flex-row sm:items-center">
                  <div className="relative flex-1">
                    <Globe
                      className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                      aria-hidden="true"
                    />
                    <input
                      id="github-account-scan-input"
                      type="text"
                      value={accountScanInput}
                      onChange={(e) => setAccountScanInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleScanGitHubAccount();
                        }
                      }}
                      placeholder="e.g. xorynix, @UseInterstellar, or https://github.com/titaniumnetwork-dev"
                      className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
                    />
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {isScanningAccount && (
                      <button
                        type="button"
                        onClick={() => abortRef.current?.abort()}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                      >
                        <Square className="h-3 w-3" aria-hidden="true" />
                        <span>Stop</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleScanGitHubAccount()}
                      disabled={
                        isScanningAccount ||
                        isSourceSearching ||
                        isLiveSearching ||
                        isChecking ||
                        isExtracting
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500 whitespace-nowrap"
                    >
                      {isScanningAccount ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          <span>Scanning Account Repos...</span>
                        </>
                      ) : (
                        <>
                          <Search className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Scan Account Links</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {accountScanMeta && (
                  <div className="mt-3 border-t border-slate-200/80 pt-2.5">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                      <span className="font-semibold text-slate-900">
                        @{accountScanMeta.account}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        {accountScanMeta.reposScanned} of {accountScanMeta.totalReposFound} repos scanned
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums font-medium text-slate-800">
                        {accountScanMeta.totalLinks} total links
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums font-medium text-emerald-700">
                        {accountScanMeta.unblockedCount} unblocked
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums font-medium text-red-700">
                        {accountScanMeta.blockedCount} blocked
                      </span>
                    </div>

                    {accountScanMeta.reposSummary.length > 0 && (
                      <div className="mt-2 flex max-h-28 flex-wrap items-center gap-1.5 overflow-y-auto pr-1">
                        <button
                          type="button"
                          onClick={() => setAccountScanRepoFilter('all')}
                          className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap tabular-nums ${
                            accountScanRepoFilter === 'all'
                              ? 'border-blue-600 bg-blue-50 text-blue-700'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          All Repos ({accountScanMeta.totalLinks})
                        </button>
                        {accountScanMeta.reposSummary.map((r) => {
                          const active = accountScanRepoFilter === r.fullName;
                          return (
                            <button
                              key={r.fullName}
                              type="button"
                              onClick={() => setAccountScanRepoFilter(r.fullName)}
                              title={`${r.fullName} — ${r.unblockedCount} unblocked of ${r.linksCount}`}
                              className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap tabular-nums ${
                                active
                                  ? 'border-blue-600 bg-blue-50 text-blue-700'
                                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                              }`}
                            >
                              {r.name} ({r.linksCount})
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Discord Server Link Scanner */}
              <div className="mt-3 rounded-xl border border-indigo-200/80 bg-indigo-50/40 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <label
                      htmlFor="discord-server-scan-input"
                      className="text-xs font-semibold text-slate-900"
                    >
                      Scan a Discord Server for All Links
                    </label>
                    <p className="mt-0.5 text-[11px] text-slate-600">
                      Paste any Discord invite or server/channel link to scan the server, connected hubs, and repos—or add an optional token to scan every channel&apos;s messages directly.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowDiscordTokenField((v) => !v)}
                    className="text-[11px] font-medium text-indigo-700 hover:underline whitespace-nowrap"
                  >
                    {showDiscordTokenField ? 'Hide Token Option' : '+ Add Optional Token (Deep Channel Scan)'}
                  </button>
                </div>

                <div className="mt-2.5 flex flex-col gap-2 sm:flex-row sm:items-center">
                  <div className="relative flex-1">
                    <MessageSquare
                      className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-indigo-500"
                      aria-hidden="true"
                    />
                    <input
                      id="discord-server-scan-input"
                      type="text"
                      value={discordScanInput}
                      onChange={(e) => setDiscordScanInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleScanDiscordServer();
                        }
                      }}
                      placeholder="https://discord.gg/unblock or https://discord.com/channels/<serverId>/<channelId>"
                      className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600/15"
                    />
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {isScanningDiscord && (
                      <button
                        type="button"
                        onClick={() => abortRef.current?.abort()}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                      >
                        <Square className="h-3 w-3" aria-hidden="true" />
                        <span>Stop</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleScanDiscordServer()}
                      disabled={
                        isScanningDiscord ||
                        isScanningAccount ||
                        isSourceSearching ||
                        isLiveSearching ||
                        isChecking ||
                        isExtracting
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500 whitespace-nowrap"
                    >
                      {isScanningDiscord ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          <span>Scanning Server...</span>
                        </>
                      ) : (
                        <>
                          <Search className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Scan Discord Links</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {showDiscordTokenField && (
                  <div className="mt-2">
                    <input
                      type="password"
                      value={discordTokenInput}
                      onChange={(e) => setDiscordTokenInput(e.target.value)}
                      placeholder="Optional Discord Bot Token or Token (used in memory only for this scan, never saved)"
                      autoComplete="off"
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-[11px] text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none"
                    />
                  </div>
                )}

                {discordScanMeta && (
                  <div className="mt-3 border-t border-indigo-200/70 pt-2.5">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-700">
                      {discordScanMeta.guildIconUrl && (
                        <img
                          src={discordScanMeta.guildIconUrl}
                          alt={discordScanMeta.guildName}
                          className="h-5 w-5 rounded-full border border-indigo-200 object-cover"
                        />
                      )}
                      <span className="font-semibold text-slate-900">
                        {discordScanMeta.guildName}
                      </span>
                      {discordScanMeta.memberCount !== null &&
                        discordScanMeta.memberCount !== undefined && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="tabular-nums text-slate-600">
                              {discordScanMeta.memberCount.toLocaleString()} members
                            </span>
                          </>
                        )}
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        {discordScanMeta.usedToken
                          ? `${discordScanMeta.channelsScanned} channels (${discordScanMeta.messagesScanned} msgs)`
                          : `${discordScanMeta.channelsScanned} public sources`}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums font-medium text-slate-800">
                        {discordScanMeta.totalLinks} total links
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums font-medium text-emerald-700">
                        {discordScanMeta.unblockedCount} unblocked
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums font-medium text-red-700">
                        {discordScanMeta.blockedCount} blocked
                      </span>
                    </div>

                    {discordScanMeta.note && (
                      <p className="mt-1.5 text-[11px] leading-relaxed text-slate-600">
                        {discordScanMeta.note}
                      </p>
                    )}

                    {discordScanMeta.channelsSummary.length > 0 && (
                      <div className="mt-2 flex max-h-28 flex-wrap items-center gap-1.5 overflow-y-auto pr-1">
                        <button
                          type="button"
                          onClick={() => setDiscordScanChannelFilter('all')}
                          className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap tabular-nums ${
                            discordScanChannelFilter === 'all'
                              ? 'border-indigo-600 bg-indigo-100 text-indigo-800'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          All Channels/Sources ({discordScanMeta.totalLinks})
                        </button>
                        {discordScanMeta.channelsSummary.map((ch) => {
                          const active = discordScanChannelFilter === ch.channelName;
                          return (
                            <button
                              key={ch.channelName}
                              type="button"
                              onClick={() => setDiscordScanChannelFilter(ch.channelName)}
                              title={`${ch.channelName} — ${ch.unblockedCount} unblocked of ${ch.linksCount}`}
                              className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap tabular-nums ${
                                active
                                  ? 'border-indigo-600 bg-indigo-100 text-indigo-800'
                                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                              }`}
                            >
                              {ch.channelName} ({ch.linksCount})
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Source Selector Cards */}
              <div
                role="radiogroup"
                aria-label="Available link sources"
                className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
              >
                {allSources.map((src) => {
                  const isSelected = activeSource.id === src.id;
                  return (
                    <div
                      key={src.id}
                      onClick={() => {
                        if (selectedSourceId !== src.id) {
                          setSelectedSourceId(src.id);
                          setSourceSearchPage(0);
                          setErrorMessage(null);
                        }
                      }}
                      role="radio"
                      aria-checked={isSelected}
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          if (selectedSourceId !== src.id) {
                            setSelectedSourceId(src.id);
                            setSourceSearchPage(0);
                            setErrorMessage(null);
                          }
                        }
                      }}
                      className={`cursor-pointer rounded-lg border p-3.5 transition-colors ${
                        isSelected
                          ? 'border-blue-600 bg-blue-50/60'
                          : 'border-slate-200 bg-slate-50/50 hover:border-slate-300 hover:bg-white'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-display text-sm font-semibold text-slate-900 truncate">
                              {src.name}
                            </span>
                            {isSelected && (
                              <Check className="h-4 w-4 text-blue-600 shrink-0" aria-hidden="true" />
                            )}
                            {src.origin === 'local' && (
                              <span className="text-[11px] font-medium text-slate-500 shrink-0">
                                · Local
                              </span>
                            )}
                            {src.origin === 'live' && (
                              <span className="text-[11px] font-medium text-emerald-700 shrink-0">
                                · Live
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 text-[11px] font-medium text-slate-600 truncate">
                            {src.tagline}
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <a
                            href={src.repoUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 font-mono text-[11px] text-slate-600 hover:text-blue-600 whitespace-nowrap shrink-0"
                            title={src.repoUrl}
                          >
                            <span>GitHub</span>
                            <ExternalLink className="h-3 w-3" aria-hidden="true" />
                          </a>
                          {src.origin === 'local' && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleRemoveLocalCustomSource(src.id);
                              }}
                              title="Remove local custom source"
                              aria-label={`Remove ${src.name}`}
                              className="inline-flex items-center rounded-md border border-slate-200 bg-white p-1 text-slate-400 hover:border-red-200 hover:bg-red-50 hover:text-red-600"
                            >
                              <Trash2 className="h-3 w-3" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </div>

                      <p className="mt-2 text-xs leading-relaxed text-slate-600">
                        {src.description}
                      </p>
                    </div>
                  );
                })}
              </div>

              <div
                role="note"
                className="mt-3 flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50/70 px-4 py-3 text-xs leading-relaxed text-amber-900"
              >
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 text-amber-600 shrink-0"
                  aria-hidden="true"
                />
                <p>
                  {siteContent.sourcesNoticeTitle && (
                    <>
                      <span className="font-semibold">{siteContent.sourcesNoticeTitle}</span>{' '}
                    </>
                  )}
                  Searches the entire web (live page indexes, search engines, GitLab Pages,
                  Hugging Face Spaces, and community mirror lists) alongside{' '}
                  <span className="font-mono">{activeSource.repoUrl}</span> forks and official
                  mirrors for identical <span className="font-semibold">{activeSource.name}</span>{' '}
                  deployments. Tick one or more hosting providers below (for example GitHub.io +
                  Vercel). Every site is probed online after redirects and filtered to Unblocked
                  Securly links only.
                </p>
              </div>

              {/* Multi-Select Host Provider Filter Buttons */}
              <div className="mt-3">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold text-slate-700">
                      {siteContent.hostProviderHeading}
                    </span>
                    <span className="text-slate-400" aria-hidden="true">·</span>
                    <span className="text-[11px] text-slate-500">Tick one or more</span>
                  </div>
                  {sourceResults.length > 0 && !isAllSourceProviders && (
                    <span className="text-slate-500 tabular-nums">
                      Showing {displayedSourceResults.length} of {sourceResults.length} loaded on{' '}
                      {sourceProvidersLabel}
                    </span>
                  )}
                </div>
                <div
                  role="group"
                  aria-label="Filter source links by hosting provider (multi-select)"
                  className="flex flex-wrap items-center gap-1.5"
                >
                  {HOST_PROVIDER_OPTIONS.map((opt) => {
                    const isActive =
                      opt.id === 'all' ? isAllSourceProviders : sourceProviders.includes(opt.id);
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={isActive}
                        disabled={isSourceSearching}
                        onClick={() => {
                          setSourceProviders((prev) => toggleHostProviderSelection(prev, opt.id));
                          setSourceSearchPage(0);
                          setErrorMessage(null);
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 disabled:cursor-not-allowed disabled:opacity-60 ${
                          isActive
                            ? 'border-blue-600 bg-blue-50 text-blue-700'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        {isActive && <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Code Fingerprint Match Mode */}
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-slate-700 whitespace-nowrap">
                    Code Verification
                  </span>
                  <div
                    role="group"
                    aria-label="Source code match mode"
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1"
                  >
                    <button
                      type="button"
                      disabled={isSourceSearching}
                      onClick={() => {
                        setSourceIdenticalCodeOnly(true);
                        setSourceSearchPage(0);
                      }}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 ${
                        sourceIdenticalCodeOnly
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Identical Code Only
                    </button>
                    <button
                      type="button"
                      disabled={isSourceSearching}
                      onClick={() => {
                        setSourceIdenticalCodeOnly(false);
                        setSourceSearchPage(0);
                      }}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 ${
                        !sourceIdenticalCodeOnly
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Broad Name + Code
                    </button>
                  </div>
                </div>
                <span className="text-[11px] text-slate-500">
                  {sourceIdenticalCodeOnly
                    ? 'Fingerprints the original HTML, scripts & DOM to find exact web clones'
                    : 'Includes exact code clones plus name/signature matches'}
                </span>
              </div>

              <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center">
                <div className="relative flex-1">
                  <Search
                    className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                    aria-hidden="true"
                  />
                  <input
                    id="source-filter-input"
                    type="text"
                    value={sourceQuery}
                    onChange={(e) => setSourceQuery(e.target.value)}
                    placeholder={`Optional keyword filter within ${activeSource.name} links (e.g. classroom, math, edu) or leave blank`}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50/50 py-2.5 pl-10 pr-4 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/15"
                  />
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {isSourceSearching && (
                    <button
                      type="button"
                      onClick={() => abortRef.current?.abort()}
                      className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                    >
                      <Square className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Stop</span>
                    </button>
                  )}

                  <button
                    type="submit"
                    disabled={isSourceSearching || isLiveSearching || isChecking || isExtracting}
                    className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500 whitespace-nowrap shrink-0"
                  >
                    {isSourceSearching ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        <span>
                          Searching {activeSource.name}
                          {!isAllSourceProviders ? ` (${sourceProvidersLabel})` : ''}
                          {sourceSearchRound > 1 ? ` · Round ${sourceSearchRound}` : ''}...
                        </span>
                      </>
                    ) : (
                      <>
                        <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>
                          Fetch {activeSource.name}
                          {!isAllSourceProviders ? ` · ${sourceProvidersLabel}` : ' Links'}
                        </span>
                      </>
                    )}
                  </button>

                  {(sourceResults.length > 0 || sourceSearchMeta !== null) && !isSourceSearching && (
                    <button
                      type="button"
                      onClick={() =>
                        void executeSourceSearch({ append: true, nextPage: sourceSearchPage })
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 transition-colors hover:border-blue-600 hover:bg-blue-50 hover:text-blue-700 whitespace-nowrap shrink-0"
                    >
                      <Play className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {siteContent.sourcesLoadMoreLabel} (Page {sourceSearchPage + 1})
                      </span>
                    </button>
                  )}
                </div>
              </div>

              {sourceSearchMeta && (
                <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                  <span className="font-semibold text-slate-900">
                    Source: {sourceSearchMeta.sourceName}
                  </span>
                  {!sourceSearchMeta.providers.includes('all') && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-blue-700">
                        Providers: {formatHostProvidersLabel(sourceSearchMeta.providers)}
                      </span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span className="font-medium text-slate-800">
                    {sourceSearchMeta.searchStage === 'source_page'
                      ? `Found on source page (${sourceSearchMeta.sourcePageMatchesCount} of ${sourceSearchMeta.sourcePageCheckedCount} checked)`
                      : sourceSearchMeta.searchStage === 'web_fallback'
                        ? `0 on source page (${sourceSearchMeta.sourcePageCheckedCount} checked) → Searched web`
                        : 'Web search'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums font-medium text-emerald-700">
                    {sourceSearchMeta.unblockedFound} verified unblocked shown
                  </span>
                  {sourceSearchMeta.fingerprintSourceUrl && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span
                        className="tabular-nums font-medium text-blue-700"
                        title={`Reference fingerprinted: ${sourceSearchMeta.fingerprintSourceUrl}`}
                      >
                        {sourceSearchMeta.identicalMatchesCount} identical-code{' '}
                        {sourceSearchMeta.identicalMatchesCount === 1 ? 'match' : 'matches'} (
                        {sourceSearchMeta.fingerprintSignalsCount} code signals)
                      </span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">
                    {sourceSearchMeta.githubMatchesCount} GitHub/official
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">
                    {sourceSearchMeta.webMatchesCount} whole-web matches
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">
                    {sourceSearchMeta.filteredOutCount} blocked hidden
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">
                    {sourceSearchMeta.shutDownFilteredCount} offline/dead skipped
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">
                    {sourceSearchMeta.rejectedMismatchCount} non-{sourceSearchMeta.sourceName} rejected
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">
                    {sourceSearchMeta.scannedCount} checked this round
                  </span>
                </div>
              )}
            </form>
          )}

          {/* Error Banner */}
          {errorMessage && (
            <div
              role="alert"
              className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800"
            >
              {errorMessage}
            </div>
          )}
        </section>

        {/* Results Table */}
        <ResultsTable
          results={activeTableResults}
          isChecking={
            activeMode === 'liveSearch'
              ? isLiveSearching
              : activeMode === 'sources'
                ? isSourceSearching || isScanningAccount || isScanningDiscord
                : isChecking
          }
          progress={
            activeMode === 'liveSearch' || activeMode === 'sources' ? null : progress
          }
          onlyUnblockedMode={
            (activeMode === 'liveSearch' &&
              liveSecurlyStatus === 'unblocked' &&
              !showBlockedInLiveSearch) ||
            (activeMode === 'sources' && accountScanMeta === null && discordScanMeta === null)
          }
          selectableMode={activeMode === 'sources'}
          sourceLabel={
            accountScanMeta
              ? `@${accountScanMeta.account}`
              : discordScanMeta
                ? discordScanMeta.guildName
                : activeSource.name
          }
          sortBy={activeMode === 'liveSearch' ? liveSortBy : undefined}
          onSortChange={activeMode === 'liveSearch' ? setLiveSortBy : undefined}
          onUpdateBucket={handleUpdateBucket}
          onClearResults={() => {
            if (activeMode === 'liveSearch') {
              setLiveResults([]);
              setLiveSearchMeta(null);
              setLiveSecurlyCategories(['all']);
            } else if (activeMode === 'sources') {
              setSourceResults([]);
              setSourceSearchMeta(null);
              setAccountScanMeta(null);
              setAccountScanRepoFilter('all');
              setDiscordScanMeta(null);
              setDiscordScanChannelFilter('all');
            } else {
              setResults([]);
              setProgress(null);
              setExtractMeta(null);
              setActiveDocTabId('all');
              setCheckedTabScope(null);
            }
          }}
          onQuickCheckSample={handleQuickCheckSample}
        />

        {/* Bottom Load More Bar for Sources (including Local & Live Custom Sources) */}
        {activeMode === 'sources' &&
          accountScanMeta === null &&
          discordScanMeta === null &&
          (sourceResults.length > 0 || sourceSearchMeta !== null) && (
          <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              disabled={isSourceSearching}
              onClick={() =>
                void executeSourceSearch({ append: true, nextPage: sourceSearchPage })
              }
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-xs font-semibold text-slate-800 shadow-2xs transition-colors hover:border-blue-600 hover:bg-blue-50 hover:text-blue-700 disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap"
            >
              {isSourceSearching ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  <span>
                    Loading More {activeSource.name} Links (Page {sourceSearchPage + 1})...
                  </span>
                </>
              ) : (
                <>
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {siteContent.sourcesLoadMoreLabel} {activeSource.name} Links · Page{' '}
                    {sourceSearchPage + 1}
                  </span>
                </>
              )}
            </button>
          </div>
        )}

        {/* Bottom Load More Bar for Live Web Search */}
        {activeMode === 'liveSearch' && (liveResults.length > 0 || liveSearchMeta !== null) && (
          <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              disabled={isLiveSearching}
              onClick={() =>
                void executeLiveWebSearch({ append: true, nextPage: liveSearchPage })
              }
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-xs font-semibold text-slate-800 shadow-2xs transition-colors hover:border-blue-600 hover:bg-blue-50 hover:text-blue-700 disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap"
            >
              {isLiveSearching ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  <span>Loading More New Sites...</span>
                </>
              ) : (
                <>
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{siteContent.liveSearchLoadMoreLabel}</span>
                </>
              )}
            </button>
          </div>
        )}

        {/* Methodology Section */}
        {(siteContent.method1Title || siteContent.method2Title || siteContent.method3Title) && (
          <section
            id="methodology"
            className="mt-10 grid gap-6 border-t border-slate-200 pt-8 md:grid-cols-3"
          >
            {siteContent.method1Title && (
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  {siteContent.method1Title}
                </h2>
                {siteContent.method1Body && (
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                    {siteContent.method1Body}
                  </p>
                )}
              </div>
            )}
            {siteContent.method2Title && (
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  {siteContent.method2Title}
                </h2>
                {siteContent.method2Body && (
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                    {siteContent.method2Body}
                  </p>
                )}
              </div>
            )}
            {siteContent.method3Title && (
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  {siteContent.method3Title}
                </h2>
                {siteContent.method3Body && (
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                    {siteContent.method3Body}
                  </p>
                )}
              </div>
            )}
          </section>
        )}

        {siteContent.footerNote.trim().length > 0 && (
          <footer className="mt-8 border-t border-slate-200 pt-5 text-center text-xs text-slate-500">
            {siteContent.footerNote}
          </footer>
        )}
      </main>
      )}

      {/* Add Custom Source Modal (auto local save) */}
      <AddCustomSourceModal
        isOpen={showAddCustomSourceModal}
        onClose={() => setShowAddCustomSourceModal(false)}
        existingSources={allSources}
        onAddLocalSource={handleAddLocalCustomSource}
      />

      {/* Admin Panel Modal (Google sign-in + live global sources + live site edit) */}
      <AdminPanelModal
        isOpen={showAdminPanelModal}
        onClose={() => setShowAdminPanelModal(false)}
        user={authUser}
        authReady={authReady}
        isAdmin={isAdmin}
        onSignIn={async () => {
          await signInWithGoogle();
        }}
        onSignOut={async () => {
          await signOutUser();
        }}
        liveSources={liveGlobalSources}
        allSources={allSources}
        onCreateLiveSource={handleCreateLiveSource}
        onToggleLiveSourcePublished={handleToggleLiveSourcePublished}
        onDeleteLiveSource={handleDeleteLiveSource}
        siteContent={siteContent}
        onSaveSiteContent={handleSaveSiteContent}
        inlineEditMode={inlineEditMode}
        onToggleInlineEditMode={() => setInlineEditMode((prev) => !prev)}
      />

      {/* Secret Admin Unlock Popup (triggered by searching pin4009 in Monochrome) */}
      {showAdminUnlockPopup && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="admin-unlocked-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowAdminUnlockPopup(false);
          }}
        >
          <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-6 text-center shadow-2xl">
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setShowAdminUnlockPopup(false)}
                aria-label="Close popup"
                className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-600">
              <ShieldCheck className="h-6 w-6" aria-hidden="true" />
            </div>
            <h2
              id="admin-unlocked-title"
              className="mt-3 font-display text-base font-bold text-slate-900"
            >
              You have unlocked the admin panel
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
              Searching through the code. Come on really?
            </p>
            <div className="mt-5 flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => setShowAdminUnlockPopup(false)}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowAdminUnlockPopup(false);
                  setShowAdminPanelModal(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
              >
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Open Admin Panel</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
