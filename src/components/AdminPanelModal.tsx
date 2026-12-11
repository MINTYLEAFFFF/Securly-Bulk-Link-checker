import { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  ExternalLink,
  Github,
  Layers,
  Loader2,
  LogIn,
  LogOut,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import type { SourceDefinition } from '../types';
import {
  DEFAULT_SITE_CONTENT,
  SITE_CONTENT_LIMITS,
  type SiteContentFields,
} from '../constants/siteContent';
import { parseGitHubRepoUrl } from '../utils/githubSource';

interface AdminPanelModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: User | null;
  authReady: boolean;
  isAdmin: boolean;
  onSignIn: () => Promise<void>;
  onSignOut: () => Promise<void>;
  liveSources: SourceDefinition[];
  allSources: SourceDefinition[];
  onCreateLiveSource: (input: {
    id: string;
    name: string;
    repoUrl: string;
    owner: string;
    repo: string;
    tagline: string;
    description: string;
    defaultBucket: 'proxy' | 'game';
  }) => Promise<void>;
  onToggleLiveSourcePublished: (sourceId: string, nextPublished: boolean) => Promise<void>;
  onDeleteLiveSource: (sourceId: string) => Promise<void>;
  siteContent: SiteContentFields;
  onSaveSiteContent: (next: SiteContentFields) => Promise<void>;
  inlineEditMode: boolean;
  onToggleInlineEditMode: () => void;
}

type AdminTab = 'sources' | 'siteEdit';

type SiteEditSectionId =
  | 'all'
  | 'header'
  | 'hero'
  | 'tabs'
  | 'bulk'
  | 'extractor'
  | 'liveSearch'
  | 'sources'
  | 'secret'
  | 'methodology';

const SITE_EDIT_SECTIONS: Array<{ id: SiteEditSectionId; label: string }> = [
  { id: 'all', label: 'All (38)' },
  { id: 'header', label: 'Header & Banner' },
  { id: 'hero', label: 'Main Hero' },
  { id: 'tabs', label: 'Tabs & Controls' },
  { id: 'bulk', label: 'Bulk Check' },
  { id: 'extractor', label: 'Doc Extractor' },
  { id: 'liveSearch', label: 'Live Search' },
  { id: 'sources', label: 'Sources' },
  { id: 'secret', label: 'Secret Tab' },
  { id: 'methodology', label: 'Footer & Info' },
];

