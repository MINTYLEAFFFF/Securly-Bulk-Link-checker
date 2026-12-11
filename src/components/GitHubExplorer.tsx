import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  BookOpen,
  Bookmark,
  Check,
  ChevronLeft,
  ChevronRight,
  Code2,
  Copy,
  Eye,
  FileCode2,
  FileText,
  Folder,
  GitBranch,
  GitFork,
  Globe,
  Hammer,
  Link2,
  Loader2,
  MapPin,
  Scale,
  Search,
  Sparkles,
  Star,
  User,
  Users,
  X,
} from 'lucide-react';
import type {
  GitHubFileContentResponse,
  GitHubRepoCard,
  GitHubRepoDetailResponse,
  GitHubRepoSearchResponse,
  GitHubUserCard,
  GitHubUserProfileResponse,
  GitHubUserSearchResponse,
} from '../../server/githubExplorer';

const BOOKMARKS_STORAGE_KEY = 'securly_inspector_github_bookmarks_v1';

interface ProxyPreset {
  id: string;
  label: string;
  query: string;
  sort?: 'best' | 'stars' | 'updated' | 'forks';
  includeForks?: boolean;
  language?: string;
}

const PROXY_PRESETS: ProxyPreset[] = [
  { id: 'web-proxies', label: 'Web Proxies', query: 'web proxy unblocker', sort: 'stars' },
  { id: 'ultraviolet', label: 'Ultraviolet', query: 'ultraviolet proxy', sort: 'updated' },
  { id: 'scramjet', label: 'Scramjet', query: 'scramjet proxy', sort: 'updated' },
  { id: 'rammerhead', label: 'Rammerhead', query: 'rammerhead proxy', sort: 'updated' },
  { id: 'interstellar', label: 'Interstellar', query: 'interstellar proxy', sort: 'updated', includeForks: true },
  { id: 'dogeub', label: 'DogeUB', query: 'doge unblocker', sort: 'updated', includeForks: true },
  { id: 'shuttle', label: 'Shuttle', query: 'shuttle proxy', sort: 'updated', includeForks: true },
  { id: 'wisp', label: 'Wisp / Bare-Mux', query: 'wisp bare-mux proxy', sort: 'updated' },
  { id: 'fresh-forks', label: 'Fresh Proxy Forks', query: 'proxy unblocker links', sort: 'updated', includeForks: true },
  { id: 'games', label: 'Unblocked Games', query: 'unblocked games html5', sort: 'stars' },
  { id: 'single-file', label: 'Single-File HTML', query: 'single file html proxy games', sort: 'updated', language: 'HTML' },
];

const LANGUAGE_OPTIONS = [
  '',
  'JavaScript',
  'TypeScript',
  'HTML',
  'CSS',
  'Python',
  'Go',
  'Rust',
  'Shell',
  'C++',
];

const LANGUAGE_DOT_COLORS: Record<string, string> = {
  JavaScript: 'bg-amber-400',
  TypeScript: 'bg-sky-400',
  HTML: 'bg-orange-500',
  CSS: 'bg-purple-400',
  Python: 'bg-blue-400',
  Go: 'bg-cyan-400',
  Rust: 'bg-orange-300',
  Shell: 'bg-emerald-400',
  'C++': 'bg-pink-400',
};

type SearchTab = 'repos' | 'users' | 'saved';
type ExplorerView =
  | { kind: 'search' }
  | { kind: 'repo'; owner: string; repo: string; branch?: string; path: string }
  | { kind: 'user'; username: string };

interface GitHubExplorerProps {
  onOpenInProxyBrowser?: (url: string) => void;
  onBuildRepo?: (repoUrl: string) => void;
}

function readBookmarks(): GitHubRepoCard[] {
  try {
    const raw = window.localStorage.getItem(BOOKMARKS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as GitHubRepoCard[]) : [];
  } catch {
    return [];
  }
}

