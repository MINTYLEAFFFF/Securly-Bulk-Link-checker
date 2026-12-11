import { XMLParser } from 'fast-xml-parser';
import type { BrokerDecision, FilterStatus, SecurlyRawDetails } from '../src/types.ts';

/**
 * Faithfully mirrors https://github.com/civilnetwork-dev/Civil/tree/master/misc/filters/securly
 * (cluster.ts, broker.ts, categories.ts, checker.ts, and ../categories.ts).
 */

export const DEFAULT_SECURLY_EMAIL = 'Testing@eusd.org';
export const DEFAULT_EXTENSION_ID = 'ckecmkbnoanpgplccmnoikfmpcdladkc';

export const SECURLY_EXTENSIONS = [
  { id: 'ckecmkbnoanpgplccmnoikfmpcdladkc', label: 'Securly Chrome Extension (Primary)' },
  { id: 'joflmkccibkooplaeoinecjbmdebglab', label: 'Securly Classroom / Legacy Extension' },
  { id: 'iheobagjkfklnlikgihanlhcddjoihkg', label: 'Securly Filter Extension (Enterprise)' },
] as const;

const CHROMEOS_USER_AGENT =
  'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const SECURLY_FILTER_CLUSTERS = [
  'useast2-www.securly.com',
  'useast-www.securly.com',
  'uswest-master-www.securly.com',
  'useast-master-www.securly.com',
  'ca-www.securly.com',
  'uk-www.securly.com',
  'euwest-www.securly.com',
  'apse-www.securly.com',
] as const;

const DEFAULT_CLUSTER_URL = `https://${SECURLY_FILTER_CLUSTERS[0]}/crextn`;
const UPDATE_MANIFEST_URL =
  'https://crextnaut.securly.com/subscribers/defaultfrommanifest@securly.com/update-manifest.xml';
const DEFAULT_BROKER_ERROR_RESPONSE = 'ERROR:-1:-1:-1:-1:-1:-1';

export const clusterStatuses = {
  ERROR: -2,
  NOTFOUND: -1,
  FOUND: 1,
  AVOID_OS: 2,
  UNKNOWN_SCHOOL: 3,
} as const;

export const CATEGORY_BIT_NAMES: Record<number, string> = {
  1: 'Streaming Media / YouTube-specific',
  2: 'Educational / reference',
  3: 'Pornography',
  4: 'Drugs',
  5: 'Gambling',
  6: 'Violence / Weapons',
  7: 'Hate speech / Discrimination',
  8: 'Anonymizers / Proxy / VPN',
  9: 'Chat/Messaging',
  10: 'Web Mail',
  11: 'Gaming / Entertainment',
  12: 'Shopping / eCommerce',
  13: 'Social networking',
  14: 'News / Media',
  15: 'Sports',
  17: 'Health',
  18: 'Finance / Banking',
  19: 'Travel',
  20: 'Technology / Software',
  21: 'Arts & Entertainment',
  22: 'Self-harm / Crisis content',
  24: 'Web Mail / account portal',
  27: 'Terrorism / Extremism',
  28: 'Child Safety / IWF content',
  29: 'Profanity / Vulgarity',
  30: 'Illegal / Criminal activity',
  31: 'Educational / general information',
  32: 'Malware / Phishing',
  33: 'Peer-to-peer / Illegal downloads',
  34: 'Nudity / Partial nudity',
  35: 'Lifestyle / Personal blogs',
  37: 'Health / drugs classifier group',
  38: 'Bullying / Cyberbullying',
  39: 'Alcohol / Tobacco',
  40: 'Safe-for-work Adult',
};

export const SHARED_BIT_NAMES: Record<number, string> = {
  16: 'Shared classifier flag',
  23: 'Shared app/content flag',
  25: 'Shared web/content flag',
  26: 'Shared known-site flag',
  36: 'Non-cacheable / always re-broker',
  41: 'Unknown high-order category',
  42: 'Shared high-order classifier flag',
};

