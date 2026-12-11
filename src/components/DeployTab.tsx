import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  FileCode2,
  GitBranch,
  Globe,
  Loader2,
  Maximize2,
  Minimize2,
  RefreshCw,
  Rocket,
  RotateCw,
  Trash2,
} from 'lucide-react';
import type { DeployedSiteMeta } from '../../server/siteDeployer';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

interface DeployTabProps {
  onOpenInProxyBrowser?: (url: string) => void;
  initialRepoUrl?: string | null;
  onConsumeInitialRepoUrl?: () => void;
  isPopout?: boolean;
}

export function DeployTab({
  onOpenInProxyBrowser,
  initialRepoUrl,
  onConsumeInitialRepoUrl,
  isPopout = false,
}: DeployTabProps) {
  const [repoUrlInput, setRepoUrlInput] = useState(initialRepoUrl ?? '');
  const [customNameInput, setCustomNameInput] = useState('');
  const [deploying, setDeploying] = useState(false);
  const [deployError, setDeployError] = useState<string | null>(null);
  const [sites, setSites] = useState<DeployedSiteMeta[]>([]);
  const [loadingSites, setLoadingSites] = useState(true);
  const [activeSiteId, setActiveSiteId] = useState<string | null>(null);
  const [selectedPage, setSelectedPage] = useState<string>('index.html');
  const [frameKey, setFrameKey] = useState(0);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const stageRef = useRef<HTMLDivElement | null>(null);

  const loadDeployedSites = useCallback(async () => {
    setLoadingSites(true);
    try {
      const res = await fetch('/api/deploy/list');
      const data = (await res.json()) as { sites?: DeployedSiteMeta[] };
      const list = Array.isArray(data.sites) ? data.sites : [];
      setSites(list);
      setActiveSiteId((prev) =>
        prev && list.some((s) => s.id === prev) ? prev : (list[0]?.id ?? null),
      );
    } catch {
      // ignore list errors
    } finally {
      setLoadingSites(false);
    }
  }, []);

  useEffect(() => {
    void loadDeployedSites();
  }, [loadDeployedSites]);

  useEffect(() => {
    if (!initialRepoUrl) return;
    setRepoUrlInput(initialRepoUrl);
    onConsumeInitialRepoUrl?.();
  }, [initialRepoUrl, onConsumeInitialRepoUrl]);

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const activeSite = useMemo(
    () => sites.find((s) => s.id === activeSiteId) ?? sites[0] ?? null,
    [sites, activeSiteId],
  );

  useEffect(() => {
    if (!activeSite) return;
    setSelectedPage(activeSite.entryPath || activeSite.htmlPages[0] || 'index.html');
  }, [activeSite?.id]);

  async function runDeploy(targetUrl: string, customName?: string) {
    const trimmed = targetUrl.trim();
    if (!trimmed) return;
    setDeploying(true);
    setDeployError(null);
    try {
      const res = await fetch('/api/deploy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          repoUrl: trimmed,
          customName: customName?.trim() || undefined,
        }),
      });
      const data = (await res.json()) as { site?: DeployedSiteMeta; error?: string };
      if (!res.ok || !data.site) {
        throw new Error(data.error || 'Deployment failed.');
      }
      setSites((prev) => [data.site!, ...prev.filter((s) => s.id !== data.site!.id)]);
      setActiveSiteId(data.site.id);
      setSelectedPage(data.site.entryPath || 'index.html');
      setFrameKey((k) => k + 1);
      setRepoUrlInput('');
      setCustomNameInput('');
    } catch (err) {
      setDeployError(err instanceof Error ? err.message : 'Unable to deploy website.');
    } finally {
      setDeploying(false);
    }
  }

  async function handleDeleteSite(deployId: string) {
    try {
      const res = await fetch(`/api/deploy/${encodeURIComponent(deployId)}`, {
        method: 'DELETE',
      });
      if (!res.ok) return;
      setSites((prev) => {
        const next = prev.filter((s) => s.id !== deployId);
        if (activeSiteId === deployId) {
          setActiveSiteId(next[0]?.id ?? null);
        }
        return next;
      });
    } catch {
      // ignore
    }
  }

  async function copyLiveUrl(urlPath: string) {
    const full = urlPath.startsWith('/') ? `${window.location.origin}${urlPath}` : urlPath;
    try {
      await navigator.clipboard.writeText(full);
      setCopiedId(activeSite?.id ?? 'url');
      window.setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // ignore clipboard errors
    }
  }

  async function toggleFullscreen() {
    const el = stageRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await el.requestFullscreen();
    } catch {
      // ignore
    }
  }

  const activePageUrl = useMemo(() => {
    if (!activeSite) return '';
    const rel = selectedPage.replace(/^\/+/, '');
    if (!rel || rel.toLowerCase() === 'index.html') {
      return activeSite.siteUrl;
    }
    return `${activeSite.siteUrl}${rel
      .split('/')
      .map(encodeURIComponent)
      .join('/')}`;
  }, [activeSite, selectedPage]);

  const fullDisplayUrl = activePageUrl ? `${window.location.origin}${activePageUrl}` : '';

  return (
    <div
      className={`flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs ${
        isPopout ? 'min-h-[calc(100vh-2rem)]' : 'min-h-[680px]'
      }`}
    >
      {/* Top Deploy Form Header */}
      <div className="border-b border-slate-200 bg-slate-50 px-5 py-4">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-sm font-bold text-slate-900">
              Full-Site GitHub &amp; GitLab Deployer
            </h2>
            <p className="text-[11px] text-slate-500">
              Clones the entire repository tree, assets, multi-page HTML routes &amp; bundles TypeScript/JSX
              into a live hosted site inside this server.
            </p>
          </div>
          {!isPopout && (
            <a
              href="/?popout=deploy"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap"
            >
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Pop Out</span>
            </a>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runDeploy(repoUrlInput, customNameInput);
          }}
          className="flex flex-wrap items-center gap-2.5"
        >
          <div className="relative min-w-[260px] flex-1">
            <Rocket
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="text"
              value={repoUrlInput}
              onChange={(e) => setRepoUrlInput(e.target.value)}
              placeholder="Paste GitHub or GitLab repo URL to deploy (e.g. https://github.com/owner/site or https://gitlab.com/group/site)..."
              aria-label="GitHub or GitLab repository URL to deploy"
              className="h-10 w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
            />
          </div>
          <input
            type="text"
            value={customNameInput}
            onChange={(e) => setCustomNameInput(e.target.value)}
            placeholder="Custom site name (optional)"
            aria-label="Optional site name"
            className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none sm:w-48"
          />
          <button
            type="submit"
            disabled={deploying || !repoUrlInput.trim()}
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white transition-colors hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {deploying ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                <span>Deploying Full Site...</span>
              </>
            ) : (
              <>
                <Rocket className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Deploy Website</span>
              </>
            )}
          </button>
        </form>

        {deployError && (
          <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-xs text-red-700">
            {deployError}
          </div>
        )}
      </div>

      {/* Main Split: Deployed Sites Sidebar + Live Hosted Preview */}
      <div className="grid min-h-0 flex-1 lg:grid-cols-[270px_1fr]">
        <aside className="flex flex-col border-b border-slate-200 bg-slate-50/60 lg:border-b-0 lg:border-r">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-2.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Deployed Sites
            </span>
            <span className="font-mono text-[11px] text-slate-400 tabular-nums">
              {sites.length}
            </span>
          </div>

          <div className="max-h-60 flex-1 divide-y divide-slate-200/70 overflow-y-auto lg:max-h-[780px]">
            {loadingSites ? (
              <div className="flex items-center justify-center gap-2 py-10 text-xs text-slate-400">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Loading sites...</span>
              </div>
            ) : sites.length === 0 ? (
              <div className="px-4 py-10 text-center text-xs text-slate-400">
                No deployed websites yet. Paste any GitHub or GitLab repo above to deploy it live.
              </div>
            ) : (
              sites.map((site) => {
                const selected = activeSite?.id === site.id;
                return (
                  <div
                    key={site.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      setActiveSiteId(site.id);
                      setFrameKey((k) => k + 1);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setActiveSiteId(site.id);
                        setFrameKey((k) => k + 1);
                      }
                    }}
                    className={`group flex cursor-pointer items-start justify-between gap-2 px-3.5 py-3 transition-colors ${
                      selected ? 'bg-white shadow-2xs' : 'hover:bg-white/70'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`font-mono text-[10px] font-semibold uppercase ${
                            site.provider === 'gitlab' ? 'text-orange-600' : 'text-slate-500'
                          }`}
                        >
                          {site.provider === 'gitlab' ? 'GL' : 'GH'}
                        </span>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span
                          className={`truncate text-xs font-semibold ${
                            selected ? 'text-slate-900' : 'text-slate-700'
                          }`}
                        >
                          {site.name}
                        </span>
                      </div>
                      <div className="mt-0.5 truncate font-mono text-[10px] text-slate-500">
                        {site.projectPath}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-slate-400">
                        <span className="inline-flex items-center gap-0.5 font-mono">
                          <GitBranch className="h-2.5 w-2.5" aria-hidden="true" />
                          {site.branch}
                        </span>
                        <span>·</span>
                        <span>{site.fileCount} files</span>
                        <span>·</span>
                        <span>{formatBytes(site.totalBytes)}</span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDeleteSite(site.id);
                      }}
                      aria-label={`Delete ${site.name}`}
                      title="Delete deployed site"
                      className="rounded p-1 text-slate-400 opacity-70 transition-colors hover:bg-red-50 hover:text-red-600 group-hover:opacity-100"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </aside>

        {/* Live Deployed Site Stage */}
        <div className="flex min-w-0 flex-col bg-white">
          {!activeSite ? (
            <div className="flex flex-1 flex-col items-center justify-center px-6 py-20 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-emerald-600">
                <Rocket className="h-5 w-5" aria-hidden="true" />
              </div>
              <h3 className="mt-4 font-display text-base font-bold text-slate-900">
                Deploy Full Multi-Page Websites
              </h3>
              <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-500">
                Paste any GitHub or GitLab repository URL above. All HTML pages, stylesheets,
                scripts, TypeScript/JSX modules, images, and static assets will be deployed live
                and served right from your site.
              </p>
            </div>
          ) : (
            <div className="flex flex-1 flex-col gap-3.5 p-5">
              {/* Site Info + Action Bar */}
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-3.5">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[11px] font-bold uppercase text-emerald-700">
                      Live
                    </span>
                    <span aria-hidden="true" className="text-slate-300">·</span>
                    <h3 className="font-display text-lg font-bold text-slate-900">
                      {activeSite.name}
                    </h3>
                    <span className="font-mono text-xs text-slate-500">
                      {activeSite.projectPath}
                    </span>
                    <span className="font-mono text-[11px] text-slate-400">
                      · {activeSite.fileCount} files ({formatBytes(activeSite.totalBytes)})
                    </span>
                    {activeSite.bundledScripts > 0 && (
                      <span className="font-mono text-[11px] text-sky-700">
                        · {activeSite.bundledScripts} TS/JS bundled
                      </span>
                    )}
                  </div>

                  <div className="mt-1.5 flex flex-wrap items-center gap-2">
                    <span className="truncate font-mono text-[11px] text-slate-600">
                      {fullDisplayUrl}
                    </span>
                    <button
                      type="button"
                      onClick={() => void copyLiveUrl(activePageUrl)}
                      className="inline-flex h-7 items-center gap-1 rounded border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                    >
                      {copiedId === activeSite.id ? (
                        <>
                          <Check className="h-3 w-3 text-emerald-600" aria-hidden="true" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" aria-hidden="true" />
                          <span>Copy URL</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {activeSite.htmlPages.length > 1 && (
                    <select
                      aria-label="Select deployed HTML page"
                      value={selectedPage}
                      onChange={(e) => {
                        setSelectedPage(e.target.value);
                        setFrameKey((k) => k + 1);
                      }}
                      className="h-8 max-w-[200px] rounded-md border border-slate-200 bg-white px-2 font-mono text-[11px] text-slate-700 focus:border-slate-500 focus:outline-none"
                    >
                      {activeSite.htmlPages.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  )}

                  {onOpenInProxyBrowser && (
                    <button
                      type="button"
                      onClick={() => onOpenInProxyBrowser(fullDisplayUrl)}
                      className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                    >
                      <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Proxy Browser</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void runDeploy(activeSite.repoUrl, activeSite.name)}
                    disabled={deploying}
                    className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${deploying ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    <span>Redeploy</span>
                  </button>

                  <a
                    href={activePageUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-8 items-center gap-1.5 rounded-md bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
                  >
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Pop Out Site</span>
                  </a>
                </div>
              </div>

              {/* Deployed Site Live Preview Frame */}
              <div
                ref={stageRef}
                className="flex flex-1 flex-col overflow-hidden rounded-xl border border-slate-200 bg-slate-950"
              >
                <div className="flex items-center justify-between border-b border-slate-800 bg-slate-900 px-3.5 py-2 text-[11px] text-slate-300">
                  <div className="flex items-center gap-2 min-w-0">
                    <FileCode2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                    <span className="truncate font-mono text-white">{activePageUrl}</span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setFrameKey((k) => k + 1)}
                      className="inline-flex items-center gap-1 rounded px-2 py-1 text-slate-300 hover:bg-slate-800 hover:text-white"
                      title="Reload deployed preview"
                    >
                      <RotateCw className="h-3 w-3" aria-hidden="true" />
                      <span>Reload</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void toggleFullscreen()}
                      className="inline-flex items-center gap-1 rounded px-2 py-1 text-slate-300 hover:bg-slate-800 hover:text-white"
                    >
                      {isFullscreen ? (
                        <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>{isFullscreen ? 'Exit' : 'Fullscreen'}</span>
                    </button>
                  </div>
                </div>

                <iframe
                  key={`${activeSite.id}-${activePageUrl}-${frameKey}`}
                  src={activePageUrl}
                  title={`Deployed site ${activeSite.name}`}
                  sandbox="allow-scripts allow-forms allow-pointer-lock allow-modals allow-popups allow-downloads"
                  className={isFullscreen ? 'h-full w-full flex-1 bg-white' : 'h-[520px] w-full flex-1 bg-white'}
                />
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