const EDITABLE_FIELD_ROWS: Array<{
  key: keyof SiteContentFields;
  section: Exclude<SiteEditSectionId, 'all'>;
  label: string;
  multiline?: boolean;
  placeholder?: string;
}> = [
  // Header & Banner
  {
    key: 'announcementBanner',
    section: 'header',
    label: 'Announcement Banner (leave empty to hide)',
    placeholder: 'e.g. New DogeUB mirrors added today!',
  },
  { key: 'appTitle', section: 'header', label: 'Header Brand Title' },
  { key: 'linkChecksTabLabel', section: 'header', label: 'Primary Top Tab Label' },
  { key: 'secretTabLabel', section: 'header', label: 'Secondary Top Tab Label' },

  // Main Hero
  { key: 'heroTitle', section: 'hero', label: 'Main Page Heading' },
  { key: 'heroSubtitle', section: 'hero', label: 'Main Page Subtitle', multiline: true },

  // Tabs & Workspace Controls
  { key: 'bulkTabLabel', section: 'tabs', label: 'Bulk Mode Tab Label' },
  { key: 'extractorTabLabel', section: 'tabs', label: 'Extractor Mode Tab Label' },
  { key: 'liveSearchTabLabel', section: 'tabs', label: 'Live Search Mode Tab Label' },
  { key: 'sourcesTabLabel', section: 'tabs', label: 'Sources Mode Tab Label' },
  { key: 'schoolEmailLabel', section: 'tabs', label: 'School Email Field Label' },
  { key: 'extensionLabel', section: 'tabs', label: 'Extension Selector Label' },
  { key: 'findProxyButtonLabel', section: 'tabs', label: 'Find Proxy & Games Button Label' },

  // Bulk Check
  { key: 'bulkTitle', section: 'bulk', label: 'Bulk Check Heading' },
  { key: 'bulkSubtitle', section: 'bulk', label: 'Bulk Check Subtitle', multiline: true },
  { key: 'bulkButtonLabel', section: 'bulk', label: 'Bulk Check Submit Button' },

  // Doc & Website Extractor
  { key: 'extractorTitle', section: 'extractor', label: 'Extractor Heading' },
  { key: 'extractorSubtitle', section: 'extractor', label: 'Extractor Subtitle', multiline: true },
  { key: 'extractorButtonLabel', section: 'extractor', label: 'Extractor Submit Button' },

  // Live Web Search
  { key: 'liveSearchTitle', section: 'liveSearch', label: 'Live Web Search Heading' },
  {
    key: 'liveSearchSubtitle',
    section: 'liveSearch',
    label: 'Live Web Search Subtitle',
    multiline: true,
  },
  { key: 'liveSearchButtonLabel', section: 'liveSearch', label: 'Live Search Submit Button' },
  {
    key: 'liveSearchLoadMoreLabel',
    section: 'liveSearch',
    label: 'Live Search Load More Button',
  },

  // Sources
  { key: 'sourcesTitle', section: 'sources', label: 'Sources Tab Heading' },
  { key: 'sourcesSubtitle', section: 'sources', label: 'Sources Tab Subtitle', multiline: true },
  { key: 'addCustomSourceLabel', section: 'sources', label: 'Add Custom Source Button' },
  { key: 'sourcesLoadMoreLabel', section: 'sources', label: 'Sources Load More Button' },
  { key: 'sourcesNoticeTitle', section: 'sources', label: 'Sources Verification Notice Heading' },
  { key: 'hostProviderHeading', section: 'sources', label: 'Host Provider Filter Label' },

  // Secret Tab
  { key: 'secretTitle', section: 'secret', label: 'Secret Workspace Title' },
  {
    key: 'secretSubtitle',
    section: 'secret',
    label: 'Secret Workspace Subtitle',
    multiline: true,
  },

  // Methodology & Footer
  { key: 'method1Title', section: 'methodology', label: 'Info Card 1 Heading (empty hides)' },
  { key: 'method1Body', section: 'methodology', label: 'Info Card 1 Body', multiline: true },
  { key: 'method2Title', section: 'methodology', label: 'Info Card 2 Heading (empty hides)' },
  { key: 'method2Body', section: 'methodology', label: 'Info Card 2 Body', multiline: true },
  { key: 'method3Title', section: 'methodology', label: 'Info Card 3 Heading (empty hides)' },
  { key: 'method3Body', section: 'methodology', label: 'Info Card 3 Body', multiline: true },
  {
    key: 'footerNote',
    section: 'methodology',
    label: 'Custom Footer Note (leave empty to hide)',
    placeholder: 'e.g. Updated daily — bookmark this page.',
  },
];

