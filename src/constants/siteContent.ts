export interface SiteContentFields {
  appTitle: string;
  announcementBanner: string;
  linkChecksTabLabel: string;
  secretTabLabel: string;
  heroTitle: string;
  heroSubtitle: string;
  bulkTabLabel: string;
  extractorTabLabel: string;
  liveSearchTabLabel: string;
  sourcesTabLabel: string;
  schoolEmailLabel: string;
  extensionLabel: string;
  findProxyButtonLabel: string;
  bulkTitle: string;
  bulkSubtitle: string;
  bulkButtonLabel: string;
  extractorTitle: string;
  extractorSubtitle: string;
  extractorButtonLabel: string;
  liveSearchTitle: string;
  liveSearchSubtitle: string;
  liveSearchButtonLabel: string;
  liveSearchLoadMoreLabel: string;
  sourcesTitle: string;
  sourcesSubtitle: string;
  addCustomSourceLabel: string;
  sourcesLoadMoreLabel: string;
  sourcesNoticeTitle: string;
  hostProviderHeading: string;
  secretTitle: string;
  secretSubtitle: string;
  method1Title: string;
  method1Body: string;
  method2Title: string;
  method2Body: string;
  method3Title: string;
  method3Body: string;
  footerNote: string;
}

export const DEFAULT_SITE_CONTENT: SiteContentFields = {
  appTitle: 'Securly Link Inspector',
  announcementBanner: '',
  linkChecksTabLabel: 'Link Checks',
  secretTabLabel: 'super secret thing!',
  heroTitle: 'Verify bulk links and scan documents against Securly',
  heroSubtitle:
    "Check dozens of URLs at once through Civil's Securly Crextn broker integration, or paste a public Google Document or webpage to automatically extract every link, group it by Game, Proxy, Movie, AI, Social, Education, Coding, Music, and more, and see what is blocked or unblocked.",
  bulkTabLabel: 'Bulk Link Check',
  extractorTabLabel: 'Google Doc & Website Extractor',
  liveSearchTabLabel: 'Live Web Search',
  sourcesTabLabel: 'Sources',
  schoolEmailLabel: 'School Email',
  extensionLabel: 'Extension',
  findProxyButtonLabel: 'Find Proxy & Games',
  bulkTitle: 'Paste links or domains to verify',
  bulkSubtitle:
    "Checks each hostname against Securly's regional Crextn broker, registers copied hyperlinks from Docs or webpages, and classifies into Game, Proxy, Movie, AI, Social, Music, Education, Coding, and more.",
  bulkButtonLabel: 'Check Links',
  extractorTitle: 'Google Document or Website URL',
  extractorSubtitle:
    'Automatically scans all tabs and pages of public Google Docs (including docs with copying turned off), all sheets in Google Sheets, Google Sites, and multi-page webpages.',
  extractorButtonLabel: 'Extract & Check Links',
  liveSearchTitle: 'Live Search for Unblocked Games & Proxies',
  liveSearchSubtitle:
    'Searches GitHub repositories, GitHub Pages, and live web engines in real time, verifies each site is still online and not shut down, skips websites already shown to you, and displays only Unblocked Securly links.',
  liveSearchButtonLabel: 'Search Live Web',
  liveSearchLoadMoreLabel: 'Load More New Sites',
  sourcesTitle: 'Select Specific Links from Verified Sources',
  sourcesSubtitle:
    'Pick a dedicated source repository below—or add your own GitHub link—to pull active, unblocked links and matching whole-web deployments.',
  addCustomSourceLabel: 'Add Custom Source',
  sourcesLoadMoreLabel: 'Load More',
  sourcesNoticeTitle: 'Whole-Web Clone & GitHub Source Verification:',
  hostProviderHeading: 'Host Provider',
  secretTitle: 'super secret thing!',
  secretSubtitle:
    'Wisp + Scramjet Proxy Browser · Rebuilt Obsidian Games · Reconstructed monochrome Music · GitHub Link Builder',
  method1Title: '01. Securly Cluster & Broker Lookup',
  method1Body:
    "Replicates Civil's Securly filter module by resolving the school's regional filtering cluster via /crextn/cluster, reading the current Chrome extension version from Securly's update manifest, and querying /crextn/broker for each host.",
  method2Title: '02. Bitmask & Policy Decoding',
  method2Body:
    "Parses Securly's colon-delimited broker verdict (ALLOW, DENY, SS, YT, GM, PAUSE) and decodes the 64-bit category bitmask into human-readable classifications.",
  method3Title: '03. Document & Page Extraction',
  method3Body:
    'Public Google Docs are extracted via clean HTML or DOCS_modelChunk (even when copying is disabled) and unwrapped from google.com/url redirects. Links are grouped across 16 categories including Game, Proxy, Movie, AI, Social, Music, Education, and Coding.',
  footerNote: '',
};

