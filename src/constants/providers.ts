import type { HostProviderFilter } from '../types';

export interface HostProviderOption {
  id: HostProviderFilter;
  label: string;
  shortLabel: string;
  suffixes: string[];
  searchDomain?: string;
}

export const JSDELIVR_MIRROR_HOSTS: Array<{
  id: HostProviderFilter;
  host: string;
  label: string;
}> = [
  { id: 'jsdelivr_cdn', host: 'cdn.jsdelivr.net', label: 'jsDelivr (CDN)' },
  { id: 'jsdelivr_fastly', host: 'fastly.jsdelivr.net', label: 'jsDelivr (Fastly)' },
  { id: 'jsdelivr_gcore', host: 'gcore.jsdelivr.net', label: 'jsDelivr (Gcore)' },
  { id: 'jsdelivr_testingcf', host: 'testingcf.jsdelivr.net', label: 'jsDelivr (Cloudflare)' },
  { id: 'jsdelivr_originfastly', host: 'originfastly.jsdelivr.net', label: 'jsDelivr (OriginFastly)' },
  { id: 'jsdelivr_quantil', host: 'quantil.jsdelivr.net', label: 'jsDelivr (Quantil)' },
  { id: 'jsdelivr_bcdn', host: 'jsdelivr.b-cdn.net', label: 'jsDelivr (Bunny CDN)' },
];

export const FREE_HOST_SUFFIXES: string[] = [
  'github.io',
  'vercel.app',
  'pages.dev',
  'workers.dev',
  'netlify.app',
  'netlify.com',
  'onrender.com',
  'wasmer.app',
  'gitlab.io',
  'firebaseapp.com',
  'web.app',
  'surge.sh',
  'glitch.me',
  'replit.app',
  'repl.co',
  'railway.app',
  'up.railway.app',
  'fly.dev',
  'koyeb.app',
  'hf.space',
  'edgeone.dev',
  'icp0.io',
  'csb.app',
  'codeberg.page',
  'neocities.org',
  'tiiny.site',
  'storage.googleapis.com',
  'oraclecloud.com',
  'b-cdn.net',
  'jsdelivr.net',
  'jsdelivr.b-cdn.net',
  'eu.org',
  'rf.gd',
  'infinityfreeapp.com',
  '000webhostapp.com',
  'pythonanywhere.com',
  'azurestaticapps.net',
  'amplifyapp.com',
];

export const HOST_PROVIDER_OPTIONS: HostProviderOption[] = [
  {
    id: 'all',
    label: 'All Web',
    shortLabel: 'All Web',
    suffixes: [],
  },
  {
    id: 'github_io',
    label: 'Only GitHub.io',
    shortLabel: 'GitHub.io',
    suffixes: ['github.io'],
    searchDomain: 'github.io',
  },
  {
    id: 'vercel',
    label: 'Only Vercel',
    shortLabel: 'Vercel',
    suffixes: ['vercel.app'],
    searchDomain: 'vercel.app',
  },
  {
    id: 'pages_dev',
    label: 'Only Cloudflare Pages',
    shortLabel: 'Cloudflare Pages',
    suffixes: ['pages.dev', 'workers.dev'],
    searchDomain: 'pages.dev',
  },
  {
    id: 'netlify',
    label: 'Only Netlify',
    shortLabel: 'Netlify',
    suffixes: ['netlify.app', 'netlify.com'],
    searchDomain: 'netlify.app',
  },
  {
    id: 'render',
    label: 'Only Render',
    shortLabel: 'Render',
    suffixes: ['onrender.com'],
    searchDomain: 'onrender.com',
  },
  {
    id: 'wasmer',
    label: 'Only Wasmer',
    shortLabel: 'Wasmer',
    suffixes: ['wasmer.app'],
    searchDomain: 'wasmer.app',
  },
  {
    id: 'gitlab_io',
    label: 'Only GitLab.io',
    shortLabel: 'GitLab.io',
    suffixes: ['gitlab.io'],
    searchDomain: 'gitlab.io',
  },
  {
    id: 'jsdelivr',
    label: 'Only jsDelivr (All)',
    shortLabel: 'jsDelivr (All)',
    suffixes: ['jsdelivr.net', 'jsdelivr.b-cdn.net'],
    searchDomain: 'jsdelivr.net',
  },
  {
    id: 'jsdelivr_cdn',
    label: 'cdn.jsdelivr.net',
    shortLabel: 'cdn.jsdelivr.net',
    suffixes: ['cdn.jsdelivr.net'],
    searchDomain: 'cdn.jsdelivr.net',
  },
  {
    id: 'jsdelivr_fastly',
    label: 'fastly.jsdelivr.net',
    shortLabel: 'fastly.jsdelivr.net',
    suffixes: ['fastly.jsdelivr.net'],
    searchDomain: 'fastly.jsdelivr.net',
  },
  {
    id: 'jsdelivr_gcore',
    label: 'gcore.jsdelivr.net',
    shortLabel: 'gcore.jsdelivr.net',
    suffixes: ['gcore.jsdelivr.net'],
    searchDomain: 'gcore.jsdelivr.net',
  },
  {
    id: 'jsdelivr_testingcf',
    label: 'testingcf.jsdelivr.net',
    shortLabel: 'testingcf.jsdelivr.net',
    suffixes: ['testingcf.jsdelivr.net'],
    searchDomain: 'testingcf.jsdelivr.net',
  },
  {
    id: 'jsdelivr_originfastly',
    label: 'originfastly.jsdelivr.net',
    shortLabel: 'originfastly.jsdelivr.net',
    suffixes: ['originfastly.jsdelivr.net'],
    searchDomain: 'originfastly.jsdelivr.net',
  },
  {
    id: 'jsdelivr_quantil',
    label: 'quantil.jsdelivr.net',
    shortLabel: 'quantil.jsdelivr.net',
    suffixes: ['quantil.jsdelivr.net'],
    searchDomain: 'quantil.jsdelivr.net',
  },
  {
    id: 'jsdelivr_bcdn',
    label: 'jsdelivr.b-cdn.net',
    shortLabel: 'jsdelivr.b-cdn.net',
    suffixes: ['jsdelivr.b-cdn.net'],
    searchDomain: 'jsdelivr.b-cdn.net',
  },
  {
    id: 'free_hosts',
    label: 'Any Free Provider',
    shortLabel: 'Free Providers',
    suffixes: FREE_HOST_SUFFIXES,
  },
  {
    id: 'custom',
    label: 'Custom Domains',
    shortLabel: 'Custom Domains',
    suffixes: [],
  },
];

