import { Fragment, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  HelpCircle,
  Search,
  ShieldBan,
  Trash2,
  X,
} from 'lucide-react';
import type {
  BrokerDecision,
  CheckedLinkResult,
  FilterStatus,
  LinkBucket,
  ResultsSortOption,
} from '../types';
import {
  CORE_QUICK_BUCKETS,
  LINK_CATEGORIES,
  LINK_CATEGORY_LABELS,
} from '../constants/categories';

export const RESULTS_SORT_OPTIONS: ReadonlyArray<{ id: ResultsSortOption; label: string }> = [
  { id: 'default', label: 'Default Order' },
  { id: 'status_allowed_first', label: 'Securly Status (Unblocked First)' },
  { id: 'status_blocked_first', label: 'Securly Status (Blocked First)' },
  { id: 'securly_category_asc', label: 'Securly Category (A–Z)' },
  { id: 'securly_category_desc', label: 'Securly Category (Z–A)' },
  { id: 'securly_decision_asc', label: 'Securly Decision (ALLOW → DENY)' },
  { id: 'securly_decision_desc', label: 'Securly Decision (DENY → ALLOW)' },
  { id: 'categorized_first', label: 'Categorized by Securly First' },
  { id: 'uncategorized_first', label: 'Uncategorized First' },
  { id: 'policy_asc', label: 'Securly Policy ID' },
  { id: 'bucket_asc', label: 'Link Category (A–Z)' },
  { id: 'host_asc', label: 'Domain (A–Z)' },
  { id: 'host_desc', label: 'Domain (Z–A)' },
];

const STATUS_RANK_ALLOWED_FIRST: Record<FilterStatus, number> = {
  allowed: 0,
  warned: 1,
  unknown: 2,
  blocked: 3,
};

const STATUS_RANK_BLOCKED_FIRST: Record<FilterStatus, number> = {
  blocked: 0,
  warned: 1,
  unknown: 2,
  allowed: 3,
};

const DECISION_RANK: Record<BrokerDecision, number> = {
  ALLOW: 0,
  FAILED_OPEN: 1,
  SS: 2,
  YT: 3,
  GM: 4,
  PAUSE: 5,
  UNKNOWN: 6,
  ERROR: 7,
  DENY: 8,
};

function getPrimarySecurlyCategory(item: CheckedLinkResult): string {
  if (item.securlyCategories.length === 0) return '';
  return [...item.securlyCategories].sort((a, b) => a.localeCompare(b))[0] ?? '';
}