function formatCompactNumber(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}m`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return String(value);
}

function formatRelativeDate(iso: string | null): string {
  if (!iso) return 'Unknown';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const diffMs = Date.now() - date.getTime();
  const diffMins = Math.floor(diffMs / 60_000);
  if (diffMins < 60) return `${Math.max(1, diffMins)}m ago`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) return `${diffDays}d ago`;
  const diffMonths = Math.floor(diffDays / 30);
  if (diffMonths < 12) return `${diffMonths}mo ago`;
  return date.toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
}

function formatFileSize(bytes: number): string {
  if (bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function isSafeHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

function parseDirectJump(
  input: string,
): { kind: 'repo'; owner: string; repo: string } | { kind: 'user'; username: string } | null {
  const trimmed = input.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;

  if (trimmed.startsWith('@') && trimmed.length > 1) {
    const username = trimmed.slice(1);
    if (/^[a-zA-Z0-9](?:[a-zA-Z0-9_.-]{0,58}[a-zA-Z0-9])?$/.test(username)) {
      return { kind: 'user', username };
    }
    return null;
  }

  const urlMatch = trimmed.match(
    /^(?:https?:\/\/)?(?:www\.)?github\.com\/([a-zA-Z0-9_.-]+)(?:\/([a-zA-Z0-9_.-]+))?(?:\/.*)?$/i,
  );
  if (urlMatch) {
    const owner = urlMatch[1];
    const reserved = new Set(['search', 'explore', 'topics', 'trending', 'settings', 'orgs', 'login', 'signup']);
    if (reserved.has(owner.toLowerCase())) return null;
    if (urlMatch[2]) {
      const repo = urlMatch[2].replace(/\.git$/i, '');
      return { kind: 'repo', owner, repo };
    }
    return { kind: 'user', username: owner };
  }

  const slugMatch = trimmed.match(/^([a-zA-Z0-9](?:[a-zA-Z0-9_.-]{0,58}[a-zA-Z0-9])?)\/([a-zA-Z0-9_.-]{1,100})$/);
  if (slugMatch) {
    return { kind: 'repo', owner: slugMatch[1], repo: slugMatch[2].replace(/\.git$/i, '') };
  }

  return null;
}

/**
 * Safely renders inline Markdown elements (code spans, bold, italic, links, bare https URLs)
 * as React nodes without ever using dangerouslySetInnerHTML.
 */
function renderInlineMarkdown(
  text: string,
  onOpenLink: (url: string) => void,
  keyPrefix: string,
): ReactNode[] {
  const nodes: ReactNode[] = [];
  const tokenRe =
    /(`[^`]+`|\[[^\]]+\]\((https?:\/\/[^\s)]+)\)|\*\*[^*]+\*\*|(https?:\/\/[^\s<>"')`]+))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }

    const token = match[0];
    const key = `${keyPrefix}-${idx++}`;

    if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={key}
          className="rounded bg-[#21262d] px-1.5 py-0.5 font-mono text-[11px] text-[#e6edf3]"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('[') && match[2]) {
      const labelEnd = token.indexOf('](');
      const label = token.slice(1, labelEnd);
      const url = match[2];
      if (isSafeHttpUrl(url)) {
        nodes.push(
          <button
            key={key}
            type="button"
            onClick={() => onOpenLink(url)}
            title={`Open ${url} in Proxy Browser`}
            className="inline font-medium text-[#58a6ff] underline decoration-[#58a6ff]/40 underline-offset-2 hover:text-[#79c0ff]"
          >
            {label}
          </button>,
        );
      } else {
        nodes.push(label);
      }
    } else if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong key={key} className="font-semibold text-[#f0f6fc]">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (match[3] && isSafeHttpUrl(match[3])) {
      const url = match[3].replace(/[.,;:!?]+$/, '');
      const trailing = match[3].slice(url.length);
      nodes.push(
        <button
          key={key}
          type="button"
          onClick={() => onOpenLink(url)}
          title={`Open ${url} in Proxy Browser`}
          className="inline break-all text-[#58a6ff] underline decoration-[#58a6ff]/40 underline-offset-2 hover:text-[#79c0ff]"
        >
          {url}
        </button>,
      );
      if (trailing) nodes.push(trailing);
    } else {
      nodes.push(token);
    }

    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

function SafeMarkdownView({
  content,
  onOpenLink,
}: {
  content: string;
  onOpenLink: (url: string) => void;
}) {
  const blocks = useMemo(() => {
    const lines = content.replace(/\r\n/g, '\n').split('\n').slice(0, 600);
    const out: ReactNode[] = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];

      if (line.trim().startsWith('```')) {
        const lang = line.trim().slice(3).trim();
        const codeLines: string[] = [];
        i++;
        while (i < lines.length && !lines[i].trim().startsWith('```')) {
          codeLines.push(lines[i]);
          i++;
        }
        i++;
        out.push(
          <div
            key={`code-${i}`}
            className="my-3 overflow-x-auto rounded-md border border-[#30363d] bg-[#0d1117]"
          >
            {lang && (
              <div className="border-b border-[#21262d] px-3 py-1 font-mono text-[10px] uppercase tracking-wider text-[#8b949e]">
                {lang}
              </div>
            )}
            <pre className="p-3 font-mono text-xs leading-relaxed text-[#e6edf3]">
              <code>{codeLines.join('\n')}</code>
            </pre>
          </div>,
        );
        continue;
      }

      const trimmed = line.trim();
      if (!trimmed) {
        i++;
        continue;
      }

      // Skip raw HTML comment/badge-only lines so README stays clean & safe
      if (/^<!--.*-->$/.test(trimmed) || /^<img\b[^>]*>$/i.test(trimmed)) {
        i++;
        continue;
      }

      if (/^[-*_]{3,}$/.test(trimmed)) {
        out.push(<hr key={`hr-${i}`} className="my-4 border-[#30363d]" />);
        i++;
        continue;
      }

      const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
      if (headingMatch) {
        const level = headingMatch[1].length;
        const cleanText = headingMatch[2].replace(/<[^>]+>/g, '').trim();
        const headingClass =
          level === 1
            ? 'mt-4 mb-2 border-b border-[#30363d] pb-2 text-lg font-bold text-[#f0f6fc]'
            : level === 2
              ? 'mt-4 mb-2 border-b border-[#21262d] pb-1 text-base font-semibold text-[#f0f6fc]'
              : 'mt-3 mb-1.5 text-sm font-semibold text-[#e6edf3]';
        out.push(
          <div key={`h-${i}`} className={headingClass}>
            {renderInlineMarkdown(cleanText, onOpenLink, `h-${i}`)}
          </div>,
        );
        i++;
        continue;
      }

      if (/^[-*+]\s+/.test(trimmed) || /^\d+\.\s+/.test(trimmed)) {
        const items: string[] = [];
        while (
          i < lines.length &&
          (/^[-*+]\s+/.test(lines[i].trim()) || /^\d+\.\s+/.test(lines[i].trim()))
        ) {
          items.push(
            lines[i]
              .trim()
              .replace(/^(?:[-*+]|\d+\.)\s+/, '')
              .replace(/<[^>]+>/g, ''),
          );
          i++;
        }
        out.push(
          <ul key={`ul-${i}`} className="my-2 list-disc space-y-1 pl-5 text-xs leading-relaxed text-[#c9d1d9]">
            {items.map((item, itemIdx) => (
              <li key={`li-${i}-${itemIdx}`}>
                {renderInlineMarkdown(item, onOpenLink, `li-${i}-${itemIdx}`)}
              </li>
            ))}
          </ul>,
        );
        continue;
      }

      if (trimmed.startsWith('>')) {
        const quoteLines: string[] = [];
        while (i < lines.length && lines[i].trim().startsWith('>')) {
          quoteLines.push(lines[i].trim().replace(/^>\s?/, '').replace(/<[^>]+>/g, ''));
          i++;
        }
        out.push(
          <blockquote
            key={`bq-${i}`}
            className="my-2 border-l-2 border-[#30363d] pl-3 text-xs italic text-[#8b949e]"
          >
            {renderInlineMarkdown(quoteLines.join(' '), onOpenLink, `bq-${i}`)}
          </blockquote>,
        );
        continue;
      }

      // Strip raw HTML tags from paragraph lines for safe display
      const cleaned = trimmed.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      if (cleaned) {
        out.push(
          <p key={`p-${i}`} className="my-2 text-xs leading-relaxed text-[#c9d1d9]">
            {renderInlineMarkdown(cleaned, onOpenLink, `p-${i}`)}
          </p>,
        );
      }
      i++;
    }

    return out;
  }, [content, onOpenLink]);

  return <div className="space-y-0.5">{blocks}</div>;
}