const CIVIL_CATEGORY_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/sex ?educ|education sex/, 'Sex Education'],
  [/child (abuse|safety)|\biwf\b/, 'Child Abuse'],
  [/porn/, 'Pornography'],
  [/nudit|lingerie|swimsuit|risque/, 'Nudity'],
  [/self ?harm|suicide|crisis/, 'Self-Harm'],
  [/bully/, 'Bullying'],
  [/profan|vulgar|mature language|offensive/, 'Profanity'],
  [/adult|mature/, 'Mature'],
  [/dating|personals/, 'Dating'],
  [/marijuana|cannabis|drug/, 'Drugs'],
  [/alcohol|tobacco|vap(e|ing)/, 'Alcohol & Tobacco'],
  [/gambl|casino|betting|lotter/, 'Gambling'],
  [/terror|extremi/, 'Extremism'],
  [/violen|gore/, 'Violence'],
  [/weapon|firearm|hunting/, 'Weapons'],
  [/hate|discriminat/, 'Hate Speech'],
  [/hack|nettools/, 'Hacking'],
  [
    /malware|malicious|phish|spyware|botnet|spam|crypto ?mining|unwanted program|suspicious/,
    'Malware & Phishing',
  ],
  [/newly|dynamic dns|parked|parking|expired|meaningless/, 'New & Parked Domains'],
  [/prox|anonymi|vpn|translat|avoidance/, 'Proxy & VPN'],
  [
    /peer ?to ?peer|\bp2p\b|file ?sharing|file transfer|filehosting|warez|torrent|pirac|illegal downloads?|storage/,
    'File Sharing',
  ],
  [/illegal|unethical|crime|criminal/, 'Illegal Activity'],
  [/social ?network|facebook|twitter|instagram|pinterest|tiktok|snapchat/, 'Social Media'],
  [/chat|instant messag|messaging|\bim\b|telephony|meeting/, 'Chat & Messaging'],
  [/mail/, 'Email'],
  [/forum|newsgroup|message board|blog|communit/, 'Forums & Blogs'],
  [/plagiar/, 'Plagiarism'],
  [/educat|reference|school|kids|literature|science|history/, 'Education'],
  [/stream|radio|video|youtube|music|audio/, 'Streaming Media'],
  [/\bgam(e|es|ing)\b|esports/, 'Games'],
  [/\bsports?\b/, 'Sports'],
  [/news/, 'News'],
  [/shop|auction|commerce|retail/, 'Shopping'],
  [/financ|bank|brokerage|trading|crypto ?currenc|real estate|insurance/, 'Finance'],
  [/\bai\b|artificial intelligence/, 'Artificial Intelligence'],
  [/health|medic|wellness|fitness/, 'Health'],
  [/religio|belief|folklore/, 'Religion'],
  [/govern|politic|legal|\blaw\b|military|armed forces|advocacy|abortion/, 'Government & Politics'],
  [/business|job|employment|organi[sz]ation|construction|manufactur/, 'Business'],
  [/search|portal|director/, 'Search Engines'],
  [/travel|hotel|airline/, 'Travel'],
  [/advert|\bads\b|analytics|marketing/, 'Advertising'],
  [/entertain|\barts\b|\bculture|humor|celebrit|movie/, 'Entertainment'],
  [
    /tech|computer|software|freeware|shareware|hosting|internet|web ?based|content server|content delivery|\bcdn\b|secure website|remote access|shorten|dynamic content|electronic|information|security|privacy|microsoft/,
    'Technology',
  ],
  [
    /lifestyle|society|hobby|photograph|food|restaurant|dining|vehicle|automobile|family|fashion/,
    'Lifestyle',
  ],
  [/not rated|unrated|uncategori|unknown|under review/, 'Uncategorized'],
];

function toCivilCategory(vendorName: string): string {
  const words = vendorName
    .toLowerCase()
    .replace(/[._/-]+/g, ' ')
    .trim();
  return CIVIL_CATEGORY_RULES.find(([rule]) => rule.test(words))?.[1] ?? 'Other';
}

export function toCivilCategories(vendorNames: ReadonlyArray<string | undefined>): string[] {
  const mapped = vendorNames
    .filter((name): name is string => Boolean(name?.trim()))
    .map(toCivilCategory);
  return [...new Set(mapped)];
}

export function decodeSecurlyCategoryId(categoryId: string): {
  kind: 'symbolic' | 'bitmask';
  raw: string;
  bits: number[];
  labels: string[];
} {
  if (!/^\d+$/.test(categoryId)) {
    return {
      kind: 'symbolic',
      raw: categoryId,
      bits: [],
      labels: categoryId === '-1' ? [] : [categoryId],
    };
  }
  const mask = BigInt(categoryId);
  const bits: number[] = [];
  for (let bit = 0; bit < 64; bit++) {
    if ((mask & (1n << BigInt(bit))) !== 0n) {
      bits.push(bit);
    }
  }
  return {
    kind: 'bitmask',
    raw: categoryId,
    bits,
    labels: bits.map(
      (bit) => CATEGORY_BIT_NAMES[bit] ?? SHARED_BIT_NAMES[bit] ?? `Unknown category bit ${bit}`,
    ),
  };
}

// Simple TTL caches to avoid hammering /crextn/cluster and update-manifest.xml on bulk checks
const clusterCache = new Map<string, { clusterUrl: string | null; raw: string; expiresAt: number }>();
let manifestCache: {
  apps: Array<{ appid: string; version?: string }>;
  expiresAt: number;
} | null = null;

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '',
});