export function sortCheckedResults(
  items: CheckedLinkResult[],
  sortBy: ResultsSortOption,
): CheckedLinkResult[] {
  if (sortBy === 'default' || items.length <= 1) return items;

  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      const ra = a.item;
      const rb = b.item;
      let cmp = 0;

      switch (sortBy) {
        case 'status_allowed_first':
          cmp =
            STATUS_RANK_ALLOWED_FIRST[ra.status] - STATUS_RANK_ALLOWED_FIRST[rb.status] ||
            getPrimarySecurlyCategory(ra).localeCompare(getPrimarySecurlyCategory(rb));
          break;
        case 'status_blocked_first':
          cmp =
            STATUS_RANK_BLOCKED_FIRST[ra.status] - STATUS_RANK_BLOCKED_FIRST[rb.status] ||
            getPrimarySecurlyCategory(ra).localeCompare(getPrimarySecurlyCategory(rb));
          break;
        case 'securly_category_asc': {
          const ca = getPrimarySecurlyCategory(ra);
          const cb = getPrimarySecurlyCategory(rb);
          if (!ca && cb) cmp = 1;
          else if (ca && !cb) cmp = -1;
          else cmp = ca.localeCompare(cb) || ra.host.localeCompare(rb.host);
          break;
        }
        case 'securly_category_desc': {
          const ca = getPrimarySecurlyCategory(ra);
          const cb = getPrimarySecurlyCategory(rb);
          if (!ca && cb) cmp = 1;
          else if (ca && !cb) cmp = -1;
          else cmp = cb.localeCompare(ca) || ra.host.localeCompare(rb.host);
          break;
        }
        case 'securly_decision_asc':
          cmp =
            (DECISION_RANK[ra.raw.decision] ?? 99) - (DECISION_RANK[rb.raw.decision] ?? 99) ||
            ra.raw.decision.localeCompare(rb.raw.decision) ||
            getPrimarySecurlyCategory(ra).localeCompare(getPrimarySecurlyCategory(rb));
          break;
        case 'securly_decision_desc':
          cmp =
            (DECISION_RANK[rb.raw.decision] ?? 99) - (DECISION_RANK[ra.raw.decision] ?? 99) ||
            rb.raw.decision.localeCompare(ra.raw.decision) ||
            getPrimarySecurlyCategory(ra).localeCompare(getPrimarySecurlyCategory(rb));
          break;
        case 'categorized_first': {
          const hasA = ra.securlyCategories.length > 0 ? 0 : 1;
          const hasB = rb.securlyCategories.length > 0 ? 0 : 1;
          cmp =
            hasA - hasB ||
            rb.securlyCategories.length - ra.securlyCategories.length ||
            getPrimarySecurlyCategory(ra).localeCompare(getPrimarySecurlyCategory(rb));
          break;
        }
        case 'uncategorized_first': {
          const hasA = ra.securlyCategories.length === 0 ? 0 : 1;
          const hasB = rb.securlyCategories.length === 0 ? 0 : 1;
          cmp =
            hasA - hasB ||
            getPrimarySecurlyCategory(ra).localeCompare(getPrimarySecurlyCategory(rb));
          break;
        }
        case 'policy_asc': {
          const pa = Number(ra.raw.policyId);
          const pb = Number(rb.raw.policyId);
          if (Number.isFinite(pa) && Number.isFinite(pb)) {
            cmp = pa - pb;
          } else {
            cmp = ra.raw.policyId.localeCompare(rb.raw.policyId);
          }
          break;
        }
        case 'bucket_asc':
          cmp = (LINK_CATEGORY_LABELS[ra.bucket] ?? ra.bucket).localeCompare(
            LINK_CATEGORY_LABELS[rb.bucket] ?? rb.bucket,
          );
          break;
        case 'host_asc':
          cmp = ra.host.localeCompare(rb.host);
          break;
        case 'host_desc':
          cmp = rb.host.localeCompare(ra.host);
          break;
      }

      return cmp !== 0 ? cmp : a.index - b.index;
    })
    .map((entry) => entry.item);
}

interface ResultsTableProps {
  results: CheckedLinkResult[];
  isChecking: boolean;
  progress: { completed: number; total: number } | null;
  onlyUnblockedMode?: boolean;
  selectableMode?: boolean;
  sourceLabel?: string;
  sortBy?: ResultsSortOption;
  onSortChange?: (next: ResultsSortOption) => void;
  onUpdateBucket: (id: string, bucket: LinkBucket) => void;
  onClearResults: () => void;
  onQuickCheckSample: () => void;
}

function StatusCell({ status }: { status: FilterStatus }) {
  if (status === 'allowed') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 whitespace-nowrap">
        <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" aria-hidden="true" />
        <span>Unblocked</span>
      </span>
    );
  }
  if (status === 'blocked') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-700 whitespace-nowrap">
        <ShieldBan className="h-4 w-4 text-red-600 shrink-0" aria-hidden="true" />
        <span>Blocked</span>
      </span>
    );
  }
  if (status === 'warned') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 whitespace-nowrap">
        <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" aria-hidden="true" />
        <span>Paused</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 whitespace-nowrap">
      <HelpCircle className="h-4 w-4 text-slate-500 shrink-0" aria-hidden="true" />
      <span>Unknown</span>
    </span>
  );
}

