export type FilterStatus = 'allowed' | 'blocked' | 'warned' | 'unknown';

export type LinkBucket =
  | 'game'
  | 'proxy'
  | 'movie'
  | 'ai'
  | 'social'
  | 'music'
  | 'education'
  | 'coding'
  | 'shopping'
  | 'news'
  | 'sports'
  | 'finance'
  | 'cloud'
  | 'reading'
  | 'adult'
  | 'other';

export type BrokerDecision =
  | 'ALLOW'
  | 'DENY'
  | 'PAUSE'
  | 'ERROR'
  | 'SS'
  | 'YT'
  | 'GM'
  | 'FAILED_OPEN'
  | 'UNKNOWN';

export interface SecurlyRawDetails {
  decision: BrokerDecision;
  clusterUrl: string | null;
  extensionId: string;
  extensionVersion: string | null;
  policyId: string;
  categoryId: string;
  bitLabels: string[];
  rawResponse: string;
  cacheable: boolean;
}

export interface CheckedLinkResult {
  id: string;
  input: string;
  url: string;
  host: string;
  label: string;
  status: FilterStatus;
  bucket: LinkBucket;
  bucketReason: string;
  securlyCategories: string[];
  detail: string;
  matched: string[];
  raw: SecurlyRawDetails;
  checkedAt: string;
  error?: string;
}

export interface ExtractedLinkItem {
  url: string;
  host: string;
  label: string;
  initialBucket: LinkBucket;
  bucketReason: string;
  sourceKind: 'hyperlink' | 'plaintext';
}

export interface ExtractedDocTab {
  id: string;
  index: number;
  title: string;
  tabUrl: string;
  linksCount: number;
  urls: string[];
  extractedText: string;
}

export interface ExtractResponse {
  title: string;
  sourceType: 'google_doc' | 'google_sheet' | 'website';
  sourceUrl: string;
  resolvedFetchUrl: string;
  pagesScanned?: number;
  totalFound: number;
  links: ExtractedLinkItem[];
  extractedText: string;
  tabs?: ExtractedDocTab[];
}

export interface CheckBatchRequest {
  links: Array<{
    url: string;
    label?: string;
  }>;
  useremail?: string;
  extensionId?: string;
}

export interface CheckBatchResponse {
  useremail: string;
  extensionId: string;
  results: CheckedLinkResult[];
}

export interface DiscoveredProxyItem {
  url: string;
  host: string;
  service: string;
  label: string;
  source: string;
}

export interface FindProxiesResponse {
  query: string;
  sourcesChecked: string[];
  totalFound: number;
  links: DiscoveredProxyItem[];
}

export type LiveSearchFocus = 'all' | 'games' | 'proxies';

export type ResultsSortOption =
  | 'default'
  | 'status_allowed_first'
  | 'status_blocked_first'
  | 'securly_category_asc'
  | 'securly_category_desc'
  | 'securly_decision_asc'
  | 'securly_decision_desc'
  | 'categorized_first'
  | 'uncategorized_first'
  | 'policy_asc'
  | 'bucket_asc'
  | 'host_asc'
  | 'host_desc';

export type LiveSecurlyStatusFilter = 'unblocked' | 'all' | 'blocked' | 'unknown';

export interface LiveSearchRequest {
  query?: string;
  focus?: LiveSearchFocus;
  provider?: HostProviderFilter;
  providers?: HostProviderFilter[];
  githubIoOnly?: boolean;
  showBlocked?: boolean;
  page?: number;
  excludeHosts?: string[];
  excludeUrls?: string[];
  useremail?: string;
  extensionId?: string;
}

export interface LiveSearchResponse {
  query: string;
  focus: LiveSearchFocus;
  provider: HostProviderFilter;
  providers: HostProviderFilter[];
  githubIoOnly: boolean;
  page: number;
  results: CheckedLinkResult[];
  scannedCount: number;
  filteredOutCount: number;
  shutDownFilteredCount: number;
  lowSubstanceFilteredCount: number;
  checkedHosts: string[];
  checkedUrls: string[];
  sourcesChecked: string[];
  useremail: string;
  extensionId: string;
}

export type WorkspaceMode = 'bulk' | 'extractor' | 'liveSearch' | 'sources' | 'proxy';

export type ProxyTransportKind = 'libcurl' | 'epoxy';

export type ProxySearchEngine = 'duckduckgo' | 'google' | 'startpage' | 'bing';

export type SecretSubTab =
  | 'browser'
  | 'obsidian'
  | 'monochrome'
  | 'github'
  | 'builder'
  | 'deploy'
  | 'html';

export type BuiltInSourceId =
  | 'dogeub'
  | 'invisiproxy'
  | 'interstellar'
  | 'metallic'
  | 'obsidian'
  | 'shuttle'
  | 'gust';

export type SourceId = BuiltInSourceId | (string & {});

export interface SourceDefinition {
  id: SourceId;
  name: string;
  repoUrl: string;
  tagline: string;
  description: string;
  origin?: 'builtin' | 'local' | 'live';
  defaultBucket?: 'proxy' | 'game';
  owner?: string;
  repo?: string;
  isPublished?: boolean;
}

