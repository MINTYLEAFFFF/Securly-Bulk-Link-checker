import { useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Lock,
  Mail,
  Settings,
  Shield,
  ShieldCheck,
} from 'lucide-react';
import type { WorkspaceMode } from '../types';

interface HeaderProps {
  activeMode: WorkspaceMode;
  onSelectMode: (mode: WorkspaceMode) => void;
  useremail: string;
  setUseremail: (email: string) => void;
  extensionId: string;
  setExtensionId: (extId: string) => void;
  showBlockedInLiveSearch: boolean;
  setShowBlockedInLiveSearch: (show: boolean) => void;
  keepSearchOpenTilFindLink: boolean;
  setKeepSearchOpenTilFindLink: (enabled: boolean) => void;
  appTitle?: string;
  linkChecksTabLabel?: string;
  secretTabLabel?: string;
  adminUnlocked?: boolean;
  isAdmin?: boolean;
  onOpenAdminPanel?: () => void;
}

const EXTENSION_OPTIONS = [
  { id: 'ckecmkbnoanpgplccmnoikfmpcdladkc', label: 'Securly Chrome Extension (Primary)' },
  { id: 'joflmkccibkooplaeoinecjbmdebglab', label: 'Securly Classroom / Legacy Extension' },
  { id: 'iheobagjkfklnlikgihanlhcddjoihkg', label: 'Securly Enterprise Extension' },
];

export function Header({
  activeMode,
  onSelectMode,
  useremail,
  setUseremail,
  extensionId,
  setExtensionId,
  showBlockedInLiveSearch,
  setShowBlockedInLiveSearch,
  keepSearchOpenTilFindLink,
  setKeepSearchOpenTilFindLink,
  appTitle = 'Securly Link Inspector',
  linkChecksTabLabel = 'Link Checks',
  secretTabLabel = 'super secret thing!',
  adminUnlocked = false,
  isAdmin = false,
  onOpenAdminPanel,
}: HeaderProps) {
  const isProxyActive = activeMode === 'proxy';
  const isLinkChecksActive = activeMode !== 'proxy';
  const [showSettingsDropdown, setShowSettingsDropdown] = useState(false);

  return (
    <header className="border-b border-slate-200 bg-white sticky top-0 z-30 shadow-xs">
      <div className="mx-auto flex max-w-[1360px] items-center justify-between gap-6 px-6 py-3.5">
        <div className="flex items-center gap-6">
          <a
            href="#top"
            onClick={(e) => {
              if (isProxyActive) {
                e.preventDefault();
                onSelectMode('bulk');
              }
            }}
            className="font-display text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            {appTitle}
          </a>

          {/* Top-Level Tab Group */}
          <div
            role="tablist"
            aria-label="Top-level navigation"
            className="flex items-center gap-1.5 rounded-lg bg-slate-100 p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={isLinkChecksActive}
              onClick={() => {
                if (isProxyActive) onSelectMode('bulk');
              }}
              className={`rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                isLinkChecksActive
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {linkChecksTabLabel}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={isProxyActive}
              onClick={() => onSelectMode('proxy')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                isProxyActive
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Lock className="h-3 w-3" aria-hidden="true" />
              <span>{secretTabLabel}</span>
            </button>
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {/* Secret Admin Panel Button (visible once unlocked via Monochrome pin4009) */}
          {adminUnlocked && onOpenAdminPanel && (
            <button
              type="button"
              onClick={onOpenAdminPanel}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                isAdmin
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <ShieldCheck
                className={`h-3.5 w-3.5 ${isAdmin ? 'text-emerald-600' : 'text-blue-600'}`}
                aria-hidden="true"
              />
              <span>Admin Panel</span>
            </button>
          )}

          {/* Settings Dropdown Button */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowSettingsDropdown((prev) => !prev)}
              aria-expanded={showSettingsDropdown}
              aria-label="Link Checks Settings"
              className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                showSettingsDropdown
                  ? 'border-blue-600 bg-blue-50 text-blue-700'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Settings className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
              <span>Settings</span>
              {showSettingsDropdown ? (
                <ChevronUp className="h-3 w-3 text-slate-400" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3 w-3 text-slate-400" aria-hidden="true" />
              )}
            </button>

            {showSettingsDropdown && (
              <div
                role="region"
                aria-label="Link Checks Settings Panel"
                className="absolute right-0 mt-2 w-80 rounded-xl border border-slate-200 bg-white p-4 shadow-xl z-50 text-xs text-slate-700"
              >
                <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
                  <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                    <Settings className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
                    <span>Link Checks Settings</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowSettingsDropdown(false)}
                    className="text-slate-400 hover:text-slate-700 font-medium"
                  >
                    Close
                  </button>
                </div>

                <div className="mt-3 space-y-3.5">
                  {/* Setting 1: Show Blocked Links in Live Search */}
                  <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-2.5">
                    <label className="flex items-start gap-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={showBlockedInLiveSearch}
                        onChange={(e) => setShowBlockedInLiveSearch(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                      />
                      <div>
                        <span className="font-semibold text-slate-900 block">
                          Show Blocked Links in Live Search
                        </span>
                        <span className="text-[11px] text-slate-500 leading-snug block mt-0.5">
                          Off by default so Live Search hides blocked sites. Enable to include Securly-blocked links in Live Search results.
                        </span>
                      </div>
                    </label>
                  </div>

                  {/* Setting 2: Keep search open til find link */}
                  <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-2.5">
                    <label className="flex items-start gap-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={keepSearchOpenTilFindLink}
                        onChange={(e) => setKeepSearchOpenTilFindLink(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                      />
                      <div>
                        <span className="font-semibold text-slate-900 block">
                          Keep search open til find link
                        </span>
                        <span className="text-[11px] text-slate-500 leading-snug block mt-0.5">
                          Off by default. When enabled, Live Search and Sources automatically keep searching across pages until at least one link is found or you click Stop.
                        </span>
                      </div>
                    </label>
                  </div>

                  {/* Setting 2: School Email / Cluster */}
                  <div>
                    <label
                      htmlFor="settings-useremail"
                      className="block font-semibold text-slate-900 mb-1"
                    >
                      School Account / Email
                    </label>
                    <div className="relative">
                      <Mail
                        className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                        aria-hidden="true"
                      />
                      <input
                        id="settings-useremail"
                        type="email"
                        value={useremail}
                        onChange={(e) => setUseremail(e.target.value)}
                        placeholder="e.g. student@eusd.org"
                        className="w-full rounded-md border border-slate-200 bg-white py-2 pl-9 pr-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
                      />
                    </div>
                  </div>

                  {/* Setting 3: Securly Extension Profile */}
                  <div>
                    <label
                      htmlFor="settings-extension-select"
                      className="block font-semibold text-slate-900 mb-1"
                    >
                      Securly Extension Profile
                    </label>
                    <div className="relative">
                      <Shield
                        className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                        aria-hidden="true"
                      />
                      <select
                        id="settings-extension-select"
                        value={extensionId}
                        onChange={(e) => setExtensionId(e.target.value)}
                        className="w-full rounded-md border border-slate-200 bg-white py-2 pl-9 pr-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                      >
                        {EXTENSION_OPTIONS.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