function normalizeClusterUrl(raw: string): string | null {
  let text = (raw ?? '').trim();
  for (const marker of ['_disableIWF', '_updateIWF']) {
    const idx = text.lastIndexOf(marker);
    if (idx !== -1) text = text.slice(0, idx).trim();
  }
  if (text === 'unknown' || text === 'UNKNOWN_SCHOOL' || text === 'AVOID_OS') {
    return null;
  }
  if (!text) return DEFAULT_CLUSTER_URL;
  try {
    const url = new URL(text.startsWith('http') ? text : `https://${text}`);
    if (!url.hostname.endsWith('.securly.com')) return DEFAULT_CLUSTER_URL;
    url.protocol = 'https:';
    return url.toString().replace(/\/$/, '');
  } catch {
    return DEFAULT_CLUSTER_URL;
  }
}

async function fetchWithTimeout(url: string, timeoutMs = 7000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      headers: {
        'User-Agent': CHROMEOS_USER_AGENT,
      },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

export async function getCluster(useremail: string): Promise<string | null> {
  const domain = useremail.split('@').at(-1)?.trim().toLowerCase();
  if (!domain || !domain.includes('.')) {
    throw new Error('Invalid student email: missing valid school domain');
  }

  const cached = clusterCache.get(domain);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.clusterUrl;
  }

  const params = new URLSearchParams({
    domain,
    reasonCode: cached ? String(clusterStatuses.FOUND) : '',
  });
  const response = await fetchWithTimeout(
    `https://www.securly.com/crextn/cluster?${params.toString()}`,
  );
  if (!response.ok) {
    throw new Error(`Cluster endpoint returned HTTP ${response.status}`);
  }
  const raw = await response.text();
  const clusterUrl = normalizeClusterUrl(raw);
  clusterCache.set(domain, {
    clusterUrl,
    raw,
    expiresAt: Date.now() + 10 * 60 * 1000,
  });
  return clusterUrl;
}