export interface CustomSourceInput {
  id?: string;
  name: string;
  repoUrl: string;
  tagline?: string;
  description?: string;
  defaultBucket?: 'proxy' | 'game';
}

export type HostProviderFilter =
  | 'all'
  | 'github_io'
  | 'vercel'
  | 'pages_dev'
  | 'netlify'
  | 'render'
  | 'wasmer'
  | 'gitlab_io'
  | 'jsdelivr'
  | 'jsdelivr_cdn'
  | 'jsdelivr_fastly'
  | 'jsdelivr_gcore'
  | 'jsdelivr_testingcf'
  | 'jsdelivr_originfastly'
  | 'jsdelivr_quantil'
  | 'jsdelivr_bcdn'
  | 'free_hosts'
  | 'custom';

export interface SourceSearchRequest {
  sourceId: SourceId;
  customSource?: CustomSourceInput;
  query?: string;
  provider?: HostProviderFilter;
  providers?: HostProviderFilter[];
  identicalCodeOnly?: boolean;
  page?: number;
  excludeHosts?: string[];
  excludeUrls?: string[];
  useremail?: string;
  extensionId?: string;
}

export interface SourceSearchResponse {
  source: SourceDefinition;
  query: string;
  provider: HostProviderFilter;
  providers: HostProviderFilter[];
  identicalCodeOnly: boolean;
  fingerprintSourceUrl: string | null;
  fingerprintSignalsCount: number;
  identicalMatchesCount: number;
  searchStage: 'source_page' | 'web_fallback' | 'web_search';
  sourcePageCheckedCount: number;
  sourcePageMatchesCount: number;
  page: number;
  results: CheckedLinkResult[];
  scannedCount: number;
  filteredOutCount: number;
  shutDownFilteredCount: number;
  rejectedMismatchCount: number;
  githubMatchesCount: number;
  webMatchesCount: number;
  checkedHosts: string[];
  checkedUrls: string[];
  sourcesChecked: string[];
  useremail: string;
  extensionId: string;
}

export interface GitHubAccountRepoSummary {
  fullName: string;
  name: string;
  repoUrl: string;
  linksCount: number;
  unblockedCount: number;
}

export interface GitHubAccountScanResponse {
  account: string;
  accountUrl: string;
  totalReposFound: number;
  reposScanned: number;
  totalLinks: number;
  unblockedCount: number;
  blockedCount: number;
  reposSummary: GitHubAccountRepoSummary[];
  results: CheckedLinkResult[];
  useremail: string;
  extensionId: string;
}

export interface DiscordChannelSummary {
  channelName: string;
  linksCount: number;
  unblockedCount: number;
}

export interface DiscordServerScanResponse {
  discordUrl: string;
  inviteCode?: string;
  guildId?: string;
  guildName: string;
  guildDescription?: string | null;
  guildIconUrl?: string | null;
  memberCount?: number | null;
  usedToken: boolean;
  scanMode: 'token_api' | 'public_discovery';
  channelsScanned: number;
  messagesScanned: number;
  totalLinks: number;
  unblockedCount: number;
  blockedCount: number;
  channelsSummary: DiscordChannelSummary[];
  results: CheckedLinkResult[];
  note?: string | null;
  useremail: string;
  extensionId: string;
}

export interface ObsidianGame {
  id: string;
  title: string;
  developer: string;
  description: string;
  type: 'HTML' | 'Flash' | 'Emulation' | string;
  tags: string[];
  version?: string;
  internalVersion?: string;
  path?: string;
  emulator?: string;
  rom?: string;
  dateAdded?: string;
  coverUrl: string;
  launchUrl: string;
  storePageUrl: string;
}

export interface ObsidianCatalogResponse {
  games: ObsidianGame[];
  carouselIds: string[];
  featuredIds: string[];
  total: number;
  fetchedAt: string;
  sourceUrl: string;
}

export interface MonochromeArtistRef {
  id: string;
  name: string;
  avatar?: string | null;
}

export interface MonochromeTrack {
  id: string;
  provider: 'saavn' | 'audius' | 'hifi' | 'deezer';
  title: string;
  artistName: string;
  artists: MonochromeArtistRef[];
  albumId?: string;
  albumTitle: string;
  coverUrl: string;
  duration: number;
  qualityLabel: string;
  explicit?: boolean;
  genre?: string;
  releaseDate?: string;
  streamUrl: string;
  downloadUrl?: string;
  previewOnly?: boolean;
}

export interface MonochromeAlbum {
  id: string;
  provider: 'saavn' | 'audius' | 'hifi' | 'deezer';
  title: string;
  artistName: string;
  coverUrl: string;
  trackCount?: number;
  releaseDate?: string;
}

export interface MonochromeArtist {
  id: string;
  provider: 'saavn' | 'audius' | 'hifi' | 'deezer';
  name: string;
  avatarUrl: string;
  followers?: number;
  bio?: string;
}

export interface MonochromeSearchResponse {
  query: string;
  providerMode: string;
  tracks: MonochromeTrack[];
  albums: MonochromeAlbum[];
  artists: MonochromeArtist[];
}

export interface MonochromeLyricsResponse {
  trackName: string;
  artistName: string;
  plainLyrics: string | null;
  syncedLyrics: string | null;
  instrumental: boolean;
}