export function AdminPanelModal({
  isOpen,
  onClose,
  user,
  authReady,
  isAdmin,
  onSignIn,
  onSignOut,
  liveSources,
  allSources,
  onCreateLiveSource,
  onToggleLiveSourcePublished,
  onDeleteLiveSource,
  siteContent,
  onSaveSiteContent,
  inlineEditMode,
  onToggleInlineEditMode,
}: AdminPanelModalProps) {
  const [activeTab, setActiveTab] = useState<AdminTab>('sources');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [copiedUid, setCopiedUid] = useState(false);

  // Live Add Source form state
  const [repoInput, setRepoInput] = useState('');
  const [sourceName, setSourceName] = useState('');
  const [sourceTagline, setSourceTagline] = useState('');
  const [sourceDescription, setSourceDescription] = useState('');
  const [sourceBucket, setSourceBucket] = useState<'proxy' | 'game' | 'auto'>('auto');
  const [sourceBusy, setSourceBusy] = useState(false);
  const [sourceActionId, setSourceActionId] = useState<string | null>(null);
  const [sourceError, setSourceError] = useState<string | null>(null);
  const [sourceSuccess, setSourceSuccess] = useState<string | null>(null);

  // Live Site Edit draft state
  const [draftContent, setDraftContent] = useState<SiteContentFields>(siteContent);
  const [editSection, setEditSection] = useState<SiteEditSectionId>('all');
  const [editSearch, setEditSearch] = useState('');
  const [savingContent, setSavingContent] = useState(false);
  const [contentError, setContentError] = useState<string | null>(null);
  const [contentSuccess, setContentSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setDraftContent(siteContent);
      setContentError(null);
      setContentSuccess(null);
      setSourceError(null);
      setSourceSuccess(null);
      setAuthError(null);
    }
  }, [isOpen, siteContent]);

  if (!isOpen) return null;

  const parsedPreview = parseGitHubRepoUrl(repoInput);

  async function handleGoogleSignIn() {
    setAuthError(null);
    setAuthBusy(true);
    try {
      await onSignIn();
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Unable to sign in with Google right now.',
      );
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleGoogleSignOut() {
    setAuthError(null);
    setAuthBusy(true);
    try {
      await onSignOut();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unable to sign out right now.');
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleAddLiveSource(e: React.FormEvent) {
    e.preventDefault();
    setSourceError(null);
    setSourceSuccess(null);

    const parsed = parseGitHubRepoUrl(repoInput);
    if (!parsed) {
      setSourceError('Enter a valid GitHub repository URL (e.g. https://github.com/owner/repo).');
      return;
    }

    const exists = allSources.find(
      (s) =>
        s.origin !== 'local' &&
        (s.repoUrl.toLowerCase() === parsed.repoUrl.toLowerCase() ||
          s.id.toLowerCase() === parsed.id.toLowerCase()),
    );
    if (exists) {
      setSourceError(`${exists.name} (${parsed.fullName}) is already a built-in or live source.`);
      return;
    }

    setSourceBusy(true);
    try {
      let name = sourceName.trim().slice(0, 80) || parsed.defaultName;
      let tagline =
        sourceTagline.trim().slice(0, 140) ||
        `${parsed.fullName} · Official Mirrors, Forks & Whole-Web Clones`.slice(0, 140);
      let description = sourceDescription.trim().slice(0, 400) || parsed.defaultDescription;
      let bucket: 'proxy' | 'game' = sourceBucket === 'game' ? 'game' : 'proxy';

      try {
        const res = await fetch('/api/sources/inspect-github', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ repoUrl: parsed.repoUrl }),
        });
        if (res.ok) {
          const meta = (await res.json()) as {
            name?: string;
            tagline?: string;
            description?: string;
            defaultBucket?: 'proxy' | 'game';
          };
          if (!sourceName.trim() && meta.name) name = meta.name.slice(0, 80);
          if (!sourceTagline.trim() && meta.tagline) tagline = meta.tagline.slice(0, 140);
          if (!sourceDescription.trim() && meta.description) {
            description = meta.description.slice(0, 400);
          }
          if (
            sourceBucket === 'auto' &&
            (meta.defaultBucket === 'game' || meta.defaultBucket === 'proxy')
          ) {
            bucket = meta.defaultBucket;
          }
        }
      } catch {
        // Fallback to parsed URL defaults
      }

      await onCreateLiveSource({
        id: parsed.id,
        name,
        repoUrl: parsed.repoUrl,
        owner: parsed.owner,
        repo: parsed.repo,
        tagline,
        description,
        defaultBucket: bucket,
      });

      setRepoInput('');
      setSourceName('');
      setSourceTagline('');
      setSourceDescription('');
      setSourceBucket('auto');
      setSourceSuccess(`Published "${name}" live to all users.`);
    } catch (err) {
      setSourceError(
        err instanceof Error ? err.message : 'Unable to publish live source.',
      );
    } finally {
      setSourceBusy(false);
    }
  }

  async function handleSaveContentSubmit(e: React.FormEvent) {
    e.preventDefault();
    setContentError(null);
    setContentSuccess(null);

    for (const row of EDITABLE_FIELD_ROWS) {
      const limit = SITE_CONTENT_LIMITS[row.key];
      const len = draftContent[row.key].trim().length;
      if (len < limit.min) {
        setContentError(`${row.label} cannot be empty.`);
        return;
      }
      if (len > limit.max) {
        setContentError(`${row.label} must be ${limit.max} characters or fewer.`);
        return;
      }
    }

    setSavingContent(true);
    try {
      await onSaveSiteContent(draftContent);
      setContentSuccess('Live site text updated for all visitors.');
    } catch (err) {
      setContentError(
        err instanceof Error ? err.message : 'Failed to save live site text.',
      );
    } finally {
      setSavingContent(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-panel-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !sourceBusy && !savingContent) onClose();
      }}
    >
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col rounded-xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 shrink-0">
          <div className="flex items-center gap-2.5">
            <ShieldCheck
              className={`h-4 w-4 ${isAdmin ? 'text-emerald-600' : 'text-blue-600'}`}
              aria-hidden="true"
            />
            <div>
              <h2
                id="admin-panel-title"
                className="font-display text-sm font-bold text-slate-900"
              >
                Admin Panel
              </h2>
              {user && (
                <p className="text-[11px] text-slate-500">
                  Signed in as <span className="font-medium text-slate-700">{user.email}</span>
                  {isAdmin ? ' · Verified Admin' : ' · Standard Account'}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {user && (
              <button
                type="button"
                onClick={() => void handleGoogleSignOut()}
                disabled={authBusy}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Sign Out</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Admin Panel"
              className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {!authReady ? (
            <div className="flex items-center justify-center gap-2 py-12 text-xs text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>Checking sign-in status...</span>
            </div>
          ) : !user ? (
            <div className="mx-auto max-w-sm py-8 text-center">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-900">
                <ShieldCheck className="h-5 w-5" aria-hidden="true" />
              </div>
              <h3 className="mt-3 font-display text-sm font-bold text-slate-900">
                Admin Login Required
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                Sign in with your verified Google admin account to live-add global GitHub sources
                and edit site text in real time for all visitors.
              </p>

              {authError && (
                <div
                  role="alert"
                  className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 text-left"
                >
                  {authError}
                </div>
              )}

              <button
                type="button"
                onClick={() => void handleGoogleSignIn()}
                disabled={authBusy}
                className="mt-5 inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-50"
              >
                {authBusy ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    <span>Signing in...</span>
                  </>
                ) : (
                  <>
                    <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Continue with Google</span>
                  </>
                )}
              </button>
            </div>
          ) : !isAdmin ? (
            <div className="mx-auto max-w-md py-8 text-center">
              <h3 className="font-display text-sm font-bold text-slate-900">
                Access Restricted
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                Your account (<span className="font-mono">{user.email}</span>) does not have admin
                privileges. Sign in with the project owner&apos;s Google account to publish live
                sources or edit site text. You can still add custom GitHub sources locally from
                the Sources tab.
              </p>
              <div className="mt-4 flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
                <span className="truncate font-mono">UID: {user.uid}</span>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(user.uid);
                    setCopiedUid(true);
                    setTimeout(() => setCopiedUid(false), 1800);
                  }}
                  className="inline-flex items-center gap-1 font-medium text-slate-800 hover:text-blue-700 shrink-0"
                >
                  {copiedUid ? (
                    <Check className="h-3 w-3 text-emerald-600" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3 w-3" aria-hidden="true" />
                  )}
                  <span>{copiedUid ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
            </div>
          ) : (
            <div>
              {/* Admin Sub-Tabs */}
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
                <div
                  role="tablist"
                  aria-label="Admin panel sections"
                  className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'sources'}
                    onClick={() => setActiveTab('sources')}
                    className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                      activeTab === 'sources'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Live Sources ({liveSources.length})</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'siteEdit'}
                    onClick={() => setActiveTab('siteEdit')}
                    className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                      activeTab === 'siteEdit'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Live Site Edit</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    onToggleInlineEditMode();
                    if (!inlineEditMode) onClose();
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    inlineEditMode
                      ? 'border-blue-600 bg-blue-50 text-blue-700'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <Pencil className="h-3 w-3" aria-hidden="true" />
                  <span>{inlineEditMode ? 'Exit On-Page Edit' : 'On-Page Live Edit'}</span>
                </button>
              </div>

              {activeTab === 'sources' ? (
                <div className="space-y-5">
                  {/* Live Add Source Form */}
                  <form
                    onSubmit={handleAddLiveSource}
                    className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4"
                  >
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                      <Github className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Live Add Global Source</span>
                    </div>

                    <div>
                      <label
                        htmlFor="admin-repo-url"
                        className="mb-1 block text-xs font-medium text-slate-700"
                      >
                        GitHub Repository Link
                      </label>
                      <input
                        id="admin-repo-url"
                        type="text"
                        required
                        value={repoInput}
                        onChange={(e) => {
                          setRepoInput(e.target.value);
                          setSourceError(null);
                          setSourceSuccess(null);
                        }}
                        placeholder="https://github.com/owner/repo"
                        className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
                      />
                      {parsedPreview && (
                        <p className="mt-1 text-[11px] text-emerald-700">
                          Will publish as{' '}
                          <span className="font-mono font-semibold">{parsedPreview.fullName}</span>
                        </p>
                      )}
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label
                          htmlFor="admin-source-name"
                          className="mb-1 block text-xs font-medium text-slate-700"
                        >
                          Display Name <span className="text-slate-400">(optional)</span>
                        </label>
                        <input
                          id="admin-source-name"
                          type="text"
                          maxLength={80}
                          value={sourceName}
                          onChange={(e) => setSourceName(e.target.value)}
                          placeholder={parsedPreview ? parsedPreview.defaultName : 'Auto from repo'}
                          className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="admin-source-bucket"
                          className="mb-1 block text-xs font-medium text-slate-700"
                        >
                          Category
                        </label>
                        <select
                          id="admin-source-bucket"
                          value={sourceBucket}
                          onChange={(e) =>
                            setSourceBucket(e.target.value as 'proxy' | 'game' | 'auto')
                          }
                          className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                        >
                          <option value="auto">Auto-detect from GitHub</option>
                          <option value="proxy">Proxy / Unblocker</option>
                          <option value="game">Unblocked Games</option>
                        </select>
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="admin-source-tagline"
                        className="mb-1 block text-xs font-medium text-slate-700"
                      >
                        Tagline <span className="text-slate-400">(optional)</span>
                      </label>
                      <input
                        id="admin-source-tagline"
                        type="text"
                        maxLength={140}
                        value={sourceTagline}
                        onChange={(e) => setSourceTagline(e.target.value)}
                        placeholder="Auto-generated if left blank"
                        className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="admin-source-desc"
                        className="mb-1 block text-xs font-medium text-slate-700"
                      >
                        Description <span className="text-slate-400">(optional)</span>
                      </label>
                      <textarea
                        id="admin-source-desc"
                        rows={2}
                        maxLength={400}
                        value={sourceDescription}
                        onChange={(e) => setSourceDescription(e.target.value)}
                        placeholder="Auto-fetched from GitHub repo description if left blank"
                        className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                      />
                    </div>

                    {sourceError && (
                      <div
                        role="alert"
                        className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
                      >
                        {sourceError}
                      </div>
                    )}
                    {sourceSuccess && (
                      <div
                        role="status"
                        className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800"
                      >
                        {sourceSuccess}
                      </div>
                    )}

                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={sourceBusy || !repoInput.trim()}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500"
                      >
                        {sourceBusy ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                            <span>Publishing...</span>
                          </>
                        ) : (
                          <>
                            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Publish Live Source</span>
                          </>
                        )}
                      </button>
                    </div>
                  </form>

                  {/* Existing Live Sources List */}
                  <div>
                    <h3 className="mb-2 text-xs font-semibold text-slate-800">
                      Published Live Sources ({liveSources.length})
                    </h3>
                    {liveSources.length === 0 ? (
                      <p className="rounded-lg border border-dashed border-slate-200 px-4 py-6 text-center text-xs text-slate-500">
                        No global live sources added yet. Paste a GitHub repo above to publish one
                        instantly to every visitor.
                      </p>
                    ) : (
                      <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
                        {liveSources.map((src) => {
                          const isPub = src.isPublished !== false;
                          const busy = sourceActionId === src.id;
                          return (
                            <div
                              key={src.id}
                              className="flex items-start justify-between gap-3 px-4 py-3 text-xs"
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-2">
                                  <span className="font-semibold text-slate-900 truncate">
                                    {src.name}
                                  </span>
                                  <span className="text-[11px] text-slate-400">·</span>
                                  <span
                                    className={`text-[11px] font-medium ${
                                      isPub ? 'text-emerald-700' : 'text-amber-700'
                                    }`}
                                  >
                                    {isPub ? 'Live' : 'Hidden'}
                                  </span>
                                </div>
                                <a
                                  href={src.repoUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="mt-0.5 inline-flex items-center gap-1 font-mono text-[11px] text-slate-500 hover:text-blue-700"
                                >
                                  <span className="truncate">{src.repoUrl}</span>
                                  <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                                </a>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={async () => {
                                    setSourceActionId(src.id);
                                    try {
                                      await onToggleLiveSourcePublished(src.id, !isPub);
                                    } finally {
                                      setSourceActionId(null);
                                    }
                                  }}
                                  title={isPub ? 'Hide from visitors' : 'Publish to visitors'}
                                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                                >
                                  {isPub ? (
                                    <EyeOff className="h-3 w-3" aria-hidden="true" />
                                  ) : (
                                    <Eye className="h-3 w-3" aria-hidden="true" />
                                  )}
                                  <span>{isPub ? 'Hide' : 'Show'}</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={async () => {
                                    setSourceActionId(src.id);
                                    try {
                                      await onDeleteLiveSource(src.id);
                                    } finally {
                                      setSourceActionId(null);
                                    }
                                  }}
                                  aria-label={`Delete ${src.name}`}
                                  className="inline-flex items-center gap-1 rounded-md border border-red-200 px-2.5 py-1.5 text-[11px] font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                                >
                                  <Trash2 className="h-3 w-3" aria-hidden="true" />
                                  <span>Delete</span>
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <form onSubmit={handleSaveContentSubmit} className="space-y-3.5">
                  <div className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/80 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs text-slate-600">
                        Edit any of the <span className="font-semibold">38 site text fields</span>{' '}
                        below and click <span className="font-semibold">Save Live Text</span>.
                      </p>
                      <div className="relative w-full sm:w-52">
                        <Search
                          className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                          aria-hidden="true"
                        />
                        <input
                          type="text"
                          value={editSearch}
                          onChange={(e) => setEditSearch(e.target.value)}
                          placeholder="Filter fields..."
                          aria-label="Filter editable site fields"
                          className="h-8 w-full rounded-md border border-slate-200 bg-white pl-8 pr-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1">
                      {SITE_EDIT_SECTIONS.map((sec) => (
                        <button
                          key={sec.id}
                          type="button"
                          onClick={() => setEditSection(sec.id)}
                          className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                            editSection === sec.id
                              ? 'border-blue-600 bg-blue-50 text-blue-700'
                              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          {sec.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {EDITABLE_FIELD_ROWS.filter((row) => {
                    if (editSection !== 'all' && row.section !== editSection) return false;
                    const q = editSearch.trim().toLowerCase();
                    if (!q) return true;
                    return (
                      row.label.toLowerCase().includes(q) ||
                      row.key.toLowerCase().includes(q) ||
                      draftContent[row.key].toLowerCase().includes(q)
                    );
                  }).map((row) => {
                    const limit = SITE_CONTENT_LIMITS[row.key];
                    const value = draftContent[row.key];
                    return (
                      <div key={row.key}>
                        <div className="mb-1 flex items-center justify-between text-xs">
                          <label
                            htmlFor={`site-edit-${row.key}`}
                            className="font-medium text-slate-800"
                          >
                            {row.label}
                          </label>
                          <div className="flex items-center gap-2">
                            {value !== DEFAULT_SITE_CONTENT[row.key] && (
                              <button
                                type="button"
                                onClick={() =>
                                  setDraftContent((prev) => ({
                                    ...prev,
                                    [row.key]: DEFAULT_SITE_CONTENT[row.key],
                                  }))
                                }
                                className="text-[10px] font-medium text-blue-600 hover:underline"
                              >
                                Reset
                              </button>
                            )}
                            <span className="text-[11px] text-slate-400 tabular-nums">
                              {value.length}/{limit.max}
                            </span>
                          </div>
                        </div>
                        {row.multiline ? (
                          <textarea
                            id={`site-edit-${row.key}`}
                            rows={2}
                            maxLength={limit.max}
                            value={value}
                            placeholder={row.placeholder}
                            onChange={(e) => {
                              setDraftContent((prev) => ({
                                ...prev,
                                [row.key]: e.target.value,
                              }));
                              setContentSuccess(null);
                              setContentError(null);
                            }}
                            className="w-full rounded-lg border border-slate-200 bg-slate-50/50 px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/15"
                          />
                        ) : (
                          <input
                            id={`site-edit-${row.key}`}
                            type="text"
                            maxLength={limit.max}
                            value={value}
                            placeholder={row.placeholder}
                            onChange={(e) => {
                              setDraftContent((prev) => ({
                                ...prev,
                                [row.key]: e.target.value,
                              }));
                              setContentSuccess(null);
                              setContentError(null);
                            }}
                            className="w-full rounded-lg border border-slate-200 bg-slate-50/50 px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/15"
                          />
                        )}
                      </div>
                    );
                  })}

                  {contentError && (
                    <div
                      role="alert"
                      className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
                    >
                      {contentError}
                    </div>
                  )}
                  {contentSuccess && (
                    <div
                      role="status"
                      className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800"
                    >
                      {contentSuccess}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                    <button
                      type="button"
                      disabled={savingContent}
                      onClick={() => {
                        setDraftContent({ ...DEFAULT_SITE_CONTENT });
                        setContentSuccess(null);
                        setContentError(null);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Reset Draft to Defaults</span>
                    </button>

                    <button
                      type="submit"
                      disabled={savingContent}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500"
                    >
                      {savingContent ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          <span>Saving...</span>
                        </>
                      ) : (
                        <>
                          <Save className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Save Live Text</span>
                        </>
                      )}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