export function GitHubExplorer({ onOpenInProxyBrowser, onBuildRepo }: GitHubExplorerProps) {
  const [view, setView] = useState<ExplorerView>({ kind: 'search' });
  const [searchTab, setSearchTab] = useState<SearchTab>('repos');
  const [queryInput, setQueryInput] = useState('web proxy unblocker');
  const [activePresetId, setActivePresetId] = useState<string | null>('web-proxies');
  const [sort, setSort] = useState<'best' | 'stars' | 'updated' | 'forks'>('stars');
  const [language, setLanguage] = useState('');
  const [includeForks, setIncludeForks] = useState(false);
  const [page, setPage] = useState(1);

  const [repoSearchData, setRepoSearchData] = useState<GitHubRepoSearchResponse | null>(null);
  const [userSearchData, setUserSearchData] = useState<GitHubUserSearchResponse | null>(null);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const [repoDetail, setRepoDetail] = useState<GitHubRepoDetailResponse | null>(null);
  const [repoLoading, setRepoLoading] = useState(false);
  const [repoError, setRepoError] = useState<string | null>(null);
  const [repoSubTab, setRepoSubTab] = useState<'code' | 'forks'>('code');

  const [activeFile, setActiveFile] = useState<GitHubFileContentResponse | null>(null);
  const [fileLoading, setFileLoading] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);

  const [userProfile, setUserProfile] = useState<GitHubUserProfileResponse | null>(null);
  const [userLoading, setUserLoading] = useState(false);
  const [userError, setUserError] = useState<string | null>(null);
  const [userRepoFilter, setUserRepoFilter] = useState('');

  const [bookmarks, setBookmarks] = useState<GitHubRepoCard[]>(() => readBookmarks());
  const [savedFilter, setSavedFilter] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(BOOKMARKS_STORAGE_KEY, JSON.stringify(bookmarks));
    } catch {
      // ignore storage quota errors
    }
  }, [bookmarks]);

  const bookmarkedNames = useMemo(
    () => new Set(bookmarks.map((b) => b.fullName.toLowerCase())),
    [bookmarks],
  );

  const copyText = useCallback(async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1500);
    } catch {
      // ignore clipboard error in restricted frames
    }
  }, []);

  const toggleBookmark = useCallback((repo: GitHubRepoCard) => {
    setBookmarks((prev) => {
      const exists = prev.some((item) => item.fullName.toLowerCase() === repo.fullName.toLowerCase());
      if (exists) {
        return prev.filter((item) => item.fullName.toLowerCase() !== repo.fullName.toLowerCase());
      }
      return [repo, ...prev].slice(0, 200);
    });
  }, []);

  const runSearch = useCallback(
    async (opts: {
      query: string;
      tab: 'repos' | 'users';
      sort: 'best' | 'stars' | 'updated' | 'forks';
      language: string;
      includeForks: boolean;
      page: number;
    }) => {
      const trimmed = opts.query.trim();
      if (!trimmed) {
        setSearchError('Enter a search term, proxy name, owner/repo, or GitHub URL.');
        return;
      }

      setSearchLoading(true);
      setSearchError(null);

      try {
        const params = new URLSearchParams({
          q: trimmed,
          type: opts.tab,
          page: String(opts.page),
        });
        if (opts.tab === 'repos') {
          params.set('sort', opts.sort);
          if (opts.language) params.set('language', opts.language);
          if (opts.includeForks) params.set('forks', 'true');
        }

        const res = await fetch(`/api/github/search?${params.toString()}`);
        const payload = (await res.json()) as
          | GitHubRepoSearchResponse
          | GitHubUserSearchResponse
          | { error?: string };

        if (!res.ok) {
          throw new Error(
            'error' in payload && payload.error ? payload.error : 'GitHub search failed.',
          );
        }

        if (opts.tab === 'users') {
          setUserSearchData(payload as GitHubUserSearchResponse);
        } else {
          setRepoSearchData(payload as GitHubRepoSearchResponse);
        }
      } catch (err) {
        setSearchError(err instanceof Error ? err.message : 'GitHub search failed.');
      } finally {
        setSearchLoading(false);
      }
    },
    [],
  );

  // Auto-load popular proxy repos on first mount
  useEffect(() => {
    void runSearch({
      query: 'web proxy unblocker',
      tab: 'repos',
      sort: 'stars',
      language: '',
      includeForks: false,
      page: 1,
    });
  }, [runSearch]);

  const openRepo = useCallback(
    async (owner: string, repo: string, branch?: string, path = '') => {
      setView({ kind: 'repo', owner, repo, branch, path });
      setRepoLoading(true);
      setRepoError(null);
      setActiveFile(null);
      setFileError(null);
      if (!path) setRepoSubTab('code');

      try {
        const params = new URLSearchParams();
        if (branch) params.set('branch', branch);
        if (path) params.set('path', path);
        const qs = params.toString();
        const res = await fetch(
          `/api/github/repo/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}${qs ? `?${qs}` : ''}`,
        );
        const payload = (await res.json()) as GitHubRepoDetailResponse | { error?: string };
        if (!res.ok) {
          throw new Error(
            'error' in payload && payload.error ? payload.error : 'Unable to load repository.',
          );
        }
        setRepoDetail(payload as GitHubRepoDetailResponse);
      } catch (err) {
        setRepoError(err instanceof Error ? err.message : 'Unable to load repository.');
      } finally {
        setRepoLoading(false);
      }
    },
    [],
  );

  const openFile = useCallback(
    async (owner: string, repo: string, branch: string, filePath: string) => {
      setFileLoading(true);
      setFileError(null);
      try {
        const params = new URLSearchParams({ branch, path: filePath });
        const res = await fetch(
          `/api/github/file/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}?${params.toString()}`,
        );
        const payload = (await res.json()) as GitHubFileContentResponse | { error?: string };
        if (!res.ok) {
          throw new Error(
            'error' in payload && payload.error ? payload.error : 'Unable to load file.',
          );
        }
        setActiveFile(payload as GitHubFileContentResponse);
      } catch (err) {
        setFileError(err instanceof Error ? err.message : 'Unable to load file.');
      } finally {
        setFileLoading(false);
      }
    },
    [],
  );

  const openUser = useCallback(async (username: string) => {
    setView({ kind: 'user', username });
    setUserLoading(true);
    setUserError(null);
    setUserRepoFilter('');
    try {
      const res = await fetch(`/api/github/user/${encodeURIComponent(username)}`);
      const payload = (await res.json()) as GitHubUserProfileResponse | { error?: string };
      if (!res.ok) {
        throw new Error(
          'error' in payload && payload.error ? payload.error : 'Unable to load profile.',
        );
      }
      setUserProfile(payload as GitHubUserProfileResponse);
    } catch (err) {
      setUserError(err instanceof Error ? err.message : 'Unable to load profile.');
    } finally {
      setUserLoading(false);
    }
  }, []);

  const handleOpenExternal = useCallback(
    (url: string) => {
      if (!isSafeHttpUrl(url)) return;
      const ghJump = parseDirectJump(url);
      if (ghJump) {
        if (ghJump.kind === 'repo') {
          void openRepo(ghJump.owner, ghJump.repo);
        } else {
          void openUser(ghJump.username);
        }
        return;
      }
      if (onOpenInProxyBrowser) {
        onOpenInProxyBrowser(url);
      } else {
        void copyText(url, `url-${url}`);
      }
    },
    [copyText, onOpenInProxyBrowser, openRepo, openUser],
  );

  function handleSearchSubmit(e: FormEvent) {
    e.preventDefault();
    const jump = parseDirectJump(queryInput);
    if (jump) {
      if (jump.kind === 'repo') {
        void openRepo(jump.owner, jump.repo);
      } else {
        void openUser(jump.username);
      }
      return;
    }

    const nextTab: 'repos' | 'users' = searchTab === 'users' ? 'users' : 'repos';
    setSearchTab(nextTab);
    setView({ kind: 'search' });
    setActivePresetId(null);
    setPage(1);
    void runSearch({
      query: queryInput,
      tab: nextTab,
      sort,
      language,
      includeForks,
      page: 1,
    });
  }

  function handleSelectPreset(preset: ProxyPreset) {
    const nextSort = preset.sort ?? 'stars';
    const nextForks = Boolean(preset.includeForks);
    const nextLang = preset.language ?? '';
    setQueryInput(preset.query);
    setActivePresetId(preset.id);
    setSearchTab('repos');
    setSort(nextSort);
    setIncludeForks(nextForks);
    setLanguage(nextLang);
    setPage(1);
    setView({ kind: 'search' });
    void runSearch({
      query: preset.query,
      tab: 'repos',
      sort: nextSort,
      language: nextLang,
      includeForks: nextForks,
      page: 1,
    });
  }

  function handleFilterChange(next: {
    sort?: 'best' | 'stars' | 'updated' | 'forks';
    language?: string;
    includeForks?: boolean;
    page?: number;
    tab?: SearchTab;
  }) {
    const nextTab = next.tab ?? searchTab;
    const nextSort = next.sort ?? sort;
    const nextLang = next.language !== undefined ? next.language : language;
    const nextForks = next.includeForks !== undefined ? next.includeForks : includeForks;
    const nextPage = next.page ?? 1;

    setSearchTab(nextTab);
    setSort(nextSort);
    setLanguage(nextLang);
    setIncludeForks(nextForks);
    setPage(nextPage);

    if (nextTab === 'saved') return;
    if (!queryInput.trim()) return;

    void runSearch({
      query: queryInput,
      tab: nextTab,
      sort: nextSort,
      language: nextLang,
      includeForks: nextForks,
      page: nextPage,
    });
  }

  const filteredBookmarks = useMemo(() => {
    const q = savedFilter.trim().toLowerCase();
    if (!q) return bookmarks;
    return bookmarks.filter(
      (b) =>
        b.fullName.toLowerCase().includes(q) ||
        b.description.toLowerCase().includes(q) ||
        b.proxyTags.some((t) => t.toLowerCase().includes(q)),
    );
  }, [bookmarks, savedFilter]);

  const filteredUserRepos = useMemo(() => {
    if (!userProfile) return [];
    const q = userRepoFilter.trim().toLowerCase();
    if (!q) return userProfile.repos;
    return userProfile.repos.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.description.toLowerCase().includes(q) ||
        (r.language ?? '').toLowerCase().includes(q) ||
        r.proxyTags.some((t) => t.toLowerCase().includes(q)),
    );
  }, [userProfile, userRepoFilter]);

  const renderRepoCard = (repo: GitHubRepoCard) => {
    const isSaved = bookmarkedNames.has(repo.fullName.toLowerCase());
    const liveUrl = repo.homepage && isSafeHttpUrl(repo.homepage) ? repo.homepage : repo.pagesUrl;
    const dotClass = repo.language ? (LANGUAGE_DOT_COLORS[repo.language] ?? 'bg-[#8b949e]') : '';

    return (
      <article
        key={repo.id || repo.fullName}
        className="flex flex-col justify-between rounded-lg border border-[#30363d] bg-[#161b22] p-4 transition-colors hover:border-[#484f58]"
      >
        <div>
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5 text-sm">
                <button
                  type="button"
                  onClick={() => void openUser(repo.owner)}
                  className="truncate text-[#8b949e] hover:text-[#58a6ff] hover:underline"
                >
                  {repo.owner}
                </button>
                <span className="text-[#484f58]">/</span>
                <button
                  type="button"
                  onClick={() => void openRepo(repo.owner, repo.name, repo.defaultBranch)}
                  className="truncate font-semibold text-[#58a6ff] hover:underline"
                >
                  {repo.name}
                </button>
              </div>
              {(repo.isFork || repo.archived || repo.proxyTags.length > 0) && (
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
                  {repo.isFork && (
                    <span className="inline-flex items-center gap-1 font-medium text-[#8b949e]">
                      <GitFork className="h-2.5 w-2.5" aria-hidden="true" />
                      Fork
                    </span>
                  )}
                  {repo.archived && (
                    <span className="inline-flex items-center gap-1 font-medium text-amber-300">
                      {repo.isFork && <span aria-hidden="true" className="text-[#484f58]">·</span>}
                      <Archive className="h-2.5 w-2.5" aria-hidden="true" />
                      Archived
                    </span>
                  )}
                  {repo.proxyTags.slice(0, 3).map((tag, idx) => (
                    <span key={tag} className="font-medium text-emerald-300">
                      {(repo.isFork || repo.archived || idx > 0) && (
                        <span aria-hidden="true" className="mr-1.5 text-[#484f58]">
                          ·
                        </span>
                      )}
                      {tag}
                    </span>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => toggleBookmark(repo)}
              aria-label={isSaved ? `Remove ${repo.fullName} from saved` : `Save ${repo.fullName}`}
              className={`shrink-0 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                isSaved
                  ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                  : 'border-[#30363d] bg-[#21262d] text-[#8b949e] hover:border-[#484f58] hover:text-[#f0f6fc]'
              }`}
            >
              <Bookmark
                className={`h-3.5 w-3.5 ${isSaved ? 'fill-amber-300' : ''}`}
                aria-hidden="true"
              />
            </button>
          </div>

          <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-[#c9d1d9]">
            {repo.description || 'No repository description provided.'}
          </p>

          {repo.topics.length > 0 && (
            <div className="mt-2.5 flex flex-wrap gap-1">
              {repo.topics.slice(0, 4).map((topic) => (
                <button
                  key={topic}
                  type="button"
                  onClick={() => {
                    setQueryInput(topic);
                    setActivePresetId(null);
                    setSearchTab('repos');
                    setPage(1);
                    setView({ kind: 'search' });
                    void runSearch({
                      query: topic,
                      tab: 'repos',
                      sort,
                      language: '',
                      includeForks,
                      page: 1,
                    });
                  }}
                  className="rounded border border-[#388bfd]/30 bg-[#388bfd]/10 px-1.5 py-0.5 text-[10px] font-medium text-[#79c0ff] hover:bg-[#388bfd]/20"
                >
                  {topic}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="mt-3 border-t border-[#21262d] pt-3">
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#8b949e]">
            {repo.language && (
              <span className="inline-flex items-center gap-1.5">
                <span className={`h-2 w-2 rounded-full ${dotClass}`} aria-hidden="true" />
                {repo.language}
              </span>
            )}
            <span className="inline-flex items-center gap-1 tabular-nums">
              <Star className="h-3 w-3 text-amber-400" aria-hidden="true" />
              {formatCompactNumber(repo.stars)}
            </span>
            <span className="inline-flex items-center gap-1 tabular-nums">
              <GitFork className="h-3 w-3" aria-hidden="true" />
              {formatCompactNumber(repo.forks)}
            </span>
            {repo.updatedAt && (
              <span className="ml-auto text-[10px] text-[#6e7681]">
                Updated {formatRelativeDate(repo.updatedAt)}
              </span>
            )}
          </div>

          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => void openRepo(repo.owner, repo.name, repo.defaultBranch)}
              className="inline-flex items-center gap-1 rounded-md border border-[#30363d] bg-[#21262d] px-2.5 py-1 text-[11px] font-medium text-[#e6edf3] hover:border-[#484f58] hover:bg-[#30363d]"
            >
              <Code2 className="h-3 w-3" aria-hidden="true" />
              Browse Code & Links
            </button>
            {onBuildRepo && (
              <button
                type="button"
                onClick={() => onBuildRepo(repo.htmlUrl)}
                className="inline-flex items-center gap-1 rounded-md border border-[#2ea043]/50 bg-[#238636] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#2ea043]"
              >
                <Hammer className="h-3 w-3" aria-hidden="true" />
                Build Live
              </button>
            )}
            {liveUrl && onOpenInProxyBrowser && (
              <button
                type="button"
                onClick={() => onOpenInProxyBrowser(liveUrl)}
                title={`Open ${liveUrl} in Proxy Browser`}
                className="inline-flex items-center gap-1 rounded-md border border-[#30363d] bg-[#0d1117] px-2 py-1 text-[11px] font-medium text-[#79c0ff] hover:border-[#58a6ff]/50"
              >
                <Globe className="h-3 w-3" aria-hidden="true" />
                Proxy
              </button>
            )}
          </div>
        </div>
      </article>
    );
  };

  return (
    <div className="overflow-hidden rounded-xl border border-[#30363d] bg-[#0d1117] text-[#e6edf3] shadow-lg">
      {/* Top GitHub Header + Search Bar */}
      <div className="border-b border-[#30363d] bg-[#161b22] px-4 py-3.5 sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setView({ kind: 'search' })}
              className="flex items-center gap-2 text-left"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#30363d] bg-[#0d1117] text-[#f0f6fc]">
                <GitBranch className="h-4 w-4" aria-hidden="true" />
              </span>
              <div>
                <span className="text-sm font-bold tracking-tight text-[#f0f6fc]">
                  GitHub Explorer
                </span>
                <p className="text-[11px] text-[#8b949e]">
                  Search repos & users, paste any owner/repo or URL, extract live proxy links & forks
                </p>
              </div>
            </button>
          </div>

          <div className="inline-flex items-center gap-1 rounded-md border border-[#30363d] bg-[#0d1117] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => {
                setView({ kind: 'search' });
                handleFilterChange({ tab: 'repos', page: 1 });
              }}
              className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                view.kind === 'search' && searchTab === 'repos'
                  ? 'bg-[#21262d] text-[#f0f6fc]'
                  : 'text-[#8b949e] hover:text-[#f0f6fc]'
              }`}
            >
              <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
              Repos
            </button>
            <button
              type="button"
              onClick={() => {
                setView({ kind: 'search' });
                handleFilterChange({ tab: 'users', page: 1 });
              }}
              className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                view.kind === 'search' && searchTab === 'users'
                  ? 'bg-[#21262d] text-[#f0f6fc]'
                  : 'text-[#8b949e] hover:text-[#f0f6fc]'
              }`}
            >
              <Users className="h-3.5 w-3.5" aria-hidden="true" />
              Users
            </button>
            <button
              type="button"
              onClick={() => {
                setView({ kind: 'search' });
                setSearchTab('saved');
              }}
              className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                view.kind === 'search' && searchTab === 'saved'
                  ? 'bg-[#21262d] text-[#f0f6fc]'
                  : 'text-[#8b949e] hover:text-[#f0f6fc]'
              }`}
            >
              <Bookmark className="h-3.5 w-3.5" aria-hidden="true" />
              Saved ({bookmarks.length})
            </button>
          </div>
        </div>

        <form onSubmit={handleSearchSubmit} className="mt-3 flex flex-wrap gap-2">
          <div className="relative min-w-[240px] flex-1">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#6e7681]"
              aria-hidden="true"
            />
            <input
              type="text"
              value={queryInput}
              onChange={(e) => setQueryInput(e.target.value)}
              placeholder="Search GitHub (e.g. ultraviolet proxy), jump to owner/repo, @user, or paste GitHub URL..."
              className="w-full rounded-md border border-[#30363d] bg-[#0d1117] py-2 pr-8 pl-9 text-xs text-[#f0f6fc] placeholder-[#6e7681] focus:border-[#58a6ff] focus:outline-none"
            />
            {queryInput && (
              <button
                type="button"
                onClick={() => setQueryInput('')}
                aria-label="Clear search"
                className="absolute top-1/2 right-2.5 -translate-y-1/2 text-[#6e7681] hover:text-[#c9d1d9]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <button
            type="submit"
            disabled={searchLoading}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#2ea043]/60 bg-[#238636] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#2ea043] disabled:opacity-60"
          >
            {searchLoading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Search className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            Search / Jump
          </button>
        </form>

        {/* Quick Proxy Discovery Preset Chips */}
        <div className="mt-3 flex items-center gap-1.5 overflow-x-auto pb-0.5">
          <span className="inline-flex shrink-0 items-center gap-1 pr-1 text-[10px] font-semibold uppercase tracking-wider text-[#8b949e]">
            <Sparkles className="h-3 w-3 text-emerald-400" aria-hidden="true" />
            Quick find:
          </span>
          {PROXY_PRESETS.map((preset) => {
            const active = view.kind === 'search' && searchTab === 'repos' && activePresetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => handleSelectPreset(preset)}
                className={`shrink-0 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  active
                    ? 'border-[#58a6ff]/60 bg-[#388bfd]/20 text-[#79c0ff]'
                    : 'border-[#30363d] bg-[#0d1117] text-[#c9d1d9] hover:border-[#484f58] hover:bg-[#21262d]'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Content Area */}
      <div className="p-4 sm:p-5">
        {/* VIEW: SEARCH */}
        {view.kind === 'search' && searchTab === 'repos' && (
          <div>
            {/* Filter Controls */}
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#30363d] bg-[#161b22] px-3.5 py-2.5">
              <div className="flex flex-wrap items-center gap-2.5">
                <label className="inline-flex items-center gap-1.5 text-[11px] text-[#8b949e]">
                  <span>Sort</span>
                  <select
                    value={sort}
                    onChange={(e) =>
                      handleFilterChange({
                        sort: e.target.value as 'best' | 'stars' | 'updated' | 'forks',
                        page: 1,
                      })
                    }
                    className="rounded border border-[#30363d] bg-[#0d1117] px-2 py-1 text-[11px] font-medium text-[#e6edf3] focus:border-[#58a6ff] focus:outline-none"
                  >
                    <option value="stars">Most Stars</option>
                    <option value="updated">Recently Updated</option>
                    <option value="forks">Most Forks</option>
                    <option value="best">Best Match</option>
                  </select>
                </label>

                <label className="inline-flex items-center gap-1.5 text-[11px] text-[#8b949e]">
                  <span>Language</span>
                  <select
                    value={language}
                    onChange={(e) => handleFilterChange({ language: e.target.value, page: 1 })}
                    className="rounded border border-[#30363d] bg-[#0d1117] px-2 py-1 text-[11px] font-medium text-[#e6edf3] focus:border-[#58a6ff] focus:outline-none"
                  >
                    <option value="">All languages</option>
                    {LANGUAGE_OPTIONS.filter(Boolean).map((lang) => (
                      <option key={lang} value={lang}>
                        {lang}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-[#c9d1d9]">
                  <input
                    type="checkbox"
                    checked={includeForks}
                    onChange={(e) => handleFilterChange({ includeForks: e.target.checked, page: 1 })}
                    className="h-3.5 w-3.5 rounded border-[#30363d] bg-[#0d1117] accent-[#238636]"
                  />
                  <span>Include Forks</span>
                </label>
              </div>

              {repoSearchData && !searchLoading && (
                <div className="flex items-center gap-2 text-[11px] text-[#8b949e]">
                  <span className="tabular-nums">
                    {repoSearchData.totalCount > 0
                      ? `${repoSearchData.totalCount.toLocaleString()} results`
                      : `${repoSearchData.items.length} shown`}
                  </span>
                  {repoSearchData.usedFallback && (
                    <span className="text-[10px] font-medium text-amber-300">
                      · Web fallback
                    </span>
                  )}
                </div>
              )}
            </div>

            {searchError && (
              <div className="mb-4 flex items-center gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200">
                <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{searchError}</span>
              </div>
            )}

            {searchLoading ? (
              <div className="flex flex-col items-center justify-center py-16 text-xs text-[#8b949e]">
                <Loader2 className="mb-2 h-6 w-6 animate-spin text-[#58a6ff]" aria-hidden="true" />
                Searching GitHub repositories…
              </div>
            ) : repoSearchData && repoSearchData.items.length > 0 ? (
              <>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {repoSearchData.items.map(renderRepoCard)}
                </div>

                {/* Pagination */}
                <div className="mt-5 flex items-center justify-between border-t border-[#21262d] pt-4 text-xs">
                  <button
                    type="button"
                    disabled={page <= 1 || searchLoading}
                    onClick={() => handleFilterChange({ page: Math.max(1, page - 1) })}
                    className="inline-flex items-center gap-1 rounded-md border border-[#30363d] bg-[#161b22] px-3 py-1.5 font-medium text-[#c9d1d9] hover:border-[#484f58] hover:text-white disabled:opacity-40"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    Previous
                  </button>
                  <span className="text-[#8b949e] tabular-nums">Page {page}</span>
                  <button
                    type="button"
                    disabled={repoSearchData.items.length < 10 || page >= 30 || searchLoading}
                    onClick={() => handleFilterChange({ page: page + 1 })}
                    className="inline-flex items-center gap-1 rounded-md border border-[#30363d] bg-[#161b22] px-3 py-1.5 font-medium text-[#c9d1d9] hover:border-[#484f58] hover:text-white disabled:opacity-40"
                  >
                    Next
                    <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </>
            ) : (
              <div className="rounded-lg border border-[#30363d] bg-[#161b22] py-14 text-center text-xs text-[#8b949e]">
                No repositories matched that search. Try toggling <strong className="text-[#e6edf3]">Include Forks</strong> or picking a quick proxy preset above.
              </div>
            )}
          </div>
        )}

        {/* VIEW: USERS SEARCH */}
        {view.kind === 'search' && searchTab === 'users' && (
          <div>
            {searchError && (
              <div className="mb-4 flex items-center gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200">
                <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{searchError}</span>
              </div>
            )}

            {searchLoading ? (
              <div className="flex flex-col items-center justify-center py-16 text-xs text-[#8b949e]">
                <Loader2 className="mb-2 h-6 w-6 animate-spin text-[#58a6ff]" aria-hidden="true" />
                Searching GitHub users & organizations…
              </div>
            ) : userSearchData && userSearchData.items.length > 0 ? (
              <>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {userSearchData.items.map((user: GitHubUserCard) => (
                    <button
                      key={user.login}
                      type="button"
                      onClick={() => void openUser(user.login)}
                      className="flex items-center gap-3 rounded-lg border border-[#30363d] bg-[#161b22] p-3.5 text-left transition-colors hover:border-[#58a6ff]/60"
                    >
                      {user.avatarUrl ? (
                        <img
                          src={user.avatarUrl}
                          alt={user.login}
                          className="h-10 w-10 shrink-0 rounded-full border border-[#30363d] bg-[#0d1117] object-cover"
                          loading="lazy"
                        />
                      ) : (
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[#30363d] bg-[#0d1117] text-[#8b949e]">
                          <User className="h-4 w-4" aria-hidden="true" />
                        </span>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-semibold text-[#58a6ff]">
                          {user.login}
                        </div>
                        <div className="text-[11px] text-[#8b949e]">{user.type}</div>
                      </div>
                      <ChevronRight className="h-4 w-4 shrink-0 text-[#6e7681]" aria-hidden="true" />
                    </button>
                  ))}
                </div>

                <div className="mt-5 flex items-center justify-between border-t border-[#21262d] pt-4 text-xs">
                  <button
                    type="button"
                    disabled={page <= 1 || searchLoading}
                    onClick={() => handleFilterChange({ tab: 'users', page: Math.max(1, page - 1) })}
                    className="inline-flex items-center gap-1 rounded-md border border-[#30363d] bg-[#161b22] px-3 py-1.5 font-medium text-[#c9d1d9] hover:border-[#484f58] hover:text-white disabled:opacity-40"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    Previous
                  </button>
                  <span className="text-[#8b949e] tabular-nums">Page {page}</span>
                  <button
                    type="button"
                    disabled={userSearchData.items.length < 10 || page >= 30 || searchLoading}
                    onClick={() => handleFilterChange({ tab: 'users', page: page + 1 })}
                    className="inline-flex items-center gap-1 rounded-md border border-[#30363d] bg-[#161b22] px-3 py-1.5 font-medium text-[#c9d1d9] hover:border-[#484f58] hover:text-white disabled:opacity-40"
                  >
                    Next
                    <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </>
            ) : (
              <div className="rounded-lg border border-[#30363d] bg-[#161b22] py-14 text-center text-xs text-[#8b949e]">
                No GitHub accounts found. Try a different username or type <code className="rounded bg-[#0d1117] px-1.5 py-0.5 text-[#e6edf3]">@username</code> to jump directly.
              </div>
            )}
          </div>
        )}

        {/* VIEW: SAVED BOOKMARKS */}
        {view.kind === 'search' && searchTab === 'saved' && (
          <div>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs text-[#8b949e]">
                Saved locally in this browser ({bookmarks.length} bookmarked repos).
              </div>
              {bookmarks.length > 0 && (
                <input
                  type="text"
                  value={savedFilter}
                  onChange={(e) => setSavedFilter(e.target.value)}
                  placeholder="Filter saved repos..."
                  className="rounded-md border border-[#30363d] bg-[#161b22] px-2.5 py-1.5 text-xs text-[#f0f6fc] placeholder-[#6e7681] focus:border-[#58a6ff] focus:outline-none"
                />
              )}
            </div>
            {filteredBookmarks.length > 0 ? (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {filteredBookmarks.map(renderRepoCard)}
              </div>
            ) : (
              <div className="rounded-lg border border-[#30363d] bg-[#161b22] py-14 text-center text-xs text-[#8b949e]">
                {bookmarks.length === 0
                  ? 'No bookmarked repositories yet. Click the bookmark icon on any repo card to save it here.'
                  : 'No saved repositories match that filter.'}
              </div>
            )}
          </div>
        )}

        {/* VIEW: USER PROFILE */}
        {view.kind === 'user' && (
          <div>
            <button
              type="button"
              onClick={() => setView({ kind: 'search' })}
              className="mb-4 inline-flex items-center gap-1.5 rounded-md border border-[#30363d] bg-[#161b22] px-3 py-1.5 text-xs font-medium text-[#c9d1d9] hover:border-[#484f58] hover:text-white"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Back to Search
            </button>

            {userError && (
              <div className="mb-4 flex items-center gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200">
                <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{userError}</span>
              </div>
            )}

            {userLoading ? (
              <div className="flex flex-col items-center justify-center py-16 text-xs text-[#8b949e]">
                <Loader2 className="mb-2 h-6 w-6 animate-spin text-[#58a6ff]" aria-hidden="true" />
                Loading @{view.username}…
              </div>
            ) : userProfile ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-start gap-4 rounded-lg border border-[#30363d] bg-[#161b22] p-4">
                  {userProfile.avatarUrl ? (
                    <img
                      src={userProfile.avatarUrl}
                      alt={userProfile.login}
                      className="h-16 w-16 shrink-0 rounded-full border border-[#30363d] bg-[#0d1117] object-cover"
                    />
                  ) : (
                    <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full border border-[#30363d] bg-[#0d1117] text-[#8b949e]">
                      <User className="h-7 w-7" aria-hidden="true" />
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-lg font-bold text-[#f0f6fc]">
                        {userProfile.name || userProfile.login}
                      </h2>
                      <span className="text-xs text-[#8b949e]">
                        @{userProfile.login} · {userProfile.type}
                      </span>
                    </div>
                    {userProfile.bio && (
                      <p className="mt-1.5 text-xs leading-relaxed text-[#c9d1d9]">
                        {userProfile.bio}
                      </p>
                    )}
                    <div className="mt-2.5 flex flex-wrap items-center gap-4 text-[11px] text-[#8b949e]">
                      <span className="tabular-nums">
                        <strong className="text-[#f0f6fc]">{userProfile.publicRepos}</strong> repos
                      </span>
                      {userProfile.followers !== null && (
                        <span className="tabular-nums">
                          <strong className="text-[#f0f6fc]">
                            {formatCompactNumber(userProfile.followers)}
                          </strong>{' '}
                          followers
                        </span>
                      )}
                      {userProfile.following !== null && (
                        <span className="tabular-nums">
                          <strong className="text-[#f0f6fc]">
                            {formatCompactNumber(userProfile.following)}
                          </strong>{' '}
                          following
                        </span>
                      )}
                      {userProfile.location && (
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="h-3 w-3" aria-hidden="true" />
                          {userProfile.location}
                        </span>
                      )}
                      {userProfile.blog && (
                        <button
                          type="button"
                          onClick={() => {
                            const url = /^https?:\/\//i.test(userProfile.blog!)
                              ? userProfile.blog!
                              : `https://${userProfile.blog!}`;
                            handleOpenExternal(url);
                          }}
                          className="inline-flex items-center gap-1 text-[#58a6ff] hover:underline"
                        >
                          <Link2 className="h-3 w-3" aria-hidden="true" />
                          {userProfile.blog}
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[#8b949e]">
                    Public Repositories ({filteredUserRepos.length})
                  </h3>
                  <input
                    type="text"
                    value={userRepoFilter}
                    onChange={(e) => setUserRepoFilter(e.target.value)}
                    placeholder="Filter this account's repos..."
                    className="rounded-md border border-[#30363d] bg-[#161b22] px-2.5 py-1.5 text-xs text-[#f0f6fc] placeholder-[#6e7681] focus:border-[#58a6ff] focus:outline-none"
                  />
                </div>

                {filteredUserRepos.length > 0 ? (
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    {filteredUserRepos.map(renderRepoCard)}
                  </div>
                ) : (
                  <div className="rounded-lg border border-[#30363d] bg-[#161b22] py-12 text-center text-xs text-[#8b949e]">
                    No repositories matched that filter.
                  </div>
                )}
              </div>
            ) : null}
          </div>
        )}

        {/* VIEW: REPOSITORY DETAIL */}
        {view.kind === 'repo' && (
          <div>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setView({ kind: 'search' })}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#30363d] bg-[#161b22] px-3 py-1.5 font-medium text-[#c9d1d9] hover:border-[#484f58] hover:text-white"
                >
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  Search
                </button>
                <span className="text-[#484f58]">/</span>
                <button
                  type="button"
                  onClick={() => void openUser(view.owner)}
                  className="font-medium text-[#58a6ff] hover:underline"
                >
                  {view.owner}
                </button>
                <span className="text-[#484f58]">/</span>
                <button
                  type="button"
                  onClick={() => void openRepo(view.owner, view.repo, repoDetail?.branch)}
                  className="font-bold text-[#f0f6fc] hover:underline"
                >
                  {view.repo}
                </button>
                {repoDetail?.branch && (
                  <span className="inline-flex items-center gap-1 font-mono text-[10px] text-[#8b949e]">
                    <span aria-hidden="true" className="text-[#484f58]">·</span>
                    <GitBranch className="h-2.5 w-2.5" aria-hidden="true" />
                    {repoDetail.branch}
                  </span>
                )}
              </div>

              {repoDetail && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void copyText(repoDetail.repo.htmlUrl, 'repo-url')}
                    className="inline-flex items-center gap-1 rounded-md border border-[#30363d] bg-[#161b22] px-2.5 py-1.5 text-[11px] font-medium text-[#c9d1d9] hover:border-[#484f58] hover:text-white"
                  >
                    {copiedKey === 'repo-url' ? (
                      <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    {copiedKey === 'repo-url' ? 'Copied' : 'Copy URL'}
                  </button>

                  <button
                    type="button"
                    onClick={() => toggleBookmark(repoDetail.repo)}
                    className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
                      bookmarkedNames.has(repoDetail.repo.fullName.toLowerCase())
                        ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                        : 'border-[#30363d] bg-[#161b22] text-[#c9d1d9] hover:border-[#484f58] hover:text-white'
                    }`}
                  >
                    <Bookmark
                      className={`h-3.5 w-3.5 ${
                        bookmarkedNames.has(repoDetail.repo.fullName.toLowerCase())
                          ? 'fill-amber-300'
                          : ''
                      }`}
                      aria-hidden="true"
                    />
                    {bookmarkedNames.has(repoDetail.repo.fullName.toLowerCase()) ? 'Saved' : 'Save'}
                  </button>

                  {onBuildRepo && (
                    <button
                      type="button"
                      onClick={() => onBuildRepo(repoDetail.repo.htmlUrl)}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#2ea043]/60 bg-[#238636] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#2ea043]"
                    >
                      <Hammer className="h-3.5 w-3.5" aria-hidden="true" />
                      Build Live
                    </button>
                  )}
                </div>
              )}
            </div>

            {repoError && (
              <div className="mb-4 flex items-center gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200">
                <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{repoError}</span>
              </div>
            )}

            {repoLoading ? (
              <div className="flex flex-col items-center justify-center py-16 text-xs text-[#8b949e]">
                <Loader2 className="mb-2 h-6 w-6 animate-spin text-[#58a6ff]" aria-hidden="true" />
                Loading {view.owner}/{view.repo}…
              </div>
            ) : repoDetail ? (
              <div className="space-y-4">
                {/* Repo Summary Card */}
                <div className="rounded-lg border border-[#30363d] bg-[#161b22] p-4">
                  <p className="text-xs leading-relaxed text-[#c9d1d9]">
                    {repoDetail.repo.description || 'No description provided for this repository.'}
                  </p>
                  {repoDetail.repo.parentFullName && (
                    <p className="mt-1.5 text-[11px] text-[#8b949e]">
                      Forked from{' '}
                      <button
                        type="button"
                        onClick={() => {
                          const [pOwner, pRepo] = repoDetail.repo.parentFullName!.split('/');
                          if (pOwner && pRepo) void openRepo(pOwner, pRepo);
                        }}
                        className="text-[#58a6ff] hover:underline"
                      >
                        {repoDetail.repo.parentFullName}
                      </button>
                    </p>
                  )}

                  <div className="mt-3 flex flex-wrap items-center gap-4 text-[11px] text-[#8b949e]">
                    <span className="inline-flex items-center gap-1 tabular-nums">
                      <Star className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                      <strong className="text-[#f0f6fc]">
                        {formatCompactNumber(repoDetail.repo.stars)}
                      </strong>{' '}
                      stars
                    </span>
                    <span className="inline-flex items-center gap-1 tabular-nums">
                      <GitFork className="h-3.5 w-3.5" aria-hidden="true" />
                      <strong className="text-[#f0f6fc]">
                        {formatCompactNumber(repoDetail.repo.forks)}
                      </strong>{' '}
                      forks
                    </span>
                    <span className="inline-flex items-center gap-1 tabular-nums">
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      <strong className="text-[#f0f6fc]">
                        {formatCompactNumber(repoDetail.repo.watchers)}
                      </strong>{' '}
                      watching
                    </span>
                    {repoDetail.repo.license && (
                      <span className="inline-flex items-center gap-1">
                        <Scale className="h-3.5 w-3.5" aria-hidden="true" />
                        {repoDetail.repo.license}
                      </span>
                    )}
                    {repoDetail.repo.updatedAt && (
                      <span>Updated {formatRelativeDate(repoDetail.repo.updatedAt)}</span>
                    )}
                  </div>

                  {repoDetail.repo.proxyTags.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px] font-medium text-emerald-300">
                      {repoDetail.repo.proxyTags.map((tag, idx) => (
                        <span key={tag}>
                          {idx > 0 && (
                            <span aria-hidden="true" className="mr-1.5 text-[#484f58]">
                              ·
                            </span>
                          )}
                          {tag}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {/* Prominent Extracted Live Links & Mirrors Panel */}
                {repoDetail.extractedLinks.length > 0 && (
                  <div className="rounded-lg border border-emerald-500/35 bg-emerald-950/20 p-4">
                    <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Globe className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                        <h3 className="text-xs font-bold text-emerald-200">
                          Extracted Live Links & Mirrors ({repoDetail.extractedLinks.length})
                        </h3>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          void copyText(
                            repoDetail.extractedLinks.map((l) => l.url).join('\n'),
                            'copy-all-links',
                          )
                        }
                        className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-200 hover:bg-emerald-500/20"
                      >
                        {copiedKey === 'copy-all-links' ? (
                          <Check className="h-3 w-3" aria-hidden="true" />
                        ) : (
                          <Copy className="h-3 w-3" aria-hidden="true" />
                        )}
                        {copiedKey === 'copy-all-links' ? 'Copied All' : 'Copy All Links'}
                      </button>
                    </div>

                    <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
                      {repoDetail.extractedLinks.map((link) => (
                        <div
                          key={link.url}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#30363d] bg-[#0d1117] px-3 py-2 text-xs"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="truncate font-mono text-[11px] text-[#79c0ff]">
                              {link.url}
                            </div>
                            <div className="text-[10px] text-[#8b949e]">
                              {link.host} · found in {link.source}
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            {onOpenInProxyBrowser && (
                              <button
                                type="button"
                                onClick={() => onOpenInProxyBrowser(link.url)}
                                className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500"
                              >
                                <Globe className="h-3 w-3" aria-hidden="true" />
                                Open in Proxy
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void copyText(link.url, `link-${link.url}`)}
                              className="inline-flex items-center gap-1 rounded border border-[#30363d] bg-[#21262d] px-2 py-1 text-[11px] text-[#c9d1d9] hover:text-white"
                            >
                              {copiedKey === `link-${link.url}` ? (
                                <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                              ) : (
                                <Copy className="h-3 w-3" aria-hidden="true" />
                              )}
                              {copiedKey === `link-${link.url}` ? 'Copied' : 'Copy'}
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Repo Sub-tabs */}
                <div className="flex items-center gap-1 border-b border-[#30363d]">
                  <button
                    type="button"
                    onClick={() => setRepoSubTab('code')}
                    className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-semibold transition-colors ${
                      repoSubTab === 'code'
                        ? 'border-[#f78166] text-[#f0f6fc]'
                        : 'border-transparent text-[#8b949e] hover:text-[#e6edf3]'
                    }`}
                  >
                    <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Code & README
                  </button>
                  <button
                    type="button"
                    onClick={() => setRepoSubTab('forks')}
                    className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-semibold transition-colors ${
                      repoSubTab === 'forks'
                        ? 'border-[#f78166] text-[#f0f6fc]'
                        : 'border-transparent text-[#8b949e] hover:text-[#e6edf3]'
                    }`}
                  >
                    <GitFork className="h-3.5 w-3.5" aria-hidden="true" />
                    Active Forks ({repoDetail.recentForks.length})
                  </button>
                </div>

                {repoSubTab === 'code' && (
                  <div className="space-y-4">
                    {/* Directory Tree */}
                    <div className="overflow-hidden rounded-lg border border-[#30363d] bg-[#161b22]">
                      <div className="flex flex-wrap items-center gap-1 border-b border-[#30363d] bg-[#161b22] px-3.5 py-2 text-xs">
                        <button
                          type="button"
                          onClick={() =>
                            void openRepo(repoDetail.repo.owner, repoDetail.repo.name, repoDetail.branch, '')
                          }
                          className="font-semibold text-[#58a6ff] hover:underline"
                        >
                          {repoDetail.repo.name}
                        </button>
                        {repoDetail.path
                          .split('/')
                          .filter(Boolean)
                          .map((segment, index, arr) => {
                            const partial = arr.slice(0, index + 1).join('/');
                            return (
                              <span key={partial} className="inline-flex items-center gap-1">
                                <span className="text-[#484f58]">/</span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void openRepo(
                                      repoDetail.repo.owner,
                                      repoDetail.repo.name,
                                      repoDetail.branch,
                                      partial,
                                    )
                                  }
                                  className="text-[#c9d1d9] hover:text-[#58a6ff] hover:underline"
                                >
                                  {segment}
                                </button>
                              </span>
                            );
                          })}
                      </div>

                      {repoDetail.path && (
                        <button
                          type="button"
                          onClick={() => {
                            const parent = repoDetail.path.split('/').slice(0, -1).join('/');
                            void openRepo(
                              repoDetail.repo.owner,
                              repoDetail.repo.name,
                              repoDetail.branch,
                              parent,
                            );
                          }}
                          className="flex w-full items-center gap-2 border-b border-[#21262d] bg-[#0d1117] px-3.5 py-2 text-left font-mono text-xs text-[#58a6ff] hover:bg-[#161b22]"
                        >
                          ..
                        </button>
                      )}

                      <div className="max-h-72 divide-y divide-[#21262d] overflow-y-auto bg-[#0d1117]">
                        {repoDetail.entries.length > 0 ? (
                          repoDetail.entries.map((entry) => (
                            <button
                              key={entry.path}
                              type="button"
                              onClick={() => {
                                if (entry.type === 'dir') {
                                  void openRepo(
                                    repoDetail.repo.owner,
                                    repoDetail.repo.name,
                                    repoDetail.branch,
                                    entry.path,
                                  );
                                } else {
                                  void openFile(
                                    repoDetail.repo.owner,
                                    repoDetail.repo.name,
                                    repoDetail.branch,
                                    entry.path,
                                  );
                                }
                              }}
                              className="flex w-full items-center justify-between gap-3 px-3.5 py-2 text-left text-xs transition-colors hover:bg-[#161b22]"
                            >
                              <span className="inline-flex min-w-0 items-center gap-2">
                                {entry.type === 'dir' ? (
                                  <Folder
                                    className="h-3.5 w-3.5 shrink-0 text-[#54aeff]"
                                    aria-hidden="true"
                                  />
                                ) : (
                                  <FileCode2
                                    className="h-3.5 w-3.5 shrink-0 text-[#8b949e]"
                                    aria-hidden="true"
                                  />
                                )}
                                <span
                                  className={`truncate ${
                                    activeFile?.path === entry.path
                                      ? 'font-semibold text-[#58a6ff]'
                                      : 'text-[#e6edf3]'
                                  }`}
                                >
                                  {entry.name}
                                </span>
                              </span>
                              {entry.type === 'file' && entry.size > 0 && (
                                <span className="shrink-0 font-mono text-[10px] text-[#6e7681]">
                                  {formatFileSize(entry.size)}
                                </span>
                              )}
                            </button>
                          ))
                        ) : (
                          <div className="px-3.5 py-6 text-center text-xs text-[#8b949e]">
                            No files listed for this path.
                          </div>
                        )}
                      </div>
                    </div>

                    {/* File Viewer */}
                    {fileError && (
                      <div className="flex items-center gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200">
                        <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>{fileError}</span>
                      </div>
                    )}

                    {fileLoading && (
                      <div className="flex items-center justify-center gap-2 rounded-lg border border-[#30363d] bg-[#161b22] py-8 text-xs text-[#8b949e]">
                        <Loader2 className="h-4 w-4 animate-spin text-[#58a6ff]" aria-hidden="true" />
                        Loading file contents…
                      </div>
                    )}

                    {activeFile && !fileLoading && (
                      <div className="overflow-hidden rounded-lg border border-[#30363d] bg-[#0d1117]">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#30363d] bg-[#161b22] px-3.5 py-2">
                          <div className="flex items-center gap-2 font-mono text-xs text-[#f0f6fc]">
                            <FileText className="h-3.5 w-3.5 text-[#8b949e]" aria-hidden="true" />
                            <span className="truncate">{activeFile.path}</span>
                            <span className="text-[10px] text-[#8b949e]">
                              ({formatFileSize(activeFile.size)}
                              {activeFile.truncated ? ', truncated' : ''})
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            {!activeFile.isBinary && (
                              <button
                                type="button"
                                onClick={() => void copyText(activeFile.content, 'file-content')}
                                className="inline-flex items-center gap-1 rounded border border-[#30363d] bg-[#21262d] px-2 py-1 text-[11px] text-[#c9d1d9] hover:text-white"
                              >
                                {copiedKey === 'file-content' ? (
                                  <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                                ) : (
                                  <Copy className="h-3 w-3" aria-hidden="true" />
                                )}
                                {copiedKey === 'file-content' ? 'Copied' : 'Copy'}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setActiveFile(null)}
                              aria-label="Close file viewer"
                              className="rounded border border-[#30363d] bg-[#21262d] p-1 text-[#8b949e] hover:text-white"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        {activeFile.isBinary ? (
                          <div className="p-6 text-center text-xs text-[#8b949e]">
                            Binary file preview is not supported in text view.
                          </div>
                        ) : (
                          <div className="max-h-[420px] overflow-auto p-3 font-mono text-[11px] leading-5">
                            <table className="w-full border-collapse">
                              <tbody>
                                {activeFile.content.replace(/\r\n/g, '\n').split('\n').map((line, i) => (
                                  <tr key={i} className="hover:bg-[#161b22]">
                                    <td className="w-10 pr-3 text-right align-top text-[#484f58] select-none">
                                      {i + 1}
                                    </td>
                                    <td className="whitespace-pre text-[#e6edf3]">{line || ' '}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Safe README.md Viewer */}
                    {repoDetail.readme && (
                      <div className="overflow-hidden rounded-lg border border-[#30363d] bg-[#161b22]">
                        <div className="flex items-center gap-2 border-b border-[#30363d] px-4 py-2.5 text-xs font-semibold text-[#f0f6fc]">
                          <BookOpen className="h-3.5 w-3.5 text-[#8b949e]" aria-hidden="true" />
                          README.md
                        </div>
                        <div className="bg-[#0d1117] p-4 sm:p-5">
                          <SafeMarkdownView
                            content={repoDetail.readme}
                            onOpenLink={handleOpenExternal}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {repoSubTab === 'forks' && (
                  <div>
                    {repoDetail.recentForks.length > 0 ? (
                      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                        {repoDetail.recentForks.map((fork) => (
                          <div
                            key={fork.fullName}
                            className="flex flex-col justify-between rounded-lg border border-[#30363d] bg-[#161b22] p-3.5"
                          >
                            <div>
                              <div className="flex items-center justify-between gap-2">
                                <button
                                  type="button"
                                  onClick={() => void openRepo(fork.owner, fork.name)}
                                  className="truncate text-sm font-semibold text-[#58a6ff] hover:underline"
                                >
                                  {fork.fullName}
                                </button>
                                <span className="inline-flex shrink-0 items-center gap-1 text-[11px] text-[#8b949e] tabular-nums">
                                  <Star className="h-3 w-3 text-amber-400" aria-hidden="true" />
                                  {formatCompactNumber(fork.stars)}
                                </span>
                              </div>
                              {fork.updatedAt && (
                                <p className="mt-1 text-[11px] text-[#8b949e]">
                                  Updated {formatRelativeDate(fork.updatedAt)}
                                </p>
                              )}
                            </div>

                            <div className="mt-3 flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => void openRepo(fork.owner, fork.name)}
                                className="inline-flex items-center gap-1 rounded border border-[#30363d] bg-[#21262d] px-2.5 py-1 text-[11px] font-medium text-[#e6edf3] hover:bg-[#30363d]"
                              >
                                <Code2 className="h-3 w-3" aria-hidden="true" />
                                Open Fork
                              </button>
                              {onBuildRepo && (
                                <button
                                  type="button"
                                  onClick={() => onBuildRepo(fork.htmlUrl)}
                                  className="inline-flex items-center gap-1 rounded border border-[#2ea043]/50 bg-[#238636] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#2ea043]"
                                >
                                  <Hammer className="h-3 w-3" aria-hidden="true" />
                                  Build Live
                                </button>
                              )}
                              {onOpenInProxyBrowser && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onOpenInProxyBrowser(
                                      fork.homepage && isSafeHttpUrl(fork.homepage)
                                        ? fork.homepage
                                        : fork.pagesUrl,
                                    )
                                  }
                                  className="inline-flex items-center gap-1 rounded border border-[#30363d] bg-[#0d1117] px-2 py-1 text-[11px] font-medium text-[#79c0ff] hover:border-[#58a6ff]/50"
                                >
                                  <Globe className="h-3 w-3" aria-hidden="true" />
                                  {fork.homepage ? 'Homepage' : 'Pages'} in Proxy
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="rounded-lg border border-[#30363d] bg-[#161b22] py-12 text-center text-xs text-[#8b949e]">
                        No recent public forks were returned for this repository.
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