const HOST_PROVIDER_ID_SET = new Set<string>(HOST_PROVIDER_OPTIONS.map((o) => o.id));

export function isValidHostProviderFilter(value: unknown): value is HostProviderFilter {
  return typeof value === 'string' && HOST_PROVIDER_ID_SET.has(value);
}

function hostMatchesSuffix(host: string, suffix: string): boolean {
  const lower = host.toLowerCase().replace(/^www\./, '');
  return lower === suffix || lower.endsWith(`.${suffix}`);
}

export function isJsDelivrHost(host: string): boolean {
  return hostMatchesSuffix(host, 'jsdelivr.net') || hostMatchesSuffix(host, 'jsdelivr.b-cdn.net');
}

export function hasJsDelivrProvider(providers: HostProviderFilter[]): boolean {
  return providers.some((p) => p === 'jsdelivr' || p.startsWith('jsdelivr_'));
}

export function isFreeProviderHost(host: string): boolean {
  return FREE_HOST_SUFFIXES.some((suffix) => hostMatchesSuffix(host, suffix));
}

export function matchesHostProvider(host: string, provider: HostProviderFilter): boolean {
  if (provider === 'all') return true;
  if (provider === 'free_hosts') return isFreeProviderHost(host);
  if (provider === 'custom') return !isFreeProviderHost(host);
  const opt = HOST_PROVIDER_OPTIONS.find((o) => o.id === provider);
  if (!opt || opt.suffixes.length === 0) return true;
  return opt.suffixes.some((suffix) => hostMatchesSuffix(host, suffix));
}

export function normalizeHostProviderList(
  providers?: unknown,
  fallbackSingle?: unknown,
): HostProviderFilter[] {
  const valid: HostProviderFilter[] = [];
  if (Array.isArray(providers)) {
    for (const item of providers) {
      if (isValidHostProviderFilter(item) && !valid.includes(item)) {
        valid.push(item);
      }
    }
  } else if (isValidHostProviderFilter(fallbackSingle)) {
    valid.push(fallbackSingle);
  }
  const specific = valid.filter((p) => p !== 'all');
  if (specific.length === 0) return ['all'];
  return specific;
}

export function toggleHostProviderSelection(
  current: HostProviderFilter[],
  clicked: HostProviderFilter,
): HostProviderFilter[] {
  if (clicked === 'all') return ['all'];
  const withoutAll = current.filter((p) => p !== 'all');
  if (withoutAll.includes(clicked)) {
    const next = withoutAll.filter((p) => p !== clicked);
    return next.length === 0 ? ['all'] : next;
  }
  return [...withoutAll, clicked];
}