export function ResultsTable({
  results,
  isChecking,
  progress,
  onlyUnblockedMode = false,
  selectableMode = false,
  sourceLabel,
  sortBy: controlledSortBy,
  onSortChange,
  onUpdateBucket,
  onClearResults,
  onQuickCheckSample,
}: ResultsTableProps) {
  const [bucketFilter, setBucketFilter] = useState<'all' | LinkBucket>('all');
  const [securlyCategoryFilter, setSecurlyCategoryFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'unblocked' | 'blocked' | 'unknown'>('all');
  const [internalSortBy, setInternalSortBy] = useState<ResultsSortOption>('default');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [copiedUnblocked, setCopiedUnblocked] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [copiedSelected, setCopiedSelected] = useState(false);

  const activeSortBy = controlledSortBy ?? internalSortBy;
  const setActiveSortBy = (next: ResultsSortOption) => {
    if (onSortChange) onSortChange(next);
    else setInternalSortBy(next);
  };

  const counts = useMemo(() => {
    const byBucket = Object.fromEntries(
      LINK_CATEGORIES.map((c) => [c.id, 0]),
    ) as Record<LinkBucket, number>;

    const summary = {
      total: results.length,
      unblocked: 0,
      blocked: 0,
      warned: 0,
      unknown: 0,
      byBucket,
    };
    for (const r of results) {
      if (r.status === 'allowed') summary.unblocked++;
      else if (r.status === 'blocked') summary.blocked++;
      else if (r.status === 'warned') summary.warned++;
      else summary.unknown++;

      summary.byBucket[r.bucket] = (summary.byBucket[r.bucket] ?? 0) + 1;
    }
    return summary;
  }, [results]);

  const visibleBucketTabs = useMemo(() => {
    const coreSet = new Set<LinkBucket>(CORE_QUICK_BUCKETS);
    return LINK_CATEGORIES.filter(
      (cat) =>
        coreSet.has(cat.id) ||
        counts.byBucket[cat.id] > 0 ||
        bucketFilter === cat.id,
    );
  }, [counts.byBucket, bucketFilter]);

  const securlyCategoryOptions = useMemo(() => {
    const map = new Map<string, number>();
    let noneCount = 0;
    for (const r of results) {
      if (r.securlyCategories.length === 0) {
        noneCount++;
      } else {
        for (const cat of r.securlyCategories) {
          map.set(cat, (map.get(cat) ?? 0) + 1);
        }
      }
    }
    const sorted = [...map.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([name, count]) => ({ name, count }));
    return { sorted, noneCount };
  }, [results]);

  const filteredResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const matched = results.filter((item) => {
      if (bucketFilter !== 'all' && item.bucket !== bucketFilter) return false;
      if (securlyCategoryFilter === '__none__' && item.securlyCategories.length > 0) return false;
      if (
        securlyCategoryFilter !== 'all' &&
        securlyCategoryFilter !== '__none__' &&
        !item.securlyCategories.includes(securlyCategoryFilter)
      ) {
        return false;
      }
      if (statusFilter === 'unblocked' && item.status !== 'allowed') return false;
      if (statusFilter === 'blocked' && item.status !== 'blocked' && item.status !== 'warned') {
        return false;
      }
      if (statusFilter === 'unknown' && item.status !== 'unknown') return false;
      if (q) {
        const categoryLabel = LINK_CATEGORY_LABELS[item.bucket]?.toLowerCase() ?? '';
        const matchesText =
          item.url.toLowerCase().includes(q) ||
          item.host.toLowerCase().includes(q) ||
          item.label.toLowerCase().includes(q) ||
          item.bucket.toLowerCase().includes(q) ||
          categoryLabel.includes(q) ||
          item.raw.decision.toLowerCase().includes(q) ||
          item.securlyCategories.some((c) => c.toLowerCase().includes(q));
        if (!matchesText) return false;
      }
      return true;
    });
    return sortCheckedResults(matched, activeSortBy);
  }, [results, bucketFilter, securlyCategoryFilter, statusFilter, searchQuery, activeSortBy]);

  const filteredUnblocked = useMemo(
    () => filteredResults.filter((r) => r.status === 'allowed'),
    [filteredResults],
  );

  const visibleIdSet = useMemo(
    () => new Set(results.map((r) => r.id)),
    [results],
  );

  const activeSelectedRows = useMemo(
    () => filteredResults.filter((r) => selectedIds.has(r.id) && visibleIdSet.has(r.id)),
    [filteredResults, selectedIds, visibleIdSet],
  );

  const allFilteredSelected =
    filteredResults.length > 0 && activeSelectedRows.length === filteredResults.length;

  function toggleRowSelection(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSelectAllFiltered() {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allFilteredSelected) {
        for (const r of filteredResults) next.delete(r.id);
      } else {
        for (const r of filteredResults) next.add(r.id);
      }
      return next;
    });
  }

  async function handleCopySelected() {
    if (activeSelectedRows.length === 0) return;
    const text = activeSelectedRows.map((r) => r.url).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopiedSelected(true);
      setTimeout(() => setCopiedSelected(false), 2000);
    } catch {
      // Clipboard blocked in restricted context
    }
  }

  async function handleCopyUnblocked() {
    if (filteredUnblocked.length === 0) return;
    const text = filteredUnblocked.map((r) => r.url).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopiedUnblocked(true);
      setTimeout(() => setCopiedUnblocked(false), 2000);
    } catch {
      // Clipboard blocked in restricted context
    }
  }

  return (
    <section id="results" className="mt-8 border border-slate-200 bg-white rounded-xl">
      {/* Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 border-b border-slate-200">
        <div className="px-5 py-4">
          <div className="text-xs font-medium text-slate-500">Total Checked</div>
          <div className="mt-1 text-2xl font-semibold text-slate-900 tabular-nums font-display">
            {counts.total}
          </div>
        </div>
        <div className="px-5 py-4">
          <div className="text-xs font-medium text-emerald-700">Unblocked</div>
          <div className="mt-1 text-2xl font-semibold text-emerald-700 tabular-nums font-display">
            {counts.unblocked}
          </div>
        </div>
        <div className="px-5 py-4">
          <div className="text-xs font-medium text-red-700">Blocked</div>
          <div className="mt-1 text-2xl font-semibold text-red-700 tabular-nums font-display">
            {counts.blocked}
          </div>
        </div>
        <div className="px-5 py-4">
          <div className="text-xs font-medium text-slate-500">Games</div>
          <div className="mt-1 text-2xl font-semibold text-slate-900 tabular-nums font-display">
            {counts.byBucket.game}
          </div>
        </div>
        <div className="px-5 py-4">
          <div className="text-xs font-medium text-slate-500">Proxies</div>
          <div className="mt-1 text-2xl font-semibold text-slate-900 tabular-nums font-display">
            {counts.byBucket.proxy}
          </div>
        </div>
        <div className="px-5 py-4">
          <div className="text-xs font-medium text-slate-500">Movies</div>
          <div className="mt-1 text-2xl font-semibold text-slate-900 tabular-nums font-display">
            {counts.byBucket.movie}
          </div>
        </div>
        <div className="px-5 py-4">
          <div className="text-xs font-medium text-slate-500">AI Tools</div>
          <div className="mt-1 text-2xl font-semibold text-slate-900 tabular-nums font-display">
            {counts.byBucket.ai}
          </div>
        </div>
      </div>

      {/* Dedicated URL / Domain Search Bar + Actions */}
      <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 max-w-xl">
          <Search
            className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
            aria-hidden="true"
          />
          <input
            type="text"
            aria-label="Search results by URL or domain"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search results by URL, domain, or label (e.g. coolmath, .org, proxy)..."
            className="w-full rounded-lg border border-slate-200 bg-slate-50/50 py-2 pl-10 pr-9 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/15"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {results.length > 0 && (
            <span className="text-xs text-slate-500 tabular-nums whitespace-nowrap">
              Showing {filteredResults.length} of {results.length}
            </span>
          )}

          {selectableMode && (
            <button
              type="button"
              onClick={handleCopySelected}
              disabled={activeSelectedRows.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg border border-blue-600 bg-blue-600 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-100 disabled:text-slate-400 whitespace-nowrap shrink-0 tabular-nums"
            >
              {copiedSelected ? (
                <>
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Copied {activeSelectedRows.length} Selected</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Copy Selected ({activeSelectedRows.length})</span>
                </>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={handleCopyUnblocked}
            disabled={filteredUnblocked.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {copiedUnblocked ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                <span>Copied {filteredUnblocked.length}</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Copy Unblocked ({filteredUnblocked.length})</span>
              </>
            )}
          </button>

          {results.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setSelectedIds(new Set());
                onClearResults();
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50 hover:text-red-700 whitespace-nowrap shrink-0"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Clear</span>
            </button>
          )}
        </div>
      </div>

      {/* Category & Status Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/50 px-5 py-3">
        {/* Category Quick Filter Tabs */}
        <div
          role="group"
          aria-label="Filter by category"
          className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1"
        >
          <button
            type="button"
            onClick={() => setBucketFilter('all')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 tabular-nums ${
              bucketFilter === 'all'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            All ({counts.total})
          </button>
          {visibleBucketTabs.map((cat) => {
            const count = counts.byBucket[cat.id] ?? 0;
            const active = bucketFilter === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setBucketFilter(cat.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                  active
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {cat.label} ({count})
              </button>
            );
          })}
        </div>

        {/* All-Categories Dropdown + Detected Securly Category Dropdown + Status Filter */}
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-xs font-medium text-slate-600">
            <span className="whitespace-nowrap">Category</span>
            <select
              aria-label="Filter by link category"
              value={bucketFilter}
              onChange={(e) => setBucketFilter(e.target.value as 'all' | LinkBucket)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
            >
              <option value="all">All Categories ({counts.total})</option>
              {LINK_CATEGORIES.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.label} ({counts.byBucket[cat.id] ?? 0})
                </option>
              ))}
            </select>
          </label>

          <label className="flex items-center gap-2 text-xs font-medium text-slate-600">
            <span className="whitespace-nowrap">Securly Category</span>
            <select
              aria-label="Filter by detected Securly category"
              value={securlyCategoryFilter}
              onChange={(e) => setSecurlyCategoryFilter(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
            >
              <option value="all">All Securly Categories ({results.length})</option>
              {securlyCategoryOptions.sorted.map((cat) => (
                <option key={cat.name} value={cat.name}>
                  {cat.name} ({cat.count})
                </option>
              ))}
              {securlyCategoryOptions.noneCount > 0 && (
                <option value="__none__">
                  No Securly Category ({securlyCategoryOptions.noneCount})
                </option>
              )}
            </select>
          </label>

          <label className="flex items-center gap-2 text-xs font-medium text-slate-600">
            <span className="whitespace-nowrap">Sort</span>
            <select
              aria-label="Sort results by Securly filter"
              value={activeSortBy}
              onChange={(e) => setActiveSortBy(e.target.value as ResultsSortOption)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
            >
              {RESULTS_SORT_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          {/* Status Filter */}
          {onlyUnblockedMode ? (
            <span className="text-xs font-medium text-emerald-700 whitespace-nowrap">
              Showing Unblocked Sites Only
            </span>
          ) : (
            <div
              role="group"
              aria-label="Filter by Securly status"
              className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1"
            >
              {(
                [
                  { id: 'all', label: 'All Statuses' },
                  { id: 'unblocked', label: 'Unblocked' },
                  { id: 'blocked', label: 'Blocked' },
                  { id: 'unknown', label: 'Unknown' },
                ] as const
              ).map((opt) => {
                const active = statusFilter === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setStatusFilter(opt.id)}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Live Progress Bar when Checking */}
      {isChecking && progress && (
        <div className="border-b border-slate-200 bg-blue-50/50 px-5 py-3">
          <div className="flex items-center justify-between text-xs font-medium text-slate-700">
            <span>
              {onlyUnblockedMode
                ? 'Searching live web sources and filtering to unblocked sites...'
                : 'Querying Securly Crextn broker...'}
            </span>
            <span className="font-mono tabular-nums">
              {progress.completed} / {progress.total}
            </span>
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
            <div
              className="h-full bg-blue-600 transition-transform duration-150 origin-left"
              style={{
                transform: `scaleX(${progress.total > 0 ? progress.completed / progress.total : 0})`,
              }}
            />
          </div>
        </div>
      )}

      {/* Results Content */}
      {results.length === 0 ? (
        isChecking ? (
          <div className="divide-y divide-slate-100">
            {[0, 1, 2, 3, 4].map((idx) => (
              <div key={idx} className="flex items-center gap-4 px-5 py-4 animate-pulse">
                <div className="h-4 w-20 rounded bg-slate-200" />
                <div className="h-4 w-16 rounded bg-slate-200" />
                <div className="h-4 flex-1 rounded bg-slate-200" />
                <div className="h-4 w-36 rounded bg-slate-200" />
              </div>
            ))}
          </div>
        ) : (
          <div className="px-6 py-16 text-center">
            <h3 className="font-display text-base font-semibold text-slate-900">
              {selectableMode
                ? `No ${sourceLabel || 'source'} links loaded yet`
                : onlyUnblockedMode
                  ? 'No unblocked live results yet'
                  : 'No links checked yet'}
            </h3>
            <p className="mx-auto mt-1.5 max-w-md text-sm text-slate-500">
              {selectableMode
                ? `Select a source above and click Fetch Source Links. Every link returned is verified from ${sourceLabel || 'that source'}, active online, and Unblocked by Securly so you can select and copy the ones you want.`
                : onlyUnblockedMode
                  ? 'Enter a game, proxy, or topic above and click Search Live Web. Only websites marked as Unblocked by Securly appear here, and previously shown sites are automatically skipped.'
                  : 'Paste a list of links in Bulk Check or scan a public Google Doc or website above to categorize links and verify their Securly filter status.'}
            </p>
            {!onlyUnblockedMode && !selectableMode && (
              <button
                type="button"
                onClick={onQuickCheckSample}
                className="mt-5 inline-flex items-center justify-center rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-700"
              >
                Run Sample Link Check
              </button>
            )}
          </div>
        )
      ) : filteredResults.length === 0 ? (
        <div className="px-6 py-12 text-center">
          <p className="text-sm font-medium text-slate-700">
            No checked links match your current category, status, or search filter.
          </p>
          <button
            type="button"
            onClick={() => {
              setBucketFilter('all');
              setSecurlyCategoryFilter('all');
              setStatusFilter('all');
              setSearchQuery('');
            }}
            className="mt-3 text-xs font-medium text-blue-600 hover:text-blue-700"
          >
            Reset Filters
          </button>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                {selectableMode && (
                  <th className="py-3 pl-5 pr-2 w-10">
                    <input
                      type="checkbox"
                      aria-label="Select all visible links"
                      checked={allFilteredSelected}
                      onChange={toggleSelectAllFiltered}
                      className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                    />
                  </th>
                )}
                <th className={`py-3 ${selectableMode ? 'px-3' : 'pl-5 pr-3'} w-32`}>
                  <button
                    type="button"
                    onClick={() =>
                      setActiveSortBy(
                        activeSortBy === 'status_allowed_first'
                          ? 'status_blocked_first'
                          : 'status_allowed_first',
                      )
                    }
                    className="inline-flex items-center gap-1 hover:text-slate-900"
                  >
                    <span>Status</span>
                    {activeSortBy === 'status_allowed_first' ? (
                      <ArrowUp className="h-3 w-3 text-blue-600" aria-hidden="true" />
                    ) : activeSortBy === 'status_blocked_first' ? (
                      <ArrowDown className="h-3 w-3 text-blue-600" aria-hidden="true" />
                    ) : (
                      <ArrowUpDown className="h-3 w-3 text-slate-400" aria-hidden="true" />
                    )}
                  </button>
                </th>
                <th className="px-3 py-3 w-36">
                  <button
                    type="button"
                    onClick={() =>
                      setActiveSortBy(activeSortBy === 'bucket_asc' ? 'default' : 'bucket_asc')
                    }
                    className="inline-flex items-center gap-1 hover:text-slate-900"
                  >
                    <span>Category</span>
                    {activeSortBy === 'bucket_asc' ? (
                      <ArrowUp className="h-3 w-3 text-blue-600" aria-hidden="true" />
                    ) : (
                      <ArrowUpDown className="h-3 w-3 text-slate-400" aria-hidden="true" />
                    )}
                  </button>
                </th>
                <th className="px-3 py-3">
                  <button
                    type="button"
                    onClick={() =>
                      setActiveSortBy(activeSortBy === 'host_asc' ? 'host_desc' : 'host_asc')
                    }
                    className="inline-flex items-center gap-1 hover:text-slate-900"
                  >
                    <span>Link &amp; Source Label</span>
                    {activeSortBy === 'host_asc' ? (
                      <ArrowUp className="h-3 w-3 text-blue-600" aria-hidden="true" />
                    ) : activeSortBy === 'host_desc' ? (
                      <ArrowDown className="h-3 w-3 text-blue-600" aria-hidden="true" />
                    ) : (
                      <ArrowUpDown className="h-3 w-3 text-slate-400" aria-hidden="true" />
                    )}
                  </button>
                </th>
                <th className="px-3 py-3 w-64">
                  <button
                    type="button"
                    onClick={() =>
                      setActiveSortBy(
                        activeSortBy === 'securly_category_asc'
                          ? 'securly_category_desc'
                          : 'securly_category_asc',
                      )
                    }
                    className="inline-flex items-center gap-1 hover:text-slate-900"
                  >
                    <span>Securly Verdict</span>
                    {activeSortBy === 'securly_category_asc' ? (
                      <ArrowUp className="h-3 w-3 text-blue-600" aria-hidden="true" />
                    ) : activeSortBy === 'securly_category_desc' ? (
                      <ArrowDown className="h-3 w-3 text-blue-600" aria-hidden="true" />
                    ) : (
                      <ArrowUpDown className="h-3 w-3 text-slate-400" aria-hidden="true" />
                    )}
                  </button>
                </th>
                <th className="py-3 pl-3 pr-5 text-right w-20">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-sm">
              {filteredResults.map((row) => {
                const isExpanded = expandedId === row.id;
                const isRowSelected = selectedIds.has(row.id);
                const safeHref =
                  row.url.startsWith('https://') || row.url.startsWith('http://')
                    ? row.url
                    : undefined;

                return (
                  <Fragment key={row.id}>
                    <tr
                      className={`transition-colors ${
                        selectableMode && isRowSelected
                          ? 'bg-blue-50/40 hover:bg-blue-50/60'
                          : 'hover:bg-slate-50/80'
                      }`}
                    >
                      {selectableMode && (
                        <td className="py-3 pl-5 pr-2 align-top">
                          <input
                            type="checkbox"
                            aria-label={`Select ${row.url}`}
                            checked={isRowSelected}
                            onChange={() => toggleRowSelection(row.id)}
                            className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                          />
                        </td>
                      )}
                      <td className={`py-3 ${selectableMode ? 'px-3' : 'pl-5 pr-3'} align-top`}>
                        <StatusCell status={row.status} />
                      </td>

                      <td className="px-3 py-3 align-top">
                        <select
                          aria-label={`Category for ${row.host}`}
                          value={row.bucket}
                          onChange={(e) => onUpdateBucket(row.id, e.target.value as LinkBucket)}
                          className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-800 focus:border-blue-600 focus:outline-none"
                        >
                          {LINK_CATEGORIES.map((cat) => (
                            <option key={cat.id} value={cat.id}>
                              {cat.label}
                            </option>
                          ))}
                        </select>
                        <div className="mt-1 text-[11px] text-slate-500 leading-snug">
                          {row.bucketReason}
                        </div>
                      </td>

                      <td className="px-3 py-3 align-top max-w-md">
                        <div className="flex items-center gap-1.5">
                          {safeHref ? (
                            <a
                              href={safeHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="font-mono text-xs font-medium text-slate-900 hover:text-blue-600 truncate"
                              title={row.url}
                            >
                              {row.url}
                            </a>
                          ) : (
                            <span className="font-mono text-xs text-slate-700 truncate">
                              {row.url}
                            </span>
                          )}
                          {safeHref && (
                            <ExternalLink
                              className="h-3 w-3 text-slate-400 shrink-0"
                              aria-hidden="true"
                            />
                          )}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                          <span className="font-mono">{row.host}</span>
                          {row.label && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-slate-700 truncate max-w-xs" title={row.label}>
                                {row.label}
                              </span>
                            </>
                          )}
                        </div>
                      </td>

                      <td className="px-3 py-3 align-top">
                        <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-700">
                          <span className="font-mono font-semibold text-slate-900">
                            {row.raw.decision}
                          </span>
                          {row.securlyCategories.length > 0 && (
                            <>
                              <span aria-hidden="true" className="text-slate-400">
                                ·
                              </span>
                              <span>{row.securlyCategories.join(', ')}</span>
                            </>
                          )}
                        </div>
                        <div className="mt-1 text-xs text-slate-500">{row.detail}</div>
                      </td>

                      <td className="py-3 pl-3 pr-5 align-top text-right">
                        <button
                          type="button"
                          onClick={() => setExpandedId(isExpanded ? null : row.id)}
                          aria-expanded={isExpanded}
                          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                        >
                          {isExpanded ? (
                            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          <span>Raw</span>
                        </button>
                      </td>
                    </tr>

                    {isExpanded && (
                      <tr className="bg-slate-50/90">
                        <td colSpan={selectableMode ? 6 : 5} className="px-5 py-3 text-xs text-slate-600">
                          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                            <div>
                              <span className="font-medium text-slate-800">Broker Raw: </span>
                              <span className="font-mono break-all text-slate-700">
                                {row.raw.rawResponse}
                              </span>
                            </div>
                            <div>
                              <span className="font-medium text-slate-800">Cluster: </span>
                              <span className="font-mono text-slate-700">
                                {row.raw.clusterUrl ?? 'Unavailable'}
                              </span>
                            </div>
                            <div>
                              <span className="font-medium text-slate-800">Policy / Ext: </span>
                              <span className="font-mono text-slate-700">
                                Policy {row.raw.policyId} · v{row.raw.extensionVersion ?? '—'}
                              </span>
                            </div>
                            <div>
                              <span className="font-medium text-slate-800">Decoded Bits: </span>
                              <span className="text-slate-700">
                                {row.raw.bitLabels.length > 0
                                  ? row.raw.bitLabels.join(' · ')
                                  : 'None'}
                              </span>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