function compareSemver(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

export async function getExtensionVersion(extensionId: string): Promise<string> {
  if (!manifestCache || manifestCache.expiresAt <= Date.now()) {
    const res = await fetchWithTimeout(UPDATE_MANIFEST_URL);
    if (!res.ok) {
      throw new Error(`Extension manifest returned HTTP ${res.status}`);
    }
    const xml = await res.text();
    const parsed = xmlParser.parse(xml) as {
      gupdate?: {
        app?:
          | Array<{ appid?: string; updatecheck?: { version?: string } }>
          | { appid?: string; updatecheck?: { version?: string } };
      };
    };
    const rawApps = parsed.gupdate?.app;
    const appList = Array.isArray(rawApps) ? rawApps : rawApps ? [rawApps] : [];
    manifestCache = {
      apps: appList.map((item) => ({
        appid: String(item.appid ?? ''),
        version: item.updatecheck?.version ? String(item.updatecheck.version) : undefined,
      })),
      expiresAt: Date.now() + 60 * 60 * 1000,
    };
  }

  const exact = manifestCache.apps.find((a) => a.appid === extensionId)?.version;
  if (exact) return exact;

  const versions = manifestCache.apps
    .map((a) => a.version)
    .filter((v): v is string => Boolean(v))
    .sort(compareSemver);
  const latest = versions.at(-1);
  if (!latest) {
    throw new Error(`No extension version found in manifest for ${extensionId}`);
  }
  return latest;
}

function getField(fields: readonly string[], index: number, fallback = '-1'): string {
  const value = fields[index];
  return value === undefined || value.length === 0 ? fallback : value;
}

function parseUnsignedBigInt(value: string): bigint | undefined {
  if (!/^\d+$/.test(value)) return undefined;
  try {
    return BigInt(value);
  } catch {
    return undefined;
  }
}

function hasBit(value: bigint | undefined, bit: number): boolean {
  return value !== undefined && (value & (1n << BigInt(bit))) !== 0n;
}

function toBrokerDecision(value: string): Exclude<BrokerDecision, 'FAILED_OPEN'> {
  switch (value) {
    case 'ALLOW':
    case 'DENY':
    case 'PAUSE':
    case 'ERROR':
    case 'SS':
    case 'YT':
    case 'GM':
      return value;
    default:
      return 'UNKNOWN';
  }
}

interface ParsedBroker {
  kind: 'standard' | 'failed_open';
  raw: string;
  decision: BrokerDecision;
  policyId: string;
  categoryId: string;
  keyword: string;
  cacheable: boolean;
}

function parseBrokerResponse(input: string | null | undefined): ParsedBroker {
  const raw = input?.trim() || DEFAULT_BROKER_ERROR_RESPONSE;
  const fields = raw.split(':');
  if (raw.startsWith('FAILED_OPEN:')) {
    return {
      kind: 'failed_open',
      raw,
      decision: 'FAILED_OPEN',
      policyId: getField(fields, 1),
      categoryId: getField(fields, 2),
      keyword: '-1',
      cacheable: false,
    };
  }
  const categoryId = getField(fields, 2);
  const categoryFlags = parseUnsignedBigInt(categoryId);
  const basegene = parseUnsignedBigInt(getField(fields, 8, ''));
  const decision = toBrokerDecision(getField(fields, 0, 'UNKNOWN'));
  const hasCategoryBit36 = hasBit(categoryFlags, 36);
  const hasBasegeneBit0 = hasBit(basegene, 0);

  return {
    kind: 'standard',
    raw,
    decision,
    policyId: getField(fields, 1),
    categoryId,
    keyword: getField(fields, 3),
    cacheable:
      decision !== 'DENY' &&
      decision !== 'PAUSE' &&
      !raw.includes('REFWL') &&
      (!raw.includes('WL_URL') || hasBasegeneBit0) &&
      !hasCategoryBit36,
  };
}

const ANSWERS: Record<Exclude<BrokerDecision, 'FAILED_OPEN'>, [FilterStatus, string]> = {
  ALLOW: ['allowed', 'Securly allows it.'],
  SS: ['allowed', 'Securly allows it with SafeSearch forced on.'],
  YT: ['allowed', 'Securly allows it with YouTube restricted.'],
  GM: ['allowed', 'Securly allows it in Google mode.'],
  DENY: ['blocked', 'Securly blocks it.'],
  PAUSE: ['warned', "Securly paused this student's browsing."],
  ERROR: ['unknown', "Securly's broker answered with an error."],
  UNKNOWN: ['unknown', "Securly doesn't recognise this school's email."],
};

export interface SecurlyCheckResult {
  status: FilterStatus;
  categories: string[];
  bitLabels: string[];
  detail: string;
  matched: string[];
  raw: SecurlyRawDetails;
}

export async function checkSecurlyFilter(input: {
  useremail: string;
  host: string;
  url: string;
  extensionId: string;
}): Promise<SecurlyCheckResult> {
  const clusterUrl = await getCluster(input.useremail);
  if (clusterUrl === null) {
    return {
      status: 'unknown',
      categories: [],
      bitLabels: [],
      detail: 'Securly did not provide a filtering cluster for this school domain.',
      matched: [],
      raw: {
        decision: 'UNKNOWN',
        clusterUrl: null,
        extensionId: input.extensionId,
        extensionVersion: null,
        policyId: '-1',
        categoryId: '-1',
        bitLabels: [],
        rawResponse: 'CLUSTER_UNAVAILABLE',
        cacheable: false,
      },
    };
  }

  const extensionVersion = await getExtensionVersion(input.extensionId);
  const params = new URLSearchParams({
    useremail: input.useremail,
    reason: 'crextn',
    host: input.host,
    url: Buffer.from(input.url, 'utf8').toString('base64'),
    msg: '',
    ver: extensionVersion,
    cu: clusterUrl,
    uf: '1',
    cf: '1',
  });

  const brokerRes = await fetchWithTimeout(`${clusterUrl}/broker?${params.toString()}`);
  if (!brokerRes.ok) {
    throw new Error(`Securly broker returned HTTP ${brokerRes.status}`);
  }
  const bodyText = await brokerRes.text();
  const parsed = parseBrokerResponse(bodyText);

  if (parsed.kind === 'failed_open') {
    return {
      status: 'unknown',
      categories: [],
      bitLabels: [],
      detail: "Securly's broker failed open, so it decided nothing.",
      matched: [],
      raw: {
        decision: 'FAILED_OPEN',
        clusterUrl,
        extensionId: input.extensionId,
        extensionVersion,
        policyId: parsed.policyId,
        categoryId: parsed.categoryId,
        bitLabels: [],
        rawResponse: parsed.raw,
        cacheable: false,
      },
    };
  }

  const decision = parsed.decision as Exclude<BrokerDecision, 'FAILED_OPEN'>;
  const [status, detail] = ANSWERS[decision];
  const decoded = decodeSecurlyCategoryId(parsed.categoryId);
  const categories = toCivilCategories(
    decoded.bits.map((bit) => CATEGORY_BIT_NAMES[bit]),
  );
  const keyword = parsed.keyword === '-1' ? undefined : parsed.keyword;

  return {
    status,
    categories,
    bitLabels: decoded.labels,
    detail,
    matched: keyword ? [keyword] : [],
    raw: {
      decision,
      clusterUrl,
      extensionId: input.extensionId,
      extensionVersion,
      policyId: parsed.policyId,
      categoryId: parsed.categoryId,
      bitLabels: decoded.labels,
      rawResponse: parsed.raw,
      cacheable: parsed.cacheable,
    },
  };
}
