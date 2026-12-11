import { useState } from 'react';
import {
  Disc3,
  ExternalLink,
  FileCode2,
  Gamepad2,
  GitBranch,
  Globe,
  Hammer,
  Rocket,
} from 'lucide-react';
import type { SecretSubTab } from '../types';
import { DeployTab } from './DeployTab';
import { GitHubExplorer } from './GitHubExplorer';
import { GitHubLinkBuilder } from './GitHubLinkBuilder';
import { MonochromePlayer } from './MonochromePlayer';
import { ObsidianPortal } from './ObsidianPortal';
import { OpenHtmlTab } from './OpenHtmlTab';
import { SecretProxyWorkspace } from './SecretProxyWorkspace';

interface SecretThingShellProps {
  initialUrl?: string | null;
  onConsumeInitialUrl?: () => void;
  onUnlockAdminPanel?: () => void;
  secretTitle?: string;
  secretSubtitle?: string;
}

const POPOUT_BY_TAB: Partial<Record<SecretSubTab, { href: string; label: string }>> = {
  browser: { href: '/?popout=browser', label: 'Pop Out Proxy Browser' },
  obsidian: { href: '/?popout=obsidian', label: 'Pop Out Obsidian' },
  monochrome: { href: '/?popout=monochrome', label: 'Pop Out monochrome' },
  deploy: { href: '/?popout=deploy', label: 'Pop Out Deploy' },
  html: { href: '/?popout=html', label: 'Pop Out Open HTML' },
};

export function SecretThingShell({
  initialUrl,
  onConsumeInitialUrl,
  onUnlockAdminPanel,
  secretTitle = 'super secret thing!',
  secretSubtitle = 'Proxy Browser · Obsidian · monochrome · GitHub · Code Runner · Full-Site Deploy · Open HTML',
}: SecretThingShellProps) {
  const [activeSubTab, setActiveSubTab] = useState<SecretSubTab>('browser');
  const [queuedProxyUrl, setQueuedProxyUrl] = useState<string | null>(initialUrl ?? null);
  const [queuedBuilderRepoUrl, setQueuedBuilderRepoUrl] = useState<string | null>(null);
  const [queuedDeployRepoUrl, setQueuedDeployRepoUrl] = useState<string | null>(null);

  function handleOpenInProxyBrowser(url: string) {
    setQueuedProxyUrl(url);
    setActiveSubTab('browser');
  }

  function handleBuildRepoInBuilder(repoUrl: string) {
    setQueuedBuilderRepoUrl(repoUrl);
    setActiveSubTab('builder');
  }

  function handleDeployRepoInDeployTab(repoUrl: string) {
    setQueuedDeployRepoUrl(repoUrl);
    setActiveSubTab('deploy');
  }

  const activePopout = POPOUT_BY_TAB[activeSubTab];

  return (
    <section
      aria-label="super secret thing workspace"
      className="mx-auto max-w-[1360px] px-6 py-6"
    >
      {/* Shell Title + Sub-tab Navigation */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
              {secretTitle}
            </h1>
            {activePopout && (
              <a
                href={activePopout.href}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 transition-colors hover:bg-slate-100"
              >
                <ExternalLink className="h-3 w-3" aria-hidden="true" />
                <span>{activePopout.label}</span>
              </a>
            )}
          </div>
          {secretSubtitle && (
            <p className="mt-0.5 text-xs text-slate-500">{secretSubtitle}</p>
          )}
        </div>

        <div
          role="tablist"
          aria-label="Secret workspace modules"
          className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-slate-100 p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeSubTab === 'browser'}
            onClick={() => setActiveSubTab('browser')}
            className={`inline-flex items-center gap-2 rounded-md px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              activeSubTab === 'browser'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Globe className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Proxy Browser</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeSubTab === 'obsidian'}
            onClick={() => setActiveSubTab('obsidian')}
            className={`inline-flex items-center gap-2 rounded-md px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              activeSubTab === 'obsidian'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Gamepad2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Obsidian</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeSubTab === 'monochrome'}
            onClick={() => setActiveSubTab('monochrome')}
            className={`inline-flex items-center gap-2 rounded-md px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              activeSubTab === 'monochrome'
                ? 'bg-black text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Disc3 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>monochrome</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeSubTab === 'github'}
            onClick={() => setActiveSubTab('github')}
            className={`inline-flex items-center gap-2 rounded-md px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              activeSubTab === 'github'
                ? 'bg-[#0d1117] text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <GitBranch className="h-3.5 w-3.5" aria-hidden="true" />
            <span>GitHub</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeSubTab === 'builder'}
            onClick={() => setActiveSubTab('builder')}
            className={`inline-flex items-center gap-2 rounded-md px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              activeSubTab === 'builder'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Hammer className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Builder &amp; Run</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeSubTab === 'deploy'}
            onClick={() => setActiveSubTab('deploy')}
            className={`inline-flex items-center gap-2 rounded-md px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              activeSubTab === 'deploy'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Rocket className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Deploy</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeSubTab === 'html'}
            onClick={() => setActiveSubTab('html')}
            className={`inline-flex items-center gap-2 rounded-md px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              activeSubTab === 'html'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Open HTML</span>
          </button>
        </div>
      </div>

      {/* Keep Proxy Browser mounted when switching sub-tabs so open proxied tabs & Wisp session persist */}
      <div className={activeSubTab === 'browser' ? 'block' : 'hidden'}>
        <SecretProxyWorkspace
          embeddedInShell
          initialUrl={queuedProxyUrl ?? initialUrl}
          onConsumeInitialUrl={() => {
            setQueuedProxyUrl(null);
            onConsumeInitialUrl?.();
          }}
        />
      </div>

      {activeSubTab === 'obsidian' && (
        <ObsidianPortal onOpenInProxyBrowser={handleOpenInProxyBrowser} />
      )}

      {activeSubTab === 'monochrome' && (
        <MonochromePlayer onUnlockAdminPanel={onUnlockAdminPanel} />
      )}

      {activeSubTab === 'github' && (
        <GitHubExplorer
          onOpenInProxyBrowser={handleOpenInProxyBrowser}
          onBuildRepo={handleBuildRepoInBuilder}
        />
      )}

      {activeSubTab === 'builder' && (
        <GitHubLinkBuilder
          onOpenInProxyBrowser={handleOpenInProxyBrowser}
          onDeployRepo={handleDeployRepoInDeployTab}
          initialRepoUrl={queuedBuilderRepoUrl}
          onConsumeInitialRepoUrl={() => setQueuedBuilderRepoUrl(null)}
        />
      )}

      {activeSubTab === 'deploy' && (
        <DeployTab
          onOpenInProxyBrowser={handleOpenInProxyBrowser}
          initialRepoUrl={queuedDeployRepoUrl}
          onConsumeInitialRepoUrl={() => setQueuedDeployRepoUrl(null)}
        />
      )}

      {activeSubTab === 'html' && <OpenHtmlTab />}
    </section>
  );
}