/** Exact maxLength boundaries matching firebase-blueprint.json & firestore.rules */
export const SITE_CONTENT_LIMITS: Record<keyof SiteContentFields, { min: number; max: number }> = {
  appTitle: { min: 1, max: 80 },
  announcementBanner: { min: 0, max: 260 },
  linkChecksTabLabel: { min: 1, max: 40 },
  secretTabLabel: { min: 1, max: 40 },
  heroTitle: { min: 1, max: 140 },
  heroSubtitle: { min: 0, max: 400 },
  bulkTabLabel: { min: 1, max: 50 },
  extractorTabLabel: { min: 1, max: 60 },
  liveSearchTabLabel: { min: 1, max: 50 },
  sourcesTabLabel: { min: 1, max: 50 },
  schoolEmailLabel: { min: 1, max: 40 },
  extensionLabel: { min: 1, max: 40 },
  findProxyButtonLabel: { min: 1, max: 50 },
  bulkTitle: { min: 1, max: 120 },
  bulkSubtitle: { min: 0, max: 300 },
  bulkButtonLabel: { min: 1, max: 50 },
  extractorTitle: { min: 1, max: 120 },
  extractorSubtitle: { min: 0, max: 300 },
  extractorButtonLabel: { min: 1, max: 50 },
  liveSearchTitle: { min: 1, max: 120 },
  liveSearchSubtitle: { min: 0, max: 300 },
  liveSearchButtonLabel: { min: 1, max: 50 },
  liveSearchLoadMoreLabel: { min: 1, max: 60 },
  sourcesTitle: { min: 1, max: 120 },
  sourcesSubtitle: { min: 0, max: 300 },
  addCustomSourceLabel: { min: 1, max: 50 },
  sourcesLoadMoreLabel: { min: 1, max: 50 },
  sourcesNoticeTitle: { min: 0, max: 120 },
  hostProviderHeading: { min: 1, max: 50 },
  secretTitle: { min: 1, max: 80 },
  secretSubtitle: { min: 0, max: 240 },
  method1Title: { min: 0, max: 100 },
  method1Body: { min: 0, max: 500 },
  method2Title: { min: 0, max: 100 },
  method2Body: { min: 0, max: 500 },
  method3Title: { min: 0, max: 100 },
  method3Body: { min: 0, max: 500 },
  footerNote: { min: 0, max: 300 },
};

export function sanitizeSiteContent(raw: Partial<SiteContentFields>): SiteContentFields {
  const result = { ...DEFAULT_SITE_CONTENT };
  for (const key of Object.keys(DEFAULT_SITE_CONTENT) as Array<keyof SiteContentFields>) {
    const val = raw[key];
    if (typeof val === 'string') {
      const limit = SITE_CONTENT_LIMITS[key];
      const trimmed = val.trim().slice(0, limit.max);
      result[key] = trimmed.length >= limit.min ? trimmed : DEFAULT_SITE_CONTENT[key];
    }
  }
  return result;
}