export function matchesHostProviders(
  host: string,
  providers: HostProviderFilter[],
): boolean {
  if (providers.length === 0 || providers.includes('all')) return true;
  return providers.some((p) => matchesHostProvider(host, p));
}

export function getSelectedSearchDomains(providers: HostProviderFilter[]): string[] {
  const domains: string[] = [];
  for (const p of providers) {
    const opt = HOST_PROVIDER_OPTIONS.find((o) => o.id === p);
    if (opt?.searchDomain && !domains.includes(opt.searchDomain)) {
      domains.push(opt.searchDomain);
    }
  }
  return domains;
}

export function formatHostProvidersLabel(providers: HostProviderFilter[]): string {
  const normalized = normalizeHostProviderList(providers);
  if (normalized.length === 1 && normalized[0] === 'all') return 'All Web';
  const labels = normalized.map(
    (id) => HOST_PROVIDER_OPTIONS.find((o) => o.id === id)?.shortLabel ?? id,
  );
  if (labels.length <= 2) return labels.join(' + ');
  return `${labels.slice(0, 2).join(' + ')} +${labels.length - 2}`;
}

export function detectHostProviderLabel(host: string): string {
  const lower = host.toLowerCase();
  if (hostMatchesSuffix(lower, 'github.io')) return 'GitHub.io';
  if (hostMatchesSuffix(lower, 'vercel.app')) return 'Vercel';
  if (hostMatchesSuffix(lower, 'pages.dev')) return 'Cloudflare Pages';
  if (hostMatchesSuffix(lower, 'workers.dev')) return 'Cloudflare Workers';
  if (hostMatchesSuffix(lower, 'netlify.app') || hostMatchesSuffix(lower, 'netlify.com')) return 'Netlify';
  if (hostMatchesSuffix(lower, 'onrender.com')) return 'Render';
  if (hostMatchesSuffix(lower, 'wasmer.app')) return 'Wasmer';
  if (hostMatchesSuffix(lower, 'gitlab.io')) return 'GitLab.io';
  if (hostMatchesSuffix(lower, 'hf.space')) return 'Hugging Face';
  if (hostMatchesSuffix(lower, 'firebaseapp.com') || hostMatchesSuffix(lower, 'web.app')) return 'Firebase';
  if (hostMatchesSuffix(lower, 'glitch.me')) return 'Glitch';
  if (hostMatchesSuffix(lower, 'replit.app') || hostMatchesSuffix(lower, 'repl.co')) return 'Replit';
  if (hostMatchesSuffix(lower, 'railway.app')) return 'Railway';
  if (hostMatchesSuffix(lower, 'fly.dev')) return 'Fly.io';
  if (hostMatchesSuffix(lower, 'edgeone.dev')) return 'EdgeOne';
  if (hostMatchesSuffix(lower, 'surge.sh')) return 'Surge';
  if (hostMatchesSuffix(lower, 'neocities.org')) return 'Neocities';
  if (hostMatchesSuffix(lower, 'storage.googleapis.com')) return 'Google Cloud Storage';
  if (hostMatchesSuffix(lower, 'oraclecloud.com')) return 'Oracle Cloud';
  if (hostMatchesSuffix(lower, 'cdn.jsdelivr.net')) return 'jsDelivr (CDN)';
  if (hostMatchesSuffix(lower, 'fastly.jsdelivr.net')) return 'jsDelivr (Fastly)';
  if (hostMatchesSuffix(lower, 'gcore.jsdelivr.net')) return 'jsDelivr (Gcore)';
  if (hostMatchesSuffix(lower, 'testingcf.jsdelivr.net')) return 'jsDelivr (Cloudflare)';
  if (hostMatchesSuffix(lower, 'originfastly.jsdelivr.net')) return 'jsDelivr (OriginFastly)';
  if (hostMatchesSuffix(lower, 'quantil.jsdelivr.net')) return 'jsDelivr (Quantil)';
  if (hostMatchesSuffix(lower, 'jsdelivr.b-cdn.net')) return 'jsDelivr (Bunny CDN)';
  if (hostMatchesSuffix(lower, 'jsdelivr.net')) return 'jsDelivr';
  if (hostMatchesSuffix(lower, 'b-cdn.net')) return 'Bunny CDN';
  if (hostMatchesSuffix(lower, 'icp0.io')) return 'ICP';
  return 'Custom Domain';
}
