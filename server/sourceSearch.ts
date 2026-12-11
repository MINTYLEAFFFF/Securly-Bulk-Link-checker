import * as cheerio from 'cheerio';
import type {
  BuiltInSourceId,
  CheckedLinkResult,
  CustomSourceInput,
  HostProviderFilter,
  SourceDefinition,
  SourceId,
  SourceSearchResponse,
} from '../src/types.ts';
import {
  JSDELIVR_MIRROR_HOSTS,
  detectHostProviderLabel,
  getSelectedSearchDomains,
  hasJsDelivrProvider,
  isJsDelivrHost,
  isValidHostProviderFilter,
  matchesHostProviders,
  normalizeHostProviderList,
} from '../src/constants/providers.ts';
import { parseGitHubRepoUrl } from '../src/utils/githubSource.ts';
import { categorizeLink } from './categorizer.ts';
import {
  compareHtmlToFingerprint,
  resolveOriginalSourceFingerprint,
  type OriginalCodeFingerprint,
} from './codeFingerprint.ts';
import { assertSafePublicUrl } from './extractor.ts';
import {
  DEFAULT_EXTENSION_ID,
  DEFAULT_SECURLY_EMAIL,
  checkSecurlyFilter,
} from './securly.ts';

export { isValidHostProviderFilter, normalizeHostProviderList };

const FETCH_TIMEOUT_MS = 6500;
const PROBE_TIMEOUT_MS = 4800;
const MAX_HTML_BYTES = 1_100_000;
const MAX_PROBE_BYTES = 350_000;
const MAX_REDIRECTS = 5;
const CONCURRENCY = 16;
const TARGET_RESULTS = 12;
const MAX_CANDIDATES_PER_ROUND = 128;
const MAX_GITHUB_BATCH = 54;
const MAX_WEB_BATCH = 74;
const MAX_WEB_HUBS_PER_ROUND = 4;
const TOTAL_TIME_BUDGET_MS = 25000;

type DiscoveryOrigin = 'source_page' | 'github_official' | 'web_search';

interface SourceConfig {
  definition: SourceDefinition;
  githubRepos: string[];
  officialMirrors: Array<{ url: string; label: string; detail: string }>;
  githubSearchQueries: string[];
  webQueries: string[];
  ddgQueries: string[];
  urlscanQueries: string[];
  gitlabQueries: string[];
  hfQueries: string[];
  providerSearchToken: string;
  defaultBucket: 'proxy' | 'game';
  categoryKeywords: string;
  verifyHtml: (html: string, finalUrl: string) => boolean;
}

const EXCLUDED_SOURCE_HOSTS = new Set([
  'github.com',
  'www.github.com',
  'gist.github.com',
  'raw.githubusercontent.com',
  'discord.com',
  'discord.gg',
  'youtube.com',
  'www.youtube.com',
  'youtu.be',
  'example.com',
  'www.example.com',
  'localhost',
  '127.0.0.1',
  'bing.com',
  'www.bing.com',
  'google.com',
  'www.google.com',
  'docs.google.com',
  'drive.google.com',
  'sites.google.com',
  'duckduckgo.com',
  'html.duckduckgo.com',
  'search.yahoo.com',
  'urlscan.io',
  'x.com',
  'twitter.com',
  'reddit.com',
  'www.reddit.com',
  'ko-fi.com',
  'hysenlabs.com',
  'ugswebhub.com',
  'html.cafe',
  'blink.new',
  'cdn.jsdelivr.net',
  'unpkg.com',
  'cdnjs.cloudflare.com',
  'en.wikipedia.org',
  'en.m.wikipedia.org',
  'wikipedia.org',
  'softono.com',
  'softpedia.com',
  'softwaretestinghelp.com',
  'www.softwaretestinghelp.com',
  'portswigger.net',
  'metallic.com',
  'www.metallic.com',
  'metallic.io',
  'account.metallic.io',
  'metallica.com',
  'www.metallica.com',
  'opensourceprojects.dev',
  'github.blog',
  'npm.io',
  'npmjs.com',
  'www.npmjs.com',
  'shuttle.dev',
  'www.shuttle.dev',
  'docs.shuttle.dev',
  'shuttle.com',
  'www.shuttle.com',
  'supershuttle.com',
  'www.supershuttle.com',
  'ecoshuttle.com',
  'www.ecoshuttle.com',
  'doge.gov',
  'www.doge.gov',
  'coinmarketcap.com',
  'usatoday.com',
  'www.usatoday.com',
  'thehill.com',
  'interstellar.com',
  'studiobinder.com',
  'www.studiobinder.com',
  'nofilmschool.com',
  'www.nofilmschool.com',
  'screenrant.com',
  'www.screenrant.com',
  'collider.com',
  'www.collider.com',
  'variety.com',
  'www.variety.com',
  'ign.com',
  'www.ign.com',
  'polygon.com',
  'www.polygon.com',
  'obsidian.md',
  'community.obsidian.md',
  'obsidian.net',
  'www.obsidian.net',
  'gust.com',
  'www.gust.com',
  'gusto.com',
  'www.gusto.com',
  'nautil.us',
  'nautilus.com',
  'www.nautilus.com',
  'imdb.com',
  'www.imdb.com',
  'rottentomatoes.com',
  'www.rottentomatoes.com',
  'merriam-webster.com',
  'www.merriam-webster.com',
  'ebay.com',
  'www.ebay.com',
  'microsoft.com',
  'www.microsoft.com',
  'techcommunity.microsoft.com',
  'support.microsoft.com',
  'mayoclinic.org',
  'www.mayoclinic.org',
  'connect.mayoclinic.org',
  'newsnetwork.mayoclinic.org',
  'yelp.com',
  'www.yelp.com',
  'tripadvisor.com',
  'www.tripadvisor.com',
  'britannica.com',
  'www.britannica.com',
  'openprocessing.org',
  'chess.com',
  'www.chess.com',
  'linktr.ee',
  'linktree.com',
  'rentry.co',
  'rentry.org',
  'pastebin.com',
  'beacons.ai',
  'bio.link',
  'datagrail.io',
  'api.consentjs.datagrail.io',
  'w3.org',
  'www.w3.org',
  'schema.org',
  'ogp.me',
  'tiktok.com',
  'www.tiktok.com',
  'instagram.com',
  'www.instagram.com',
  'facebook.com',
  'www.facebook.com',
  'gitea.com',
  'gitlab.com',
  'medium.com',
  'www.medium.com',
  'dev.to',
  'stackoverflow.com',
  'quora.com',
  'jsdelivr.com',
  'www.jsdelivr.com',
  'cdn.jsdelivr.net',
  'unpkg.com',
  'www.unpkg.com',
  'cdnjs.com',
  'www.cdnjs.com',
  'esm.sh',
  'skypack.dev',
]);

const HUB_CRAWL_HOST_RE =
  /(?:^|\.)(?:linktr\.ee|sites\.google\.com|docs\.google\.com|rentry\.co|rentry\.org|pastebin\.com|beacons\.ai|bio\.link|carrd\.co)$/i;

const HUB_SKIP_CRAWL_HOST_RE =
  /(?:youtube\.com|youtu\.be|wikipedia\.org|reddit\.com|twitter\.com|x\.com|tiktok\.com|instagram\.com|facebook\.com|github\.com|githubusercontent\.com|softwaretestinghelp\.com|softono\.com|softpedia\.com|imdb\.com|amazon\.|ebay\.com|mayoclinic\.org|yelp\.com|tripadvisor\.com|studiobinder\.com|nofilmschool\.com|rottentomatoes\.com)/i;

const STATIC_ASSET_EXT_RE = /\.(?:svg|png|jpg|jpeg|webp|gif|ico|woff2?|ttf|css|json|xml|pdf|zip|map|mp4|mp3)(?:$|\?)/i;

const DEAD_DEPLOYMENT_RE =
  /(DEPLOYMENT_NOT_FOUND|deployment could not be found|there isn't a github pages site here|repository has been disabled|account has been suspended|domain has expired|404:\s*NOT_FOUND|this deployment cannot be found|service suspended|522:\s*Connection timed out|523:\s*Origin is unreachable|this domain may be for sale|assets\.abovedomains\.com|domain is for sale|buy this domain|sedoparking|hugedomains|not acceptable!.*mod_security|hugging face – the ai community building the future.*space is sleeping|your space is paused|render\.com.*service has been suspended|this site can't be reached|bad gateway|error 1016|origin dns error)/i;

const UNBUILT_SOURCE_RE = /(?:^|\/)src\/[^?#"'`\s]+\.(?:jsx|tsx|ts|svelte)(?:$|\?|#)/i;
const UNBUILT_SVELTEKIT_RE = /%sveltekit\.(?:head|body)%/i;
const NON_APP_TITLE_RE =
  /<title>[^<]*(Salyte|404|Not Found|Just a moment|Attention Required|522|523|502 Bad Gateway|Not Acceptable|Access Denied|Space Sleeping|Suspended)[^<]*<\/title>/i;

const DOGEUB_POSITIVE_SIGNATURE_RE =
  /(G-HWLK0PZVBM|G-6YEQ7Q0XRC|BuigefS6|m6QoAS-H|B5Qt9EMX|vendor-modules|interdoge\.cfd|__mirrorBooted|edu-static-5|v5-static-5|Doge Unblocker|DogeUB|Dogeub Proxy|surfdoge|dogesurf)/i;

const ARTICLE_OR_MOVIE_NOISE_RE =
  /\b(ending explained|plot summary|christopher nolan|matthew mcconaughey|anne hathaway|box office|movie review|film analysis|screenplay|cinematography|soundtrack review|airport shuttle|limo service|charter bus|hotel transfer|diecast model|pre-engineered metal|heavy metal band|metallica)\b/i;

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;|&apos;/gi, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function inspectCommonHtml(html: string) {
  const $ = cheerio.load(html);
  const extScripts = $('script[src]')
    .toArray()
    .map((el) => ($(el).attr('src') || '').trim())
    .filter((src) => src.length > 0);
  const hasUnbuiltSrc = extScripts.some((src) => UNBUILT_SOURCE_RE.test(src));
  const hasUnbuiltSvelteKit = UNBUILT_SVELTEKIT_RE.test(html);
  const hasJekyllMeta =
    /<meta[^>]+name=["']generator["'][^>]+content=["'][^"']*Jekyll/i.test(html);
  const hasBlogGenerator =
    /<meta[^>]+name=["']generator["'][^>]+content=["'][^"']*(?:WordPress|Ghost|Hugo|Webflow|Blogger|Squarespace)/i.test(
      html,
    );
  const stylesheetCount = $('link[rel="stylesheet"]').length;
  const nonTrackingScriptCount = extScripts.filter(
    (src) => !/googletagmanager\.com|google-analytics\.com|plausible\.io|adsbygoogle/i.test(src),
  ).length;
  const localAppScriptCount = extScripts.filter(
    (src) =>
      !/^https?:\/\/(?:cdn\.tailwindcss\.com|unpkg\.com|cdn\.jsdelivr\.net|code\.jquery\.com|googletagmanager\.com|google-analytics\.com|plausible\.io|pagead2\.googlesyndication\.com|arc\.io)/i.test(
        src,
      ),
  ).length;
  const hasBuiltViteOrSvelte =
    ($('#root, #app').length > 0 || /\/_app\/immutable\//i.test(html)) &&
    (stylesheetCount >= 1 || /<style\b/i.test(html)) &&
    (nonTrackingScriptCount >= 1 || /type=["']module["']/i.test(html));
  const titleText = decodeHtmlEntities($('title').first().text() || '');
  const metaDesc = decodeHtmlEntities(
    $('meta[name="description"], meta[property="og:description"]').first().attr('content') || '',
  );

  return {
    $,
    extScripts,
    hasUnbuiltSrc,
    hasUnbuiltSvelteKit,
    hasJekyllMeta,
    hasBlogGenerator,
    stylesheetCount,
    nonTrackingScriptCount,
    localAppScriptCount,
    hasBuiltViteOrSvelte,
    titleText,
    metaDesc,
  };
}

function isAuthenticDogeUbHtml(html: string, finalUrl: string): boolean {
  if (!/<(?:html|body|head|div|script)/i.test(html)) return false;
  if (NON_APP_TITLE_RE.test(html)) return false;

  const info = inspectCommonHtml(html);
  if (info.hasUnbuiltSrc || info.hasBlogGenerator) return false;
  if (info.hasJekyllMeta && info.$('#root').length === 0) return false;
  if (ARTICLE_OR_MOVIE_NOISE_RE.test(`${info.titleText} ${info.metaDesc}`)) return false;

  if (
    /^https?:\/\/(?:[a-z0-9-]+\.)*surfdoge\.pro\b/i.test(finalUrl) &&
    /<script/i.test(html)
  ) {
    return true;
  }

  if (
    /(?:storage\.googleapis\.com\/dogeub|storage\.googleapis\.com\/educationate)/i.test(finalUrl) &&
    /location\.replace\(['"]\.\/course/i.test(html)
  ) {
    return true;
  }

  if (/(?:edu-static-5|v5-static-5)/i.test(info.titleText) && /<script/i.test(html)) {
    return true;
  }

  const hasDogeGridStyle = /background-size:\s*24px\s+24px/i.test(html);
  const hasDogeTitleOrMeta =
    /(?:Doge Unblocker|DogeUB|Dogeub Proxy|SurfDoge|Dovin)/i.test(info.titleText) ||
    /<meta[^>]+(?:name|property)=["'](?:title|og:title)["'][^>]+content=["'][^"']*(?:Doge Unblocker|DogeUB|SurfDoge)/i.test(
      html,
    );
  const hasDogeRuntimeScripts =
    /(?:leaveConfirmation\.js|uv\.bundle|uv\.config|scramjet|__uv|mobile\.js|loader\.js|vendor-modules|__mirrorBooted)/i.test(
      html,
    ) || info.localAppScriptCount >= 1;

  const looksLikeMarketingBlog =
    /cdn\.tailwindcss\.com/i.test(html) &&
    info.localAppScriptCount === 0 &&
    !info.hasBuiltViteOrSvelte &&
    !/__mirrorBooted|edu-static-5|v5-static-5/i.test(html);
  if (looksLikeMarketingBlog) return false;

  if (DOGEUB_POSITIVE_SIGNATURE_RE.test(html)) {
    return (
      info.hasBuiltViteOrSvelte ||
      /__mirrorBooted/i.test(html) ||
      (hasDogeTitleOrMeta &&
        !info.hasJekyllMeta &&
        hasDogeRuntimeScripts &&
        (info.stylesheetCount >= 1 || /<style\b/i.test(html)))
    );
  }

  return info.hasBuiltViteOrSvelte && hasDogeGridStyle;
}

function isAuthenticInvisiProxyHtml(html: string, finalUrl: string): boolean {
  if (!/<(?:html|body|head|div|script)/i.test(html)) return false;
  if (NON_APP_TITLE_RE.test(html)) return false;

  const info = inspectCommonHtml(html);
  if (info.hasUnbuiltSrc || info.hasJekyllMeta || info.hasBlogGenerator) return false;
  if (/review|download for free|alternative|softono|burp/i.test(info.titleText)) return false;

  const isOfficial = /^https?:\/\/(?:[a-z0-9-]+\.)*invisiproxy\.com\b/i.test(finalUrl);
  const hasAppSig =
    isOfficial ||
    /(InvisiProxy LTS|Holy Unblocker|QuiteAFancyEmerald|invisiproxy\.com|holyub)/i.test(html) ||
    (/data-hk=/i.test(html) && /(?:invisiproxy|scramjet|ultraviolet|bare-mux)/i.test(html));
  if (!hasAppSig) return false;

  return isOfficial || info.localAppScriptCount >= 1 || info.hasBuiltViteOrSvelte;
}

function isAuthenticInterstellarHtml(html: string): boolean {
  if (!/<(?:html|body|head|div|script)/i.test(html)) return false;
  if (NON_APP_TITLE_RE.test(html)) return false;

  const info = inspectCommonHtml(html);
  if (info.hasUnbuiltSrc || info.hasJekyllMeta || info.hasBlogGenerator) return false;
  if (ARTICLE_OR_MOVIE_NOISE_RE.test(`${info.titleText} ${info.metaDesc}`)) return false;

  // Require real Interstellar proxy/game codebase markers — never match generic movie blogs with the word "search"
  const hasCodebaseSig =
    /(InterstellarShift|\/bind-storage\/|gointerstellar|UseInterstellar|Interstellar Official|Interstellar V[2345]|\/assets\/js\/(?:h|home|go|cloaker|galaxy|settings)\.js|\/assets\/mathematics\/)/i.test(
      html,
    );
  const hasTitlePlusProxyEngine =
    /Interstellar/i.test(info.titleText) &&
    /(?:uv\.bundle\.js|uv\.config\.js|__uv\$config|scramjet|bare-mux|epoxy|ultraviolet|sw\.js.*proxy|register-sw\.js)/i.test(
      html,
    );

  if (!hasCodebaseSig && !hasTitlePlusProxyEngine) return false;

  return info.localAppScriptCount >= 1 || info.hasBuiltViteOrSvelte || /<script\b/i.test(html);
}

function isAuthenticMetallicHtml(html: string, finalUrl: string): boolean {
  if (!/<(?:html|body|head|div|script)/i.test(html)) return false;
  if (NON_APP_TITLE_RE.test(html)) return false;

  const info = inspectCommonHtml(html);
  if (info.hasUnbuiltSrc || info.hasUnbuiltSvelteKit || info.hasJekyllMeta || info.hasBlogGenerator) {
    return false;
  }
  if (ARTICLE_OR_MOVIE_NOISE_RE.test(`${info.titleText} ${info.metaDesc}`)) return false;

  const isOfficial = /metallic\.eu\.org/i.test(finalUrl);
  const hasSpecificAppSig =
    isOfficial ||
    /(Built for speed and customization|cognetwork|Metallic-Web|\/_app\/immutable\/.*metallic)/i.test(
      html,
    ) ||
    (/<meta[^>]+property=["']og:title["'][^>]+content=["']Metallic["']/i.test(html) &&
      /(?:\/_app\/immutable\/|ultraviolet|scramjet|uv\.bundle|proxy)/i.test(html));
  if (!hasSpecificAppSig) return false;

  return /\/_app\/immutable\//i.test(html) || info.localAppScriptCount >= 1;
}

function isAuthenticObsidianHtml(html: string, finalUrl: string): boolean {
  if (!/<(?:html|body|head|div|script)/i.test(html)) return false;
  if (NON_APP_TITLE_RE.test(html)) return false;

  const info = inspectCommonHtml(html);
  if (info.hasUnbuiltSrc || info.hasUnbuiltSvelteKit || info.hasJekyllMeta || info.hasBlogGenerator) {
    return false;
  }
  if (/vault|markdown|obsidian publish|note-taking|twitter2obsidian|onyx software/i.test(`${info.titleText} ${info.metaDesc}`)) {
    return false;
  }

  const isOfficial = /playobsidian\.com/i.test(finalUrl);
  const hasSpecificAppSig =
    isOfficial ||
    /(Full web ports,\s*preserved Flash titles|playobsidian|titaniumnetwork-dev\/Obsidian)/i.test(
      html,
    ) ||
    (/<meta[^>]+property=["']og:title["'][^>]+content=["']Obsidian["']/i.test(html) &&
      /(?:\/_app\/immutable\/|flash|ruffle|emulator|unblocked)/i.test(html));
  if (!hasSpecificAppSig) return false;

  return /\/_app\/immutable\//i.test(html) || info.localAppScriptCount >= 1;
}

function isAuthenticShuttleHtml(html: string, finalUrl: string): boolean {
  if (!/<(?:html|body|head|div|script)/i.test(html)) return false;
  if (NON_APP_TITLE_RE.test(html)) return false;

  const info = inspectCommonHtml(html);
  if (info.hasUnbuiltSrc || info.hasJekyllMeta || info.hasBlogGenerator) return false;
  if (ARTICLE_OR_MOVIE_NOISE_RE.test(`${info.titleText} ${info.metaDesc}`)) return false;

  const isOfficial = /shuttleproxy\.com|shuttlemath\.com/i.test(finalUrl);
  const hasSpecificAppSig =
    isOfficial ||
    /(Shuttle\s+Proxy|Shuttle\s+V[234]|shuttlenetwork|shuttleproxy|shuttlemath\.com|data-domain-type=["']proxy["']|\/shuttle-bg)/i.test(
      html,
    ) ||
    (/Shuttle/i.test(info.titleText) && /(?:uv\.bundle|uv\.config|__uv\$config|scramjet|bare-mux)/i.test(html));
  if (!hasSpecificAppSig) return false;

  return info.localAppScriptCount >= 1 || info.hasBuiltViteOrSvelte;
}

function isAuthenticGustHtml(html: string): boolean {
  if (!/<(?:html|body|head|div|script)/i.test(html)) return false;
  if (NON_APP_TITLE_RE.test(html)) return false;

  const info = inspectCommonHtml(html);
  if (info.hasUnbuiltSrc || info.hasJekyllMeta || info.hasBlogGenerator) return false;

  const hasSig = /(rewriteLocationRefs|window\.acorn\.walk|Nautilus\s+Labs|nautilus-os)/i.test(
    html,
  );
  if (!hasSig) return false;

  return /<script\b/i.test(html);
}

const SOURCE_CONFIGS: Record<SourceId, SourceConfig> = {
  dogeub: {
    definition: {
      id: 'dogeub',
      name: 'DogeUB',
      repoUrl: 'https://github.com/xorynix/dogeub',
      tagline: 'xorynix/dogeub · Official Mirrors, Forks & Whole-Web Clones',
      description:
        'Pulls direct instances from xorynix/dogeub forks and official mirrors, plus whole-web fingerprint scans for identical DogeUB sites across Vercel, Pages, Netlify, and custom domains.',
    },
    githubRepos: ['xorynix/dogeub'],
    officialMirrors: [
      {
        url: 'https://dogeub.wasmer.app',
        label: 'DogeUB v5 (Official Wasmer Mirror)',
        detail: 'DogeUB Official Mirror',
      },
      {
        url: 'https://dogeub.storage.googleapis.com/course',
        label: 'DogeUB v5 (Official GCS Mirror)',
        detail: 'DogeUB Official Mirror',
      },
      {
        url: 'https://storage.googleapis.com/dogeub/index.html',
        label: 'DogeUB v5 (Official Cloud Storage)',
        detail: 'DogeUB Official Mirror',
      },
      {
        url: 'https://surfdoge.pro',
        label: 'SurfDoge (Official DogeUB Domain)',
        detail: 'DogeUB Official Domain',
      },
      {
        url: 'https://dogesurf.app',
        label: 'DogeSurf (Official DogeUB Domain)',
        detail: 'DogeUB Official Domain',
      },
    ],
    githubSearchQueries: [
      'dogeub fork:true',
      '"Doge Unblocker" fork:true',
      'dogeub in:name,description,readme',
      'dogeub github.io OR vercel.app OR pages.dev OR netlify.app',
    ],
    webQueries: [
      '"dogeub" mirror',
      '"dogeub" proxy',
      '"edu-static-5" dogeub',
      '"v5-static-5" dogeub',
      'doge unblocker links',
      'dogeub proxy links',
      'surfdoge doge unblocker',
      'site:linktr.ee doge unblocker',
    ],
    ddgQueries: [
      'doge unblocker links',
      'dogeub proxy links',
      '"doge unblocker" mirror links',
      'site:sites.google.com doge unblocker',
    ],
    urlscanQueries: [
      'page.title:"edu-static" OR page.title:"v5-static"',
      'page.title:"DogeUB" OR page.title:"SurfDoge" OR page.title:"Dovin"',
      'page.title:"Doge Unblocker"',
      'page.url:"dogeub"',
    ],
    gitlabQueries: ['dogeub', 'doge unblocker'],
    hfQueries: ['dogeub'],
    providerSearchToken: '"dogeub" OR "Doge Unblocker"',
    defaultBucket: 'proxy',
    categoryKeywords: 'proxy dogeub unblocker',
    verifyHtml: (html, finalUrl) => isAuthenticDogeUbHtml(html, finalUrl),
  },
  invisiproxy: {
    definition: {
      id: 'invisiproxy',
      name: 'InvisiProxy LTS',
      repoUrl: 'https://github.com/InvisiProxy/InvisiProxyLTS',
      tagline: 'InvisiProxy/InvisiProxyLTS · Forks & Whole-Web Clones',
      description:
        'Pulls deployments from InvisiProxy/InvisiProxyLTS forks and official endpoints, plus whole-web scans for identical InvisiProxy sites across free hosts and custom domains.',
    },
    githubRepos: ['InvisiProxy/InvisiProxyLTS'],
    officialMirrors: [
      {
        url: 'https://invisiproxy.com',
        label: 'InvisiProxy LTS (Official Domain)',
        detail: 'InvisiProxy Official',
      },
    ],
    githubSearchQueries: [
      'InvisiProxyLTS fork:true',
      '"InvisiProxy" proxy fork:true',
      'InvisiProxy in:name,description,readme',
    ],
    webQueries: [
      '"invisiproxy" proxy',
      'invisiproxy links',
      'invisiproxy scramjet',
      '"Holy Unblocker" LTS proxy',
      'site:vercel.app invisiproxy',
      'site:pages.dev invisiproxy',
    ],
    ddgQueries: [
      'invisiproxy links',
      '"invisiproxy" mirror',
      '"holy unblocker" invisiproxy',
    ],
    urlscanQueries: [
      'page.title:"InvisiProxy"',
      'page.title:"Holy Unblocker"',
      'page.url:"invisiproxy"',
    ],
    gitlabQueries: ['invisiproxy'],
    hfQueries: ['invisiproxy'],
    providerSearchToken: '"InvisiProxy" OR "Holy Unblocker"',
    defaultBucket: 'proxy',
    categoryKeywords: 'proxy invisiproxy holy unblocker',
    verifyHtml: (html, finalUrl) => isAuthenticInvisiProxyHtml(html, finalUrl),
  },
  interstellar: {
    definition: {
      id: 'interstellar',
      name: 'Interstellar',
      repoUrl: 'https://github.com/UseInterstellar/Interstellar',
      tagline: 'UseInterstellar/Interstellar · Forks & Whole-Web Clones',
      description:
        'Pulls deployments from UseInterstellar/Interstellar forks and mirrors, plus whole-web fingerprint scans for identical Interstellar proxy links outside GitHub.',
    },
    githubRepos: ['UseInterstellar/Interstellar'],
    officialMirrors: [
      {
        url: 'https://gointerstellar.app',
        label: 'Interstellar (Official Domain)',
        detail: 'Interstellar Official',
      },
      {
        url: 'https://interstellar.sevecom.com',
        label: 'Interstellar (Community Mirror)',
        detail: 'Interstellar Mirror',
      },
    ],
    githubSearchQueries: [
      'Interstellar UseInterstellar fork:true',
      '"Interstellar" "web proxy" fork:true',
      'Interstellar proxy vercel OR netlify OR pages.dev OR onrender.com',
    ],
    webQueries: [
      'interstellar proxy links',
      'gointerstellar mirror links',
      '"UseInterstellar" proxy',
      'site:vercel.app interstellar proxy',
      'site:pages.dev interstellar proxy',
      'site:netlify.app interstellar proxy',
    ],
    ddgQueries: [
      'interstellar proxy links',
      'interstellar unblocked games links',
      '"UseInterstellar" mirror links',
      'site:sites.google.com interstellar proxy',
    ],
    urlscanQueries: [
      'page.title:"Interstellar" AND filename:"uv.bundle.js"',
      'page.url:"gointerstellar"',
      'page.title:"Interstellar" AND domain:pages.dev',
      'page.title:"Interstellar" AND domain:netlify.app',
      'page.title:"Interstellar" AND domain:vercel.app',
    ],
    gitlabQueries: ['interstellar proxy', 'useinterstellar'],
    hfQueries: ['interstellar proxy'],
    providerSearchToken: '"Interstellar" "proxy" OR "UseInterstellar"',
    defaultBucket: 'proxy',
    categoryKeywords: 'proxy interstellar unblocker',
    verifyHtml: (html) => isAuthenticInterstellarHtml(html),
  },
  metallic: {
    definition: {
      id: 'metallic',
      name: 'Metallic',
      repoUrl: 'https://github.com/Metallic-Web/Metallic',
      tagline: 'Metallic-Web/Metallic · Forks & Whole-Web Clones',
      description:
        'Pulls Svelte builds from Metallic-Web/Metallic forks and mirrors, plus whole-web scans for identical Metallic deployments across free hosts and custom domains.',
    },
    githubRepos: ['Metallic-Web/Metallic'],
    officialMirrors: [
      {
        url: 'https://metallic.eu.org',
        label: 'Metallic (Official Domain)',
        detail: 'Metallic Official',
      },
    ],
    githubSearchQueries: [
      'Metallic "Metallic-Web" OR "cognetwork" fork:true',
      '"Built for speed and customization" Metallic',
      'Metallic proxy in:name,description',
    ],
    webQueries: [
      'cognetwork metallic proxy',
      'metallic.eu.org mirror',
      '"Built for speed and customization" Metallic',
      'site:vercel.app metallic proxy',
      'site:pages.dev metallic proxy',
    ],
    ddgQueries: [
      'metallic web proxy cognetwork',
      'metallic.eu.org links',
      '"Built for speed and customization" metallic proxy',
    ],
    urlscanQueries: [
      'page.title:"Metallic" AND filename:"uv.bundle.js"',
      'page.url:"metallic.eu.org"',
      'page.url:"cognetwork"',
    ],
    gitlabQueries: ['metallic proxy', 'cognetwork'],
    hfQueries: ['metallic proxy'],
    providerSearchToken: '"Metallic" "cognetwork" OR "Built for speed and customization"',
    defaultBucket: 'proxy',
    categoryKeywords: 'proxy metallic svelte',
    verifyHtml: (html, finalUrl) => isAuthenticMetallicHtml(html, finalUrl),
  },
  obsidian: {
    definition: {
      id: 'obsidian',
      name: 'Obsidian',
      repoUrl: 'https://github.com/titaniumnetwork-dev/Obsidian',
      tagline: 'titaniumnetwork-dev/Obsidian · Forks & Whole-Web Clones',
      description:
        'Pulls unblocked game portals from titaniumnetwork-dev/Obsidian forks and playobsidian.com, plus whole-web scans for identical Obsidian portals outside GitHub.',
    },
    githubRepos: ['titaniumnetwork-dev/Obsidian'],
    officialMirrors: [
      {
        url: 'https://playobsidian.com',
        label: 'Obsidian (Official Domain)',
        detail: 'Obsidian Official',
      },
    ],
    githubSearchQueries: [
      'Obsidian titaniumnetwork-dev fork:true',
      '"Full web ports, preserved Flash titles" Obsidian',
      'playobsidian in:name,description,readme',
    ],
    webQueries: [
      'playobsidian unblocked games',
      'obsidian titaniumnetwork games',
      '"Full web ports, preserved Flash titles" Obsidian',
      'site:pages.dev playobsidian',
      'site:vercel.app playobsidian',
    ],
    ddgQueries: [
      'playobsidian links',
      'obsidian titaniumnetwork unblocked games',
      '"Full web ports, preserved Flash titles" obsidian',
    ],
    urlscanQueries: [
      'page.url:"playobsidian"',
      'page.title:"Obsidian" AND domain:pages.dev',
      'page.title:"Obsidian" AND domain:vercel.app',
    ],
    gitlabQueries: ['playobsidian', 'obsidian games'],
    hfQueries: ['playobsidian'],
    providerSearchToken: '"playobsidian" OR "titaniumnetwork" "Obsidian"',
    defaultBucket: 'game',
    categoryKeywords: 'game obsidian unblocked ports',
    verifyHtml: (html, finalUrl) => isAuthenticObsidianHtml(html, finalUrl),
  },
  shuttle: {
    definition: {
      id: 'shuttle',
      name: 'Shuttle',
      repoUrl: 'https://github.com/shuttlenetwork/shuttle',
      tagline: 'shuttlenetwork/shuttle · Forks & Whole-Web Clones',
      description:
        'Pulls Shuttle proxy deployments from shuttlenetwork/shuttle forks and official domains, plus whole-web scans for identical Shuttle links outside GitHub.',
    },
    githubRepos: ['shuttlenetwork/shuttle'],
    officialMirrors: [
      {
        url: 'https://shuttleproxy.com',
        label: 'Shuttle (Official Domain)',
        detail: 'Shuttle Official',
      },
      {
        url: 'https://shuttlemath.com',
        label: 'ShuttleMath (Official Mirror)',
        detail: 'Shuttle Official Mirror',
      },
      {
        url: 'https://h.shuttlemath.com',
        label: 'Shuttle (Subdomain Mirror)',
        detail: 'Shuttle Official Mirror',
      },
    ],
    githubSearchQueries: [
      'shuttle shuttlenetwork fork:true',
      '"Shuttle V3" proxy fork:true',
      'shuttleproxy in:name,description,readme',
    ],
    webQueries: [
      'shuttleproxy links',
      'shuttlemath proxy links',
      'shuttlenetwork shuttle v3',
      'site:vercel.app shuttle proxy',
      'site:pages.dev shuttle proxy',
    ],
    ddgQueries: [
      'shuttleproxy links',
      'shuttle v3 proxy links',
      'shuttlemath unblocker links',
    ],
    urlscanQueries: [
      'page.title:"Shuttle Proxy"',
      'page.url:"shuttleproxy" OR page.url:"shuttlemath"',
      'page.title:"Shuttle" AND filename:"uv.bundle.js"',
    ],
    gitlabQueries: ['shuttleproxy', 'shuttle proxy'],
    hfQueries: ['shuttle proxy'],
    providerSearchToken: '"Shuttle Proxy" OR "shuttlenetwork" OR "shuttlemath"',
    defaultBucket: 'proxy',
    categoryKeywords: 'proxy shuttle unblocker',
    verifyHtml: (html, finalUrl) => isAuthenticShuttleHtml(html, finalUrl),
  },
  gust: {
    definition: {
      id: 'gust',
      name: 'GUST',
      repoUrl: 'https://github.com/nautilus-os/GUST',
      tagline: 'nautilus-os/GUST · Forks & Whole-Web Clones',
      description:
        'Pulls single-file proxy deployments from nautilus-os/GUST forks and mirrors, plus whole-web scans for identical GUST links across free hosts and custom domains.',
    },
    githubRepos: ['nautilus-os/GUST'],
    officialMirrors: [
      {
        url: 'https://nautilus-os.github.io/GUST',
        label: 'GUST (GitHub Pages)',
        detail: 'Nautilus Labs Official Pages',
      },
      {
        url: 'https://gust.pages.dev',
        label: 'GUST (Cloudflare Pages)',
        detail: 'Nautilus Labs Pages Mirror',
      },
    ],
    githubSearchQueries: [
      'GUST nautilus-os fork:true',
      '"Nautilus Labs" GUST fork:true',
      'GUST "rewriteLocationRefs" OR "nautilus-os"',
    ],
    webQueries: [
      'nautilus-os gust proxy',
      'nautilus labs gust proxy',
      'gust.pages.dev nautilus',
      'site:github.io GUST Nautilus',
      'site:pages.dev GUST Nautilus',
    ],
    ddgQueries: [
      'nautilus-os gust proxy',
      'nautilus labs gust unblocker',
      '"gust.pages.dev" proxy',
    ],
    urlscanQueries: [
      'page.url:"nautilus-os"',
      'page.title:"GUST" AND domain:github.io',
      'page.title:"GUST" AND domain:pages.dev',
    ],
    gitlabQueries: ['nautilus gust'],
    hfQueries: ['nautilus gust'],
    providerSearchToken: '"nautilus-os" OR "Nautilus Labs" "GUST"',
    defaultBucket: 'proxy',
    categoryKeywords: 'proxy gust nautilus',
    verifyHtml: (html) => isAuthenticGustHtml(html),
  },
};

export const SOURCES_CATALOG: SourceDefinition[] = Object.values(SOURCE_CONFIGS).map(
  (cfg) => cfg.definition,
);

export function isValidSourceId(value: unknown): value is BuiltInSourceId {
  return typeof value === 'string' && value in SOURCE_CONFIGS;
}

function escapeRegexToken(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildCustomSourceConfig(custom: CustomSourceInput): SourceConfig | null {
  const parsed = parseGitHubRepoUrl(custom.repoUrl);
  if (!parsed) return null;

  const cleanName = (custom.name || parsed.defaultName).trim().slice(0, 80) || parsed.defaultName;
  const cleanTagline =
    (custom.tagline || parsed.defaultTagline).trim().slice(0, 140) || parsed.defaultTagline;
  const cleanDescription =
    (custom.description || parsed.defaultDescription).trim().slice(0, 400) ||
    parsed.defaultDescription;
  const defaultBucket: 'proxy' | 'game' = custom.defaultBucket === 'game' ? 'game' : 'proxy';
  const sourceId = (custom.id || parsed.id).trim().slice(0, 64) || parsed.id;

  const ownerLower = parsed.owner.toLowerCase();
  const repoLower = parsed.repo.toLowerCase();
  const nameTokens = cleanName
    .split(/[^a-zA-Z0-9]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3);
  const primaryToken = repoLower.length >= 3 ? repoLower : nameTokens[0]?.toLowerCase() ?? repoLower;

  const matchTokens = [...new Set([repoLower, primaryToken, ...nameTokens.map((t) => t.toLowerCase())])]
    .filter((t) => t.length >= 3 && !['the', 'and', 'for', 'app', 'web', 'site', 'com'].includes(t))
    .slice(0, 5);

  const tokenRegex =
    matchTokens.length > 0
      ? new RegExp(`(?:${matchTokens.map(escapeRegexToken).join('|')})`, 'i')
      : null;

  const proxyOrGameHintRe =
    /(?:ultraviolet|uv\.bundle|uv\.config|scramjet|bare-mux|rammerhead|epoxy|wisp|unblock|proxy|games|arcade|canvas|<iframe|play now|emulator|ruffle|retro)/i;
  const blogGeneratorRe =
    /<meta[^>]+name=["']generator["'][^>]+content=["'][^"']*(?:wordpress|ghost|hugo|webflow|squarespace|wix|jekyll)/i;

  const verifyHtml = (html: string, finalUrl: string): boolean => {
    if (!html || html.length < 180) return false;
    if (blogGeneratorRe.test(html)) return false;
    const hasInteractiveApp =
      /<(?:script|canvas|iframe|input|button)\b/i.test(html) &&
      /<(?:div|main|section|canvas|iframe|body)\b/i.test(html);
    if (!hasInteractiveApp) return false;

    const urlLower = finalUrl.toLowerCase();
    const hostOrPathMatches =
      urlLower.includes(repoLower) ||
      urlLower.includes(ownerLower) ||
      (tokenRegex ? tokenRegex.test(urlLower) : false);
    const htmlMatchesRepo =
      html.toLowerCase().includes(parsed.fullName.toLowerCase()) ||
      (tokenRegex ? tokenRegex.test(html) : false);
    const hasAppMarkers = proxyOrGameHintRe.test(html);

    return (htmlMatchesRepo && hasAppMarkers) || (hostOrPathMatches && hasInteractiveApp);
  };

  const quotedRepo = `"${parsed.repo}"`;
  const quotedName = `"${cleanName}"`;

  return {
    definition: {
      id: sourceId,
      name: cleanName,
      repoUrl: parsed.repoUrl,
      tagline: cleanTagline,
      description: cleanDescription,
      defaultBucket,
      owner: parsed.owner,
      repo: parsed.repo,
    },
    githubRepos: [parsed.fullName],
    officialMirrors: [],
    githubSearchQueries: [
      `${parsed.repo} fork:true`,
      `${parsed.fullName}`,
      `${cleanName} ${defaultBucket}`,
    ],
    webQueries: [
      `${quotedRepo} ${defaultBucket === 'game' ? 'unblocked games' : 'proxy unblocker'}`,
      `${quotedName} ${parsed.owner}`,
      `${quotedRepo} github.io`,
    ],
    ddgQueries: [
      `${quotedRepo} ${defaultBucket === 'game' ? 'games' : 'proxy'}`,
      `${quotedName} mirror link`,
    ],
    urlscanQueries: [
      `page.title:${quotedName}`,
      `page.url:${quotedRepo}`,
    ],
    gitlabQueries: [parsed.repo, cleanName],
    hfQueries: [parsed.repo],
    providerSearchToken: `${quotedRepo} OR ${quotedName}`,
    defaultBucket,
    categoryKeywords: `${cleanName} ${parsed.repo} ${defaultBucket === 'game' ? 'unblocked games' : 'web proxy unblocker'}`,
    verifyHtml,
  };
}

export async function inspectGitHubRepoMetadata(rawUrl: string): Promise<{
  id: string;
  owner: string;
  repo: string;
  repoUrl: string;
  name: string;
  tagline: string;
  description: string;
  defaultBucket: 'proxy' | 'game';
  homepage: string | null;
  stars: number | null;
}> {
  const parsed = parseGitHubRepoUrl(rawUrl);
  if (!parsed) {
    throw new Error('Please enter a valid GitHub repository link (e.g. https://github.com/owner/repo).');
  }

  let name = parsed.defaultName;
  let description = parsed.defaultDescription;
  let homepage: string | null = null;
  let stars: number | null = null;
  let topicsText = '';

  const apiBody = await fetchPublicJsonOrText(
    `https://api.github.com/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}`,
    { Accept: 'application/vnd.github+json' },
  );

  if (apiBody) {
    try {
      const json = JSON.parse(apiBody) as {
        name?: string;
        description?: string | null;
        homepage?: string | null;
        stargazers_count?: number;
        topics?: string[];
      };
      if (typeof json.description === 'string' && json.description.trim()) {
        description = json.description.trim().slice(0, 400);
      }
      if (typeof json.homepage === 'string' && /^https?:\/\//i.test(json.homepage.trim())) {
        homepage = json.homepage.trim().slice(0, 200);
      }
      if (typeof json.stargazers_count === 'number' && Number.isFinite(json.stargazers_count)) {
        stars = json.stargazers_count;
      }
      if (Array.isArray(json.topics)) {
        topicsText = json.topics.join(' ');
      }
    } catch {
      // ignore invalid JSON and fall back to parsed defaults
    }
  } else {
    const htmlBody = await fetchPublicJsonOrText(parsed.repoUrl, {
      Accept: 'text/html,application/xhtml+xml',
    });
    if (htmlBody) {
      const $ = cheerio.load(htmlBody);
      const metaDesc =
        $('meta[name="description"]').attr('content') ||
        $('meta[property="og:description"]').attr('content') ||
        '';
      const cleanedDesc = metaDesc
        .replace(new RegExp(`\\s*-\\s*${escapeRegexToken(parsed.fullName)}\\s*$`, 'i'), '')
        .replace(/^Contribute to [^\s]+ development by creating an account on GitHub\.?$/i, '')
        .trim();
      if (cleanedDesc.length >= 12) {
        description = cleanedDesc.slice(0, 400);
      }
    }
  }

  const combinedHints = `${parsed.repo} ${description} ${topicsText}`.toLowerCase();
  const isGameRepo =
    /\b(games?|arcade|ubg|html5-game|emulator|rom|flash|slope|retro bowl|minecraft)\b/i.test(
      combinedHints,
    ) && !/\b(ultraviolet|scramjet|web proxy|unblocker|bare-mux|rammerhead)\b/i.test(combinedHints);

  const tagline = `${parsed.fullName} · Official Mirrors, Forks & Whole-Web Clones`.slice(0, 140);

  return {
    id: parsed.id,
    owner: parsed.owner,
    repo: parsed.repo,
    repoUrl: parsed.repoUrl,
    name: name.slice(0, 80),
    tagline,
    description,
    defaultBucket: isGameRepo ? 'game' : 'proxy',
    homepage,
    stars,
  };
}

function getHostVariants(rawHost: string): string[] {
  const lower = rawHost.toLowerCase();
  const stripped = lower.replace(/^www\./, '');
  return lower === stripped ? [lower] : [lower, stripped];
}

function decodeBingRedirectUrl(rawHref: string): string {
  try {
    const parsed = new URL(rawHref);
    if (
      (parsed.hostname === 'www.bing.com' || parsed.hostname === 'bing.com') &&
      parsed.pathname.startsWith('/ck/a')
    ) {
      const encoded = parsed.searchParams.get('u');
      if (encoded && encoded.startsWith('a1') && encoded.length > 2) {
        const decoded = Buffer.from(encoded.slice(2), 'base64url').toString('utf8');
        if (/^https?:\/\//i.test(decoded)) {
          return decoded;
        }
      }
    }
  } catch {
    // keep raw href
  }
  return rawHref;
}

function decodeDdgRedirectUrl(rawHref: string): string {
  try {
    const parsed = new URL(rawHref, 'https://html.duckduckgo.com');
    const uddg = parsed.searchParams.get('uddg');
    if (uddg && /^https?:\/\//i.test(uddg)) {
      return uddg;
    }
  } catch {
    // keep raw
  }
  return rawHref;
}

function unwrapMirrorWrapperUrl(rawHref: string): string[] {
  const out = [rawHref];
  try {
    const parsed = new URL(rawHref);
    if (parsed.hostname === 'unpkg.com' || parsed.hostname === 'cdn.jsdelivr.net') {
      const fromParam = parsed.searchParams.get('from');
      if (fromParam && /^https?:\/\//i.test(fromParam)) {
        out.push(fromParam);
      }
    }
  } catch {
    // ignore
  }
  return out;
}

function normalizeSourceUrl(
  rawUrl: string,
  allowJsDelivr = false,
): { url: string; host: string; exactKey: string } | null {
  const cleaned = decodeBingRedirectUrl(decodeDdgRedirectUrl(rawUrl))
    .trim()
    .replace(/[\s"'<>)\],.;\\]+$/g, '');
  if (!/^https?:\/\//i.test(cleaned)) return null;
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const rawHost = parsed.hostname.toLowerCase();
    const strippedHost = rawHost.replace(/^www\./, '');
    if (!strippedHost || !strippedHost.includes('.')) return null;
    const isExcluded =
      EXCLUDED_SOURCE_HOSTS.has(rawHost) || EXCLUDED_SOURCE_HOSTS.has(strippedHost);
    if (isExcluded && !(allowJsDelivr && isJsDelivrHost(rawHost))) return null;
    if (STATIC_ASSET_EXT_RE.test(parsed.pathname)) return null;
    if (
      rawHost.endsWith('.discord.gg') ||
      rawHost.endsWith('.github.com') ||
      rawHost.endsWith('.githubusercontent.com') ||
      rawHost.endsWith('.wikipedia.org') ||
      rawHost.endsWith('.google.com')
    ) {
      return null;
    }

    parsed.hash = '';
    const cleanedPath = parsed.pathname.replace(/\/index\.html?$/i, '').replace(/\/$/, '');
    const canonical =
      cleanedPath && cleanedPath !== '/' ? `${parsed.origin}${cleanedPath}` : parsed.origin;
    return {
      url: canonical,
      host: rawHost,
      exactKey: canonical.toLowerCase(),
    };
  } catch {
    return null;
  }
}

async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      const remaining = maxBytes - total;
      if (value.byteLength > remaining) {
        chunks.push(value.subarray(0, remaining));
        total += remaining;
        await reader.cancel().catch(() => {});
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(merged);
}

async function fetchPublicJsonOrText(
  initialUrl: string,
  headers?: Record<string, string>,
  timeoutMs = FETCH_TIMEOUT_MS,
): Promise<string | null> {
  let currentUrl = initialUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let safeUrl: URL;
    try {
      safeUrl = await assertSafePublicUrl(currentUrl);
    } catch {
      return null;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(safeUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          'Accept-Language': 'en-US,en;q=0.9',
          ...headers,
        },
        signal: controller.signal,
      });
      if (response.status >= 300 && response.status < 400) {
        const loc = response.headers.get('location');
        if (!loc) return null;
        currentUrl = new URL(loc, safeUrl).toString();
        continue;
      }
      if (!response.ok) return null;
      return await readBoundedText(response, MAX_HTML_BYTES);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

type SourceProbeResult =
  | {
      status: 'ok';
      finalUrl: string;
      finalHost: string;
      title: string;
      codeSimilarity: number | null;
      codeMatchLabel: string | null;
      isIdenticalCode: boolean;
    }
  | { status: 'shutdown' }
  | { status: 'mismatch' };

async function verifySourceSite(
  initialUrl: string,
  config: SourceConfig,
  fingerprint: OriginalCodeFingerprint | null,
  identicalCodeOnly: boolean,
): Promise<SourceProbeResult> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let safeUrl: URL;
    try {
      safeUrl = await assertSafePublicUrl(currentUrl);
    } catch {
      return { status: 'shutdown' };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);

    try {
      const response = await fetch(safeUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
        },
        signal: controller.signal,
      });

      if (response.status >= 300 && response.status < 400) {
        const loc = response.headers.get('location');
        if (!loc) return { status: 'shutdown' };
        currentUrl = new URL(loc, safeUrl).toString();
        continue;
      }

      if (response.status >= 400 || response.status === 204) {
        return { status: 'shutdown' };
      }

      const contentType = (response.headers.get('content-type') || '').toLowerCase();
      if (
        contentType &&
        !contentType.includes('text/html') &&
        !contentType.includes('application/xhtml') &&
        !contentType.includes('text/plain')
      ) {
        return { status: 'mismatch' };
      }

      const body = await readBoundedText(response, MAX_PROBE_BYTES);
      const trimmed = body.trim();
      if (trimmed.length < 20 || DEAD_DEPLOYMENT_RE.test(trimmed)) {
        return { status: 'shutdown' };
      }

      const finalUrl = safeUrl.toString();
      const finalHost = safeUrl.hostname.toLowerCase();
      if (
        (EXCLUDED_SOURCE_HOSTS.has(finalHost) ||
          EXCLUDED_SOURCE_HOSTS.has(finalHost.replace(/^www\./, ''))) &&
        !(isJsDelivrHost(finalHost) && /\/gh\/[^/]+\/[^/]+/i.test(safeUrl.pathname))
      ) {
        return { status: 'mismatch' };
      }

      const isKnownOfficialMirror = config.officialMirrors.some(
        (m) => m.url.toLowerCase().replace(/\/$/, '') === initialUrl.toLowerCase().replace(/\/$/, ''),
      );
      const codeEval = fingerprint
        ? compareHtmlToFingerprint(trimmed, fingerprint, { strict: identicalCodeOnly })
        : null;
      const ruleMatch = config.verifyHtml(trimmed, finalUrl);

      let accepted = false;
      if (fingerprint && !fingerprint.isUnbuiltSource) {
        if (identicalCodeOnly) {
          accepted = Boolean(codeEval?.matched) || (isKnownOfficialMirror && ruleMatch);
        } else {
          accepted = Boolean(codeEval?.matched) || ruleMatch;
        }
      } else if (fingerprint && fingerprint.isUnbuiltSource) {
        accepted = Boolean(codeEval?.matched) || ruleMatch;
      } else {
        accepted = ruleMatch;
      }

      if (!accepted) {
        return { status: 'mismatch' };
      }

      const titleMatch = trimmed.match(/<title[^>]*>([^<]{1,100})<\/title>/i);
      const title = titleMatch?.[1] ? decodeHtmlEntities(titleMatch[1]) : '';
      return {
        status: 'ok',
        finalUrl,
        finalHost,
        title,
        codeSimilarity: codeEval && codeEval.score > 0 ? codeEval.score : null,
        codeMatchLabel: codeEval?.matched && codeEval.label ? codeEval.label : null,
        isIdenticalCode: Boolean(codeEval?.matched),
      };
    } catch {
      return { status: 'shutdown' };
    } finally {
      clearTimeout(timer);
    }
  }

  return { status: 'shutdown' };
}

interface RepoSearchSummary {
  full_name?: string;
  name?: string;
  owner?: { login?: string };
  homepage?: string | null;
  description?: string | null;
  has_pages?: boolean;
}

interface GitLabProjectSummary {
  path_with_namespace?: string;
  name?: string;
  description?: string | null;
}

interface HfSpaceSummary {
  id?: string;
}

interface UrlscanSearchResult {
  results?: Array<{
    page?: {
      url?: string;
      domain?: string;
      title?: string;
    };
  }>;
}

interface SourceCandidate {
  url: string;
  host: string;
  exactKey: string;
  label: string;
  sourceDetail: string;
  origin: DiscoveryOrigin;
}

const NON_REPO_GITHUB_OWNERS = new Set([
  'features',
  'sponsors',
  'login',
  'orgs',
  'topics',
  'collections',
  'trending',
  'settings',
  'apps',
  'marketplace',
  'explore',
  'about',
  'security',
  'pricing',
]);

async function searchUrlscanResults(
  query: string,
): Promise<Array<{ url: string; title: string }>> {
  const body = await fetchPublicJsonOrText(
    `https://urlscan.io/api/v1/search/?q=${encodeURIComponent(query)}&size=100`,
    { Accept: 'application/json' },
    5500,
  );
  if (!body) return [];

  try {
    const parsed = JSON.parse(body) as UrlscanSearchResult;
    if (!Array.isArray(parsed.results)) return [];
    const seen = new Set<string>();
    const out: Array<{ url: string; title: string }> = [];
    for (const item of parsed.results) {
      const rawUrl = item.page?.url;
      if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) continue;
      const title = item.page?.title ? decodeHtmlEntities(item.page.title) : '';
      for (const candidateUrl of unwrapMirrorWrapperUrl(rawUrl)) {
        const key = candidateUrl.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ url: candidateUrl, title });
      }
    }
    return out;
  } catch {
    return [];
  }
}

async function searchBingHtmlResults(
  query: string,
  firstOffset: number,
): Promise<Array<{ url: string; title: string }>> {
  const body = await fetchPublicJsonOrText(
    `https://www.bing.com/search?q=${encodeURIComponent(query)}&first=${firstOffset}&count=20`,
  );
  if (!body) return [];

  const $ = cheerio.load(body);
  const out: Array<{ url: string; title: string }> = [];
  $('li.b_algo h2 a').each((_, el) => {
    const rawHref = $(el).attr('href') || '';
    const href = decodeBingRedirectUrl(rawHref);
    const title = decodeHtmlEntities($(el).text());
    if (/^https?:\/\//i.test(href)) {
      out.push({ url: href, title });
    }
  });
  return out;
}

async function searchBingRssResults(
  query: string,
): Promise<Array<{ url: string; title: string }>> {
  const body = await fetchPublicJsonOrText(
    `https://www.bing.com/search?q=${encodeURIComponent(query)}&format=rss`,
  );
  if (!body) return [];

  const out: Array<{ url: string; title: string }> = [];
  for (const match of body.matchAll(/<item>([\s\S]*?)<\/item>/gi)) {
    const block = match[1] ?? '';
    const titleMatch = block.match(/<title>([\s\S]*?)<\/title>/i);
    const linkMatch = block.match(/<link>([\s\S]*?)<\/link>/i);
    const rawLink = linkMatch?.[1]?.trim();
    if (!rawLink || !/^https?:\/\//i.test(rawLink)) continue;
    const rawTitle = decodeHtmlEntities(titleMatch?.[1] ?? '');
    out.push({ url: rawLink, title: rawTitle });
  }
  return out;
}

async function searchDuckDuckGoHtmlResults(
  query: string,
): Promise<Array<{ url: string; title: string }>> {
  const body = await fetchPublicJsonOrText(
    `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`,
  );
  if (!body) return [];

  const $ = cheerio.load(body);
  const out: Array<{ url: string; title: string }> = [];
  $('a.result__a').each((_, el) => {
    const rawHref = $(el).attr('href') || '';
    const decoded = decodeDdgRedirectUrl(rawHref);
    const title = decodeHtmlEntities($(el).text());
    if (/^https?:\/\//i.test(decoded)) {
      out.push({ url: decoded, title });
    }
  });
  return out;
}

async function searchGitLabMirrors(
  query: string,
  page: number,
): Promise<Array<{ url: string; title: string }>> {
  const body = await fetchPublicJsonOrText(
    `https://gitlab.com/api/v4/projects?search=${encodeURIComponent(query)}&per_page=20&page=${page + 1}`,
  );
  if (!body) return [];

  try {
    const parsed = JSON.parse(body) as unknown;
    if (!Array.isArray(parsed)) return [];
    const out: Array<{ url: string; title: string }> = [];
    for (const proj of parsed as GitLabProjectSummary[]) {
      if (!proj.path_with_namespace) continue;
      const parts = proj.path_with_namespace.split('/');
      if (parts.length !== 2) continue;
      const [ns, repoName] = parts;
      if (!ns || !repoName) continue;
      const title = proj.description
        ? `${proj.name || repoName} — ${proj.description.slice(0, 60)}`
        : proj.path_with_namespace;
      out.push({
        url: `https://${ns.toLowerCase()}.gitlab.io/${repoName}`,
        title,
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function searchHfSpaceMirrors(
  query: string,
): Promise<Array<{ url: string; title: string }>> {
  const body = await fetchPublicJsonOrText(
    `https://huggingface.co/api/spaces?search=${encodeURIComponent(query)}&limit=15`,
    { Accept: 'application/json' },
    4500,
  );
  if (!body) return [];

  try {
    const parsed = JSON.parse(body) as unknown;
    if (!Array.isArray(parsed)) return [];
    const out: Array<{ url: string; title: string }> = [];
    for (const space of parsed as HfSpaceSummary[]) {
      if (!space.id || !space.id.includes('/')) continue;
      const [owner, name] = space.id.split('/');
      if (!owner || !name) continue;
      const slug = `${owner}-${name}`.toLowerCase().replace(/[^a-z0-9-]/g, '-');
      out.push({
        url: `https://${slug}.hf.space`,
        title: `HF Space · ${space.id}`,
      });
    }
    return out;
  } catch {
    return [];
  }
}

function toCrawlableHubUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    if (HUB_SKIP_CRAWL_HOST_RE.test(host)) return null;

    if (host === 'docs.google.com') {
      const docMatch = parsed.pathname.match(/^\/document\/d\/([a-zA-Z0-9_-]+)/);
      if (docMatch) {
        return `https://docs.google.com/document/d/${docMatch[1]}/export?format=html`;
      }
      const sheetMatch = parsed.pathname.match(/^\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
      if (sheetMatch) {
        return `https://docs.google.com/spreadsheets/d/${sheetMatch[1]}/export?format=html`;
      }
      return null;
    }

    if (host === 'pastebin.com' && !parsed.pathname.startsWith('/raw/')) {
      const id = parsed.pathname.replace(/^\//, '').split('/')[0];
      if (id && /^[a-zA-Z0-9]+$/.test(id)) {
        return `https://pastebin.com/raw/${id}`;
      }
    }

    return rawUrl;
  } catch {
    return null;
  }
}

function isHubCandidate(url: string, title: string): boolean {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (HUB_SKIP_CRAWL_HOST_RE.test(host)) return false;
    if (HUB_CRAWL_HOST_RE.test(host)) return true;
    return /\b(links|mirrors|link list|proxy list|unblocked links|unblocker)\b/i.test(
      `${title} ${parsed.pathname}`,
    );
  } catch {
    return false;
  }
}

async function extractLinksFromWebHub(hubUrl: string): Promise<string[]> {
  const fetchTarget = toCrawlableHubUrl(hubUrl);
  if (!fetchTarget) return [];
  const body = await fetchPublicJsonOrText(fetchTarget);
  if (!body) return [];

  const found = new Set<string>();
  const $ = cheerio.load(body);

  $('a[href]').each((_, el) => {
    const href = ($(el).attr('href') || '').trim();
    if (!/^https?:\/\//i.test(href)) return;
    let resolved = href;
    try {
      const u = new URL(href);
      if (u.hostname.endsWith('google.com') && u.pathname === '/url') {
        const target = u.searchParams.get('q') || u.searchParams.get('url');
        if (target && /^https?:\/\//i.test(target)) resolved = target;
      }
    } catch {
      // keep raw
    }
    found.add(resolved);
  });

  const rawMatches = body.match(/https?:\/\/[a-zA-Z0-9.-]+\.[a-z]{2,}[^\s"'<>\\)]*/g) ?? [];
  for (const m of rawMatches) {
    found.add(m.replace(/["'\\),.;\]]+$/g, ''));
    if (found.size >= 160) break;
  }

  return [...found];
}

const SOURCE_PAGE_SKIP_URL_RE =
  /(?:discord\.gg|discord\.com\/invite|img\.shields\.io|shields\.io|github\.com|githubusercontent\.com|heroku\.com\/deploy|render\.com\/deploy|app\.cyclic\.sh|railway\.app\/template|glitch\.com\/edit|replit\.com\/github|vercel\.com\/new|app\.netlify\.com\/start|stackblitz\.com|codesandbox\.io|ko-fi\.com|patreon\.com|buymeacoffee\.com|opencollective\.com|badge\.fury\.io|codecov\.io|travis-ci\.org|npmjs\.com\/package|twitter\.com|x\.com|youtube\.com|youtu\.be|reddit\.com|license|creativecommons\.org|opensource\.org|w3\.org)/i;

const MAX_SOURCE_PAGE_HUBS = 3;

async function gatherSourcePageCandidates(
  config: SourceConfig,
  providers: HostProviderFilter[],
): Promise<{
  candidates: SourceCandidate[];
  sourcesChecked: string[];
}> {
  const candidates: SourceCandidate[] = [];
  const sourcesChecked: string[] = [];
  const seenKeys = new Set<string>();
  const sourceName = config.definition.name;
  const primaryRepo = config.githubRepos[0]!;
  const [owner = '', repo = ''] = primaryRepo.split('/');
  const ownerLower = owner.toLowerCase();
  const repoLower = repo.toLowerCase();
  const isAll = providers.includes('all');
  const hasFree = providers.includes('free_hosts');
  const allowJsDelivr = hasJsDelivrProvider(providers);

  const hubUrlsToCrawl: Array<{ url: string; title: string }> = [];
  const seenHubUrls = new Set<string>();

  const pushPageLink = (rawUrl: string, label: string, sourceDetail: string) => {
    const trimmed = rawUrl.trim();
    if (!/^https?:\/\//i.test(trimmed)) return;
    if (SOURCE_PAGE_SKIP_URL_RE.test(trimmed)) return;

    if (
      hubUrlsToCrawl.length < MAX_SOURCE_PAGE_HUBS &&
      !seenHubUrls.has(trimmed) &&
      isHubCandidate(trimmed, label)
    ) {
      seenHubUrls.add(trimmed);
      hubUrlsToCrawl.push({ url: trimmed, title: label });
    }

    for (const expanded of unwrapMirrorWrapperUrl(trimmed)) {
      const norm = normalizeSourceUrl(expanded, allowJsDelivr);
      if (!norm) continue;
      if (!matchesHostProviders(norm.host, providers)) continue;
      if (seenKeys.has(norm.exactKey)) continue;
      seenKeys.add(norm.exactKey);
      candidates.push({
        ...norm,
        label,
        sourceDetail,
        origin: 'source_page',
      });
    }
  };

  // 1. Official mirrors listed for the source
  if (config.officialMirrors.length > 0) {
    sourcesChecked.push(`${sourceName} Official Mirrors`);
    for (const mirror of config.officialMirrors) {
      pushPageLink(mirror.url, mirror.label, mirror.detail);
    }
  }

  // 2. Repo's own GitHub Pages / jsDelivr URL
  if (owner && repo) {
    if (isAll || hasFree || providers.includes('github_io')) {
      const ghPagesUrl =
        repoLower === `${ownerLower}.github.io` || repoLower.endsWith('.github.io')
          ? `https://${repoLower}`
          : `https://${ownerLower}.github.io/${repo}`;
      pushPageLink(ghPagesUrl, `${sourceName} · Official Pages`, `${primaryRepo} GitHub Pages`);
    }
    if (allowJsDelivr) {
      for (const mirror of JSDELIVR_MIRROR_HOSTS) {
        if (providers.includes('jsdelivr') || providers.includes(mirror.id)) {
          pushPageLink(
            `https://${mirror.host}/gh/${owner}/${repo}@main/index.html`,
            `${sourceName} · ${owner}/${repo}`,
            `${primaryRepo} (${mirror.label})`,
          );
        }
      }
    }
  }

  // 3. Fetch the source's own GitHub page, API metadata, README, mirror/link files, and releases in parallel
  const htmlHeaders = { Accept: 'text/html,application/xhtml+xml' };
  const ghApiHeaders = { Accept: 'application/vnd.github+json' };
  const [
    repoPageHtml,
    repoApiJson,
    releasesHtml,
    readmeMain,
    readmeMaster,
    linksMd,
    mirrorsMd,
    linksTxt,
    mirrorsTxt,
  ] = await Promise.all([
    fetchPublicJsonOrText(`https://github.com/${primaryRepo}`, htmlHeaders, 4200),
    owner && repo
      ? fetchPublicJsonOrText(
          `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
          ghApiHeaders,
          3200,
        )
      : Promise.resolve(null),
    fetchPublicJsonOrText(`https://github.com/${primaryRepo}/releases`, htmlHeaders, 3600),
    fetchPublicJsonOrText(`https://raw.githubusercontent.com/${primaryRepo}/main/README.md`, undefined, 3200),
    fetchPublicJsonOrText(`https://raw.githubusercontent.com/${primaryRepo}/master/README.md`, undefined, 3200),
    fetchPublicJsonOrText(`https://raw.githubusercontent.com/${primaryRepo}/main/LINKS.md`, undefined, 2600),
    fetchPublicJsonOrText(`https://raw.githubusercontent.com/${primaryRepo}/main/MIRRORS.md`, undefined, 2600),
    fetchPublicJsonOrText(`https://raw.githubusercontent.com/${primaryRepo}/main/links.txt`, undefined, 2600),
    fetchPublicJsonOrText(`https://raw.githubusercontent.com/${primaryRepo}/main/mirrors.txt`, undefined, 2600),
  ]);

  if (repoApiJson) {
    try {
      const json = JSON.parse(repoApiJson) as {
        homepage?: string | null;
        description?: string | null;
      };
      if (typeof json.homepage === 'string' && /^https?:\/\//i.test(json.homepage.trim())) {
        sourcesChecked.push(`${primaryRepo} Homepage`);
        pushPageLink(json.homepage.trim(), `${sourceName} · Official Homepage`, `${primaryRepo} About`);
      }
      if (typeof json.description === 'string') {
        for (const u of json.description.match(/https?:\/\/[^\s"'<>)\]]+/gi) ?? []) {
          pushPageLink(u, `${sourceName} · Repo Description`, `${primaryRepo} Description`);
        }
      }
    } catch {
      // ignore invalid JSON
    }
  }

  if (repoPageHtml) {
    sourcesChecked.push(`${primaryRepo} GitHub Page`);
    const $ = cheerio.load(repoPageHtml);
    // Extract About sidebar website links & rendered README links
    $('.BorderGrid-cell a[href^="http"], article.markdown-body a[href^="http"]').each((_, el) => {
      const href = ($(el).attr('href') || '').trim();
      const text = decodeHtmlEntities($(el).text() || '').slice(0, 50);
      if (!href) return;
      pushPageLink(
        href,
        text && !/^https?:\/\//i.test(text) ? `${sourceName} · ${text}` : `${sourceName} Page Link`,
        `${primaryRepo} Page`,
      );
    });
    const readmePlain = $('article.markdown-body').text() || '';
    for (const u of readmePlain.match(/https?:\/\/[^\s"'<>)\]]+/gi) ?? []) {
      pushPageLink(u, `${sourceName} Page Link`, `${primaryRepo} Page`);
    }
  }

  if (releasesHtml) {
    const $ = cheerio.load(releasesHtml);
    const releaseLinks = $('.markdown-body a[href^="http"]');
    if (releaseLinks.length > 0) {
      sourcesChecked.push(`${primaryRepo} Releases`);
      releaseLinks.each((_, el) => {
        const href = ($(el).attr('href') || '').trim();
        const text = decodeHtmlEntities($(el).text() || '').slice(0, 48);
        pushPageLink(
          href,
          text && !/^https?:\/\//i.test(text) ? `${sourceName} · ${text}` : `${sourceName} Release Link`,
          `${primaryRepo} Releases`,
        );
      });
    }
  }

  const textDocs: Array<[string | null, string]> = [
    [readmeMain || readmeMaster, 'README.md'],
    [linksMd, 'LINKS.md'],
    [mirrorsMd, 'MIRRORS.md'],
    [linksTxt, 'links.txt'],
    [mirrorsTxt, 'mirrors.txt'],
  ];

  for (const [docText, filename] of textDocs) {
    if (!docText) continue;
    sourcesChecked.push(`${primaryRepo} ${filename}`);
    const urlMatches = docText.match(/https?:\/\/[^\s"'<>)\]]+/gi) ?? [];
    for (const foundUrl of urlMatches) {
      pushPageLink(foundUrl, `${sourceName} · ${filename}`, `${primaryRepo} ${filename}`);
    }
  }

  // 4. Follow any link-list hubs posted directly on the source's own page (Linktree, Google Docs, Rentry, etc.)
  if (hubUrlsToCrawl.length > 0) {
    const crawled = await Promise.all(
      hubUrlsToCrawl.map(async (hub) => ({
        hub,
        links: await extractLinksFromWebHub(hub.url),
      })),
    );
    for (const { hub, links } of crawled) {
      if (links.length === 0) continue;
      let hubHost = 'Source Link Hub';
      try {
        hubHost = new URL(hub.url).hostname;
      } catch {
        // keep default
      }
      sourcesChecked.push(`${primaryRepo} → ${hubHost}`);
      for (const linkUrl of links) {
        pushPageLink(linkUrl, `${sourceName} · ${hubHost}`, `${primaryRepo} → ${hubHost}`);
      }
    }
  }

  return { candidates, sourcesChecked };
}

async function gatherCandidatesForRound(
  config: SourceConfig,
  page: number,
  providers: HostProviderFilter[],
  fingerprint: OriginalCodeFingerprint | null,
): Promise<{
  candidates: SourceCandidate[];
  sourcesChecked: string[];
}> {
  const candidates: SourceCandidate[] = [];
  const sourcesChecked: string[] = [];
  const sourceName = config.definition.name;
  const primaryRepo = config.githubRepos[0]!;
  const upstreamOwners = new Set(
    config.githubRepos.map((repo) => repo.split('/')[0]!.toLowerCase()),
  );
  const githubOfficialExactKeys = new Set<string>();
  const isAll = providers.includes('all');
  const hasFree = providers.includes('free_hosts');
  const isOnlyGitlab = providers.length === 1 && providers[0] === 'gitlab_io';
  const searchDomains = getSelectedSearchDomains(providers);
  const providerDomainA =
    searchDomains.length > 0 ? searchDomains[page % searchDomains.length] : undefined;
  const providerDomainB =
    searchDomains.length > 1
      ? searchDomains[(page + 1) % searchDomains.length]
      : providerDomainA;

  const allowJsDelivr = hasJsDelivrProvider(providers);
  const pushCandidate = (
    rawUrl: string,
    label: string,
    sourceDetail: string,
    origin: DiscoveryOrigin,
  ) => {
    for (const expanded of unwrapMirrorWrapperUrl(rawUrl)) {
      const norm = normalizeSourceUrl(expanded, allowJsDelivr);
      if (!norm) continue;
      if (!matchesHostProviders(norm.host, providers)) continue;
      if (origin === 'github_official') {
        githubOfficialExactKeys.add(norm.exactKey);
      } else if (githubOfficialExactKeys.has(norm.exactKey)) {
        return;
      }
      candidates.push({
        ...norm,
        label,
        sourceDetail,
        origin,
      });
    }
  };

  const pushGithubRepoDeployments = (owner: string, repo: string, detail: string) => {
    const ownerLower = owner.toLowerCase();
    const repoLower = repo.toLowerCase();
    const slugOwner = ownerLower.replace(/[^a-z0-9-]/g, '-');
    const slugRepo = repoLower.replace(/[^a-z0-9-]/g, '-');

    if (isAll || hasFree || providers.includes('github_io')) {
      if (repoLower === `${ownerLower}.github.io` || repoLower.endsWith('.github.io')) {
        pushCandidate(
          `https://${repoLower}`,
          `${sourceName} · ${owner}/${repo}`,
          detail,
          'github_official',
        );
      } else {
        pushCandidate(
          `https://${ownerLower}.github.io/${repo}`,
          `${sourceName} · ${owner}/${repo}`,
          detail,
          'github_official',
        );
      }
    }

    if (providers.includes('vercel')) {
      pushCandidate(
        `https://${slugRepo}-${slugOwner}.vercel.app`,
        `${sourceName} · ${owner}/${repo}`,
        `${detail} (Vercel)`,
        'github_official',
      );
      pushCandidate(
        `https://${slugOwner}-${slugRepo}.vercel.app`,
        `${sourceName} · ${owner}/${repo}`,
        `${detail} (Vercel)`,
        'github_official',
      );
    }
    if (providers.includes('pages_dev')) {
      pushCandidate(
        `https://${slugOwner}-${slugRepo}.pages.dev`,
        `${sourceName} · ${owner}/${repo}`,
        `${detail} (Cloudflare Pages)`,
        'github_official',
      );
      pushCandidate(
        `https://${slugRepo}-${slugOwner}.pages.dev`,
        `${sourceName} · ${owner}/${repo}`,
        `${detail} (Cloudflare Pages)`,
        'github_official',
      );
    }
    if (providers.includes('netlify')) {
      pushCandidate(
        `https://${slugOwner}-${slugRepo}.netlify.app`,
        `${sourceName} · ${owner}/${repo}`,
        `${detail} (Netlify)`,
        'github_official',
      );
      pushCandidate(
        `https://${slugRepo}-${slugOwner}.netlify.app`,
        `${sourceName} · ${owner}/${repo}`,
        `${detail} (Netlify)`,
        'github_official',
      );
    }
    if (providers.includes('render')) {
      pushCandidate(
        `https://${slugRepo}-${slugOwner}.onrender.com`,
        `${sourceName} · ${owner}/${repo}`,
        `${detail} (Render)`,
        'github_official',
      );
      pushCandidate(
        `https://${slugOwner}-${slugRepo}.onrender.com`,
        `${sourceName} · ${owner}/${repo}`,
        `${detail} (Render)`,
        'github_official',
      );
    }
    if (providers.includes('wasmer')) {
      pushCandidate(
        `https://${slugRepo}-${slugOwner}.wasmer.app`,
        `${sourceName} · ${owner}/${repo}`,
        `${detail} (Wasmer)`,
        'github_official',
      );
      pushCandidate(
        `https://${slugOwner}-${slugRepo}.wasmer.app`,
        `${sourceName} · ${owner}/${repo}`,
        `${detail} (Wasmer)`,
        'github_official',
      );
    }
    if (allowJsDelivr) {
      for (const mirror of JSDELIVR_MIRROR_HOSTS) {
        if (providers.includes('jsdelivr') || providers.includes(mirror.id)) {
          pushCandidate(
            `https://${mirror.host}/gh/${owner}/${repo}@main/index.html`,
            `${sourceName} · ${owner}/${repo}`,
            `${detail} (${mirror.label})`,
            'github_official',
          );
          pushCandidate(
            `https://${mirror.host}/gh/${owner}/${repo}@main/`,
            `${sourceName} · ${owner}/${repo}`,
            `${detail} (${mirror.label})`,
            'github_official',
          );
        }
      }
    }
    if (
      (isAll || hasFree) &&
      !providers.includes('vercel') &&
      !providers.includes('pages_dev') &&
      config.definition.id !== 'dogeub' &&
      config.definition.id !== 'gust'
    ) {
      pushCandidate(
        `https://${slugRepo}-${slugOwner}.vercel.app`,
        `${sourceName} · ${owner}/${repo}`,
        `${detail} (Vercel)`,
        'github_official',
      );
      pushCandidate(
        `https://${slugOwner}-${slugRepo}.pages.dev`,
        `${sourceName} · ${owner}/${repo}`,
        `${detail} (Pages)`,
        'github_official',
      );
    }
  };

  if (page === 0) {
    sourcesChecked.push(`${sourceName} Official Mirrors`);
    for (const mirror of config.officialMirrors) {
      pushCandidate(mirror.url, mirror.label, mirror.detail, 'github_official');
    }
  }

  const ghApiHeaders = { Accept: 'application/vnd.github+json' };
  const htmlHeaders = { Accept: 'text/html,application/xhtml+xml' };
  const forkHtmlPageA = page * 3 + 1;
  const forkHtmlPageB = page * 3 + 2;
  const forkHtmlPageC = page * 3 + 3;

  const baseGhQuery = config.githubSearchQueries[page % config.githubSearchQueries.length]!;
  const searchQuery = providerDomainA
    ? `${baseGhQuery.replace(/\bfork:true\b/gi, '').trim()} ${providerDomainA}`
    : baseGhQuery;
  const searchPage = Math.floor(page / config.githubSearchQueries.length) + 1;

  const combinedWebQueries = [
    ...(fingerprint?.webExactQueries ?? []),
    ...config.webQueries,
  ];
  const baseWebQueryA = combinedWebQueries[page % combinedWebQueries.length]!;
  const baseWebQueryB = combinedWebQueries[(page + 1) % combinedWebQueries.length]!;
  const fpWebExact =
    fingerprint && fingerprint.webExactQueries.length > 0
      ? fingerprint.webExactQueries[page % fingerprint.webExactQueries.length]!
      : null;
  const webQueryA = providerDomainA
    ? `site:${providerDomainA} ${fpWebExact ?? config.providerSearchToken}`
    : baseWebQueryA;
  const webQueryB = providerDomainB
    ? `${config.definition.name} ${config.defaultBucket} ${providerDomainB}`
    : baseWebQueryB;

  const combinedDdgQueries = [
    ...(fingerprint?.webExactQueries ?? []),
    ...config.ddgQueries,
  ];
  const baseDdgQuery = combinedDdgQueries[page % combinedDdgQueries.length]!;
  const ddgQuery = providerDomainA
    ? `site:${providerDomainA} ${fpWebExact ?? config.definition.name}`
    : baseDdgQuery;

  const baseUrlscanQueryRaw = config.urlscanQueries[page % config.urlscanQueries.length]!;
  const baseUrlscanQuery = providerDomainA
    ? `(${baseUrlscanQueryRaw}) AND domain:${providerDomainA}`
    : baseUrlscanQueryRaw;

  const fpUrlscanPool = fingerprint?.urlscanQueries ?? [];
  const fpUrlscanRaw =
    fpUrlscanPool.length > 0 ? fpUrlscanPool[page % fpUrlscanPool.length]! : null;
  const fpUrlscanQuery = fpUrlscanRaw
    ? providerDomainA
      ? `(${fpUrlscanRaw}) AND domain:${providerDomainA}`
      : fpUrlscanRaw
    : null;

  const urlscanQueryB =
    fpUrlscanQuery ??
    (config.urlscanQueries.length > 1
      ? config.urlscanQueries[(page + 1) % config.urlscanQueries.length]!
      : null);

  const fpUrlscanExtra =
    fpUrlscanPool.length > 1
      ? providerDomainB
        ? `(${fpUrlscanPool[(page + 1) % fpUrlscanPool.length]!}) AND domain:${providerDomainB}`
        : fpUrlscanPool[(page + 1) % fpUrlscanPool.length]!
      : null;

  const gitlabQuery = config.gitlabQueries[page % config.gitlabQueries.length]!;
  const hfQuery = config.hfQueries[page % config.hfQueries.length]!;
  const bingFirstOffset = Math.floor(page / Math.max(combinedWebQueries.length, 1)) * 10 + 1;

  const shouldQueryGitlab = isAll || hasFree || providers.includes('gitlab_io');
  const shouldQueryHf = isAll || hasFree;

  const [
    forksHtmlA,
    forksHtmlB,
    forksHtmlC,
    searchReposBody,
    ghHtmlSearch,
    readmeMain,
    readmeMaster,
    urlscanHitsA,
    urlscanHitsB,
    urlscanHitsFpExtra,
    bingHtmlHits,
    bingRssHits,
    ddgHits,
    gitlabHits,
    hfHits,
  ] = await Promise.all([
    isOnlyGitlab
      ? Promise.resolve(null)
      : fetchPublicJsonOrText(
          `https://github.com/${primaryRepo}/forks?include=active&page=${forkHtmlPageA}`,
          htmlHeaders,
        ),
    isOnlyGitlab
      ? Promise.resolve(null)
      : fetchPublicJsonOrText(
          `https://github.com/${primaryRepo}/forks?include=active&page=${forkHtmlPageB}`,
          htmlHeaders,
        ),
    isOnlyGitlab
      ? Promise.resolve(null)
      : fetchPublicJsonOrText(
          `https://github.com/${primaryRepo}/forks?include=active&page=${forkHtmlPageC}`,
          htmlHeaders,
        ),
    isOnlyGitlab
      ? Promise.resolve(null)
      : fetchPublicJsonOrText(
          `https://api.github.com/search/repositories?q=${encodeURIComponent(searchQuery)}&sort=updated&per_page=100&page=${searchPage}`,
          ghApiHeaders,
        ),
    isOnlyGitlab
      ? Promise.resolve(null)
      : fetchPublicJsonOrText(
          `https://github.com/search?q=${encodeURIComponent(searchQuery.replace(/\bfork:true\b/gi, '').trim())}&type=repositories&p=${searchPage}`,
          htmlHeaders,
        ),
    page === 0
      ? fetchPublicJsonOrText(`https://raw.githubusercontent.com/${primaryRepo}/main/README.md`)
      : Promise.resolve(null),
    page === 0
      ? fetchPublicJsonOrText(`https://raw.githubusercontent.com/${primaryRepo}/master/README.md`)
      : Promise.resolve(null),
    searchUrlscanResults(baseUrlscanQuery),
    urlscanQueryB ? searchUrlscanResults(urlscanQueryB) : Promise.resolve([]),
    fpUrlscanExtra ? searchUrlscanResults(fpUrlscanExtra) : Promise.resolve([]),
    searchBingHtmlResults(webQueryA, bingFirstOffset),
    searchBingRssResults(webQueryB),
    searchDuckDuckGoHtmlResults(ddgQuery),
    shouldQueryGitlab ? searchGitLabMirrors(gitlabQuery, page) : Promise.resolve([]),
    shouldQueryHf && page === 0 ? searchHfSpaceMirrors(hfQuery) : Promise.resolve([]),
  ]);

  const readmeText = readmeMain || readmeMaster;
  if (readmeText) {
    sourcesChecked.push(`${primaryRepo} README.md`);
    const urlMatches = readmeText.match(/https?:\/\/[^\s"'<>)\]]+/gi) ?? [];
    for (const foundUrl of urlMatches) {
      if (
        /(?:discord\.gg|img\.shields\.io|shields\.io|github\.com|githubusercontent\.com|heroku\.com|render\.com\/deploy|app\.cyclic\.sh|railway\.app\/template|glitch\.com\/edit|replit\.com\/github|vercel\.com\/new|app\.netlify\.com\/start|jsdelivr\.net)/i.test(
          foundUrl,
        )
      ) {
        continue;
      }
      pushCandidate(foundUrl, `${sourceName} Mirror`, `${primaryRepo} README`, 'github_official');
    }
  }

  for (const [html, htmlPageNum] of [
    [forksHtmlA, forkHtmlPageA],
    [forksHtmlB, forkHtmlPageB],
    [forksHtmlC, forkHtmlPageC],
  ] as const) {
    if (!html) continue;
    sourcesChecked.push(`${primaryRepo} (Active Forks p.${htmlPageNum})`);
    const $ = cheerio.load(html);
    $('a[href]').each((_, el) => {
      const href = ($(el).attr('href') || '').trim();
      const match = href.match(/^\/([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+)$/);
      if (!match) return;
      const [, owner, repo] = match;
      const ownerLower = owner.toLowerCase();
      if (upstreamOwners.has(ownerLower) || NON_REPO_GITHUB_OWNERS.has(ownerLower)) {
        return;
      }
      pushGithubRepoDeployments(owner, repo, `Active fork of ${primaryRepo}`);
    });
  }

  if (ghHtmlSearch) {
    sourcesChecked.push(`GitHub Repositories: ${searchQuery}`);
    const $ = cheerio.load(ghHtmlSearch);
    $('a[href]').each((_, el) => {
      const href = ($(el).attr('href') || '').trim();
      const match = href.match(/^\/([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+)$/);
      if (!match) return;
      const [, owner, repo] = match;
      const ownerLower = owner.toLowerCase();
      if (upstreamOwners.has(ownerLower) || NON_REPO_GITHUB_OWNERS.has(ownerLower)) {
        return;
      }
      pushGithubRepoDeployments(owner, repo, `GitHub repo for ${sourceName}`);
    });
  }

  if (searchReposBody) {
    try {
      const parsed = JSON.parse(searchReposBody) as { items?: RepoSearchSummary[] };
      if (Array.isArray(parsed.items)) {
        sourcesChecked.push(`GitHub Search: ${searchQuery} (p.${searchPage})`);
        for (const item of parsed.items) {
          const fullName = item.full_name || `${primaryRepo} fork`;
          if (item.homepage && /^https?:\/\//i.test(item.homepage)) {
            pushCandidate(
              item.homepage,
              `${sourceName} · ${fullName}`,
              `Fork of ${primaryRepo}`,
              'github_official',
            );
          }
          if (item.description) {
            const descUrls = item.description.match(/https?:\/\/[^\s"'<>)\]]+/gi) ?? [];
            for (const u of descUrls) {
              pushCandidate(
                u,
                `${sourceName} · ${fullName}`,
                `Repo description`,
                'github_official',
              );
            }
          }
          if (item.has_pages && item.owner?.login && item.name) {
            pushGithubRepoDeployments(item.owner.login, item.name, 'Fork GitHub Pages');
          } else if (item.owner?.login && item.name) {
            const repoSlug = item.name.toLowerCase();
            if (!isAll || (!item.homepage && repoSlug.endsWith('.github.io'))) {
              pushGithubRepoDeployments(item.owner.login, item.name, 'GitHub Fork');
            }
          }
        }
      }
    } catch {
      // ignore invalid JSON
    }
  }

  // Tier 2: Whole-Web Discovery outside GitHub (urlscan.io code fingerprints + Bing + DDG + GitLab + HF + Community Hubs)
  const webDiscoveryItems: Array<{ url: string; title: string; engine: string }> = [];
  if (urlscanHitsFpExtra.length > 0 || (fpUrlscanQuery && urlscanHitsB.length > 0)) {
    sourcesChecked.push(`urlscan.io Identical Code Scan`);
    for (const h of [...urlscanHitsFpExtra, ...(fpUrlscanQuery ? urlscanHitsB : [])]) {
      webDiscoveryItems.push({ ...h, engine: 'urlscan.io Code Fingerprint' });
    }
  }
  if (urlscanHitsA.length > 0 || (!fpUrlscanQuery && urlscanHitsB.length > 0)) {
    sourcesChecked.push(`urlscan.io Web Fingerprint Scan`);
    for (const h of [...urlscanHitsA, ...(!fpUrlscanQuery ? urlscanHitsB : [])]) {
      webDiscoveryItems.push({ ...h, engine: 'urlscan.io Web Scan' });
    }
  }
  if (bingHtmlHits.length > 0) {
    sourcesChecked.push(`Bing Web: ${webQueryA}`);
    for (const h of bingHtmlHits) webDiscoveryItems.push({ ...h, engine: 'Bing Web' });
  }
  if (bingRssHits.length > 0) {
    sourcesChecked.push(`Bing RSS: ${webQueryB}`);
    for (const h of bingRssHits) webDiscoveryItems.push({ ...h, engine: 'Bing RSS' });
  }
  if (ddgHits.length > 0) {
    sourcesChecked.push(`DuckDuckGo Web: ${ddgQuery}`);
    for (const h of ddgHits) webDiscoveryItems.push({ ...h, engine: 'DuckDuckGo Web' });
  }
  if (gitlabHits.length > 0) {
    sourcesChecked.push(`GitLab Pages: ${gitlabQuery}`);
    for (const h of gitlabHits) webDiscoveryItems.push({ ...h, engine: 'GitLab Pages' });
  }
  if (hfHits.length > 0) {
    sourcesChecked.push(`Hugging Face Spaces: ${hfQuery}`);
    for (const h of hfHits) webDiscoveryItems.push({ ...h, engine: 'Hugging Face Spaces' });
  }

  const hubUrlsToCrawl: Array<{ url: string; title: string }> = [];
  const seenHubUrls = new Set<string>();

  for (const hit of webDiscoveryItems) {
    try {
      const host = new URL(hit.url).hostname.toLowerCase();
      if (host === 'github.com' || host.endsWith('.github.com')) continue;
    } catch {
      continue;
    }

    pushCandidate(
      hit.url,
      hit.title ? `${sourceName} · ${hit.title.slice(0, 60)}` : `${sourceName} Web Match`,
      hit.engine,
      'web_search',
    );

    if (
      hubUrlsToCrawl.length < MAX_WEB_HUBS_PER_ROUND &&
      !seenHubUrls.has(hit.url) &&
      isHubCandidate(hit.url, hit.title)
    ) {
      seenHubUrls.add(hit.url);
      hubUrlsToCrawl.push({ url: hit.url, title: hit.title });
    }
  }

  if (hubUrlsToCrawl.length > 0) {
    const crawledHubLinks = await Promise.all(
      hubUrlsToCrawl.map(async (hub) => ({
        hub,
        links: await extractLinksFromWebHub(hub.url),
      })),
    );
    for (const { hub, links } of crawledHubLinks) {
      if (links.length === 0) continue;
      let hubHost = 'Web Hub';
      try {
        hubHost = new URL(hub.url).hostname;
      } catch {
        // keep default
      }
      sourcesChecked.push(`Web Hub (${hubHost})`);
      for (const linkUrl of links) {
        pushCandidate(
          linkUrl,
          hub.title ? `${sourceName} · ${hub.title.slice(0, 48)}` : `${sourceName} Web Mirror`,
          `Web Hub (${hubHost})`,
          'web_search',
        );
      }
    }
  }

  return { candidates, sourcesChecked };
}

async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;

  async function next() {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx], idx);
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, () => next());
  await Promise.all(workers);
  return results;
}

export async function runSourceSearch(params: {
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
}): Promise<SourceSearchResponse> {
  const startTime = Date.now();
  let config: SourceConfig | null = null;
  if (isValidSourceId(params.sourceId)) {
    config = SOURCE_CONFIGS[params.sourceId];
  } else if (params.customSource) {
    config = buildCustomSourceConfig({
      ...params.customSource,
      id: params.customSource.id || params.sourceId,
    });
  }
  if (!config) {
    throw new Error('Invalid source or GitHub repository link.');
  }
  const source = config.definition;
  const query = (params.query ?? '').trim().slice(0, 120);
  const providers = normalizeHostProviderList(params.providers, params.provider);
  const provider: HostProviderFilter = providers.length === 1 ? providers[0]! : 'all';
  const startPage =
    typeof params.page === 'number' && Number.isFinite(params.page) && params.page >= 0
      ? Math.min(Math.floor(params.page), 40)
      : 0;
  const useremail =
    typeof params.useremail === 'string' && params.useremail.includes('@')
      ? params.useremail.trim()
      : DEFAULT_SECURLY_EMAIL;
  const extensionId =
    typeof params.extensionId === 'string' && params.extensionId.trim()
      ? params.extensionId.trim()
      : DEFAULT_EXTENSION_ID;

  const excludedHostsSet = new Set<string>();
  for (const h of params.excludeHosts ?? []) {
    if (typeof h === 'string' && h.trim()) {
      for (const variant of getHostVariants(h.trim())) {
        excludedHostsSet.add(variant);
      }
    }
  }
  const excludedUrlsSet = new Set<string>();
  for (const u of params.excludeUrls ?? []) {
    if (typeof u === 'string' && u.trim()) {
      excludedUrlsSet.add(u.trim().toLowerCase().replace(/\/$/, ''));
    }
  }

  const identicalCodeOnly = params.identicalCodeOnly !== false;
  const primaryRepo = config.githubRepos[0]!;
  const fingerprint = await resolveOriginalSourceFingerprint({
    cacheKey: `${source.id}:${primaryRepo.toLowerCase()}`,
    primaryRepo,
    officialMirrorUrls: config.officialMirrors.map((m) => m.url),
    fetchText: fetchPublicJsonOrText,
  });

  const verifiedEntries: Array<{ row: CheckedLinkResult; similarity: number }> = [];
  const allCheckedHosts = new Set<string>();
  const allCheckedUrls = new Set<string>();
  const sourcesChecked = new Set<string>();
  if (fingerprint) {
    sourcesChecked.add(
      `Original Code Fingerprint (${fingerprint.signalsCount} signals${fingerprint.isUnbuiltSource ? ', source template' : ''})`,
    );
  }
  let totalScanned = 0;
  let totalFilteredOut = 0;
  let shutDownFilteredCount = 0;
  let rejectedMismatchCount = 0;
  let githubMatchesCount = 0;
  let webMatchesCount = 0;
  let identicalMatchesCount = 0;
  let sourcePageCheckedCount = 0;
  let sourcePageMatchesCount = 0;
  let searchStage: 'source_page' | 'web_fallback' | 'web_search' =
    startPage === 0 ? 'source_page' : 'web_search';
  let lastUsedPage = startPage;
  const qLower = query.toLowerCase();

  const evaluateCandidateBatch = async (
    batch: SourceCandidate[],
    attemptTag: string | number,
    isSourcePageStage: boolean,
  ) => {
    for (const cand of batch) {
      for (const v of getHostVariants(cand.host)) {
        excludedHostsSet.add(v);
        allCheckedHosts.add(v);
      }
      excludedUrlsSet.add(cand.exactKey);
      allCheckedUrls.add(cand.exactKey);
    }

    const checkedBatch = await runWithConcurrency(
      batch,
      CONCURRENCY,
      async (
        cand,
        idx,
      ): Promise<{
        row: CheckedLinkResult;
        origin: DiscoveryOrigin;
        similarity: number;
        isIdenticalCode: boolean;
      } | null> => {
        try {
          const securly = await checkSecurlyFilter({
            useremail,
            host: cand.host,
            url: cand.url,
            extensionId,
          });
          totalScanned++;
          if (isSourcePageStage) sourcePageCheckedCount++;

          if (securly.status !== 'allowed') {
            totalFilteredOut++;
            return null;
          }

          const probe = await verifySourceSite(cand.url, config, fingerprint, identicalCodeOnly);
          if (probe.status === 'shutdown') {
            shutDownFilteredCount++;
            return null;
          }
          if (probe.status === 'mismatch') {
            rejectedMismatchCount++;
            return null;
          }

          // Re-verify provider filter after redirects so a redirect to another host never leaks through
          if (!matchesHostProviders(probe.finalHost, providers)) {
            rejectedMismatchCount++;
            return null;
          }

          const categorized = categorizeLink({
            url: cand.url,
            host: cand.host,
            label: `${cand.label} ${config.categoryKeywords}`,
            securlyCategories: securly.categories,
          });

          const finalBucket =
            categorized.bucket === 'other' || categorized.bucket === 'coding'
              ? config.defaultBucket
              : categorized.bucket;

          const displayLabel =
            probe.title && !/^loading/i.test(probe.title) && !cand.label.includes(probe.title)
              ? `${cand.label} (${probe.title})`
              : cand.label;

          const hostProviderLabel = detectHostProviderLabel(cand.host);
          const originTag =
            cand.origin === 'source_page'
              ? 'Source Page'
              : cand.origin === 'web_search'
                ? 'Web Match'
                : 'GitHub / Official';
          const originReason = probe.codeMatchLabel
            ? `${probe.codeMatchLabel} · ${originTag} · ${hostProviderLabel}`
            : `${originTag} · ${hostProviderLabel}`;

          return {
            origin: cand.origin,
            similarity: probe.codeSimilarity ?? 0,
            isIdenticalCode: probe.isIdenticalCode,
            row: {
              id: `src-${source.id}-${Date.now()}-${attemptTag}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
              input: cand.url,
              url: cand.url,
              host: cand.host,
              label: displayLabel,
              status: 'allowed',
              bucket: finalBucket,
              bucketReason: originReason,
              securlyCategories: securly.categories,
              detail: securly.detail,
              matched: securly.matched,
              raw: securly.raw,
              checkedAt: new Date().toISOString(),
            },
          };
        } catch {
          totalScanned++;
          if (isSourcePageStage) sourcePageCheckedCount++;
          totalFilteredOut++;
          return null;
        }
      },
    );

    for (const item of checkedBatch) {
      if (item && item.row.status === 'allowed') {
        verifiedEntries.push({ row: item.row, similarity: item.similarity });
        if (item.origin === 'source_page') {
          sourcePageMatchesCount++;
          githubMatchesCount++;
        } else if (item.origin === 'web_search') {
          webMatchesCount++;
        } else {
          githubMatchesCount++;
        }
        if (item.isIdenticalCode) {
          identicalMatchesCount++;
        }
      }
    }
  };

  // Stage 1: Check the source's own GitHub page, README, mirror files, releases & linked hubs FIRST
  if (startPage === 0) {
    const pageGathered = await gatherSourcePageCandidates(config, providers);
    for (const srcLabel of pageGathered.sourcesChecked) {
      sourcesChecked.add(srcLabel);
    }

    const unseenPageBatch: SourceCandidate[] = [];
    const seenBatchKeys = new Set<string>();
    for (const cand of pageGathered.candidates) {
      if (!matchesHostProviders(cand.host, providers)) continue;
      const variants = getHostVariants(cand.host);
      if (variants.some((v) => excludedHostsSet.has(v))) continue;
      if (excludedUrlsSet.has(cand.exactKey)) continue;
      if (seenBatchKeys.has(cand.exactKey)) continue;
      if (qLower) {
        const hay = `${cand.url} ${cand.label} ${cand.sourceDetail}`.toLowerCase();
        if (!hay.includes(qLower)) continue;
      }
      seenBatchKeys.add(cand.exactKey);
      unseenPageBatch.push(cand);
      if (unseenPageBatch.length >= MAX_CANDIDATES_PER_ROUND) break;
    }

    if (unseenPageBatch.length > 0) {
      await evaluateCandidateBatch(unseenPageBatch, 'page', true);
    }

    // Found unblocked links right on the source's own page — return them immediately without unnecessary web searches
    if (verifiedEntries.length > 0) {
      verifiedEntries.sort((a, b) => b.similarity - a.similarity);
      return {
        source,
        query,
        provider,
        providers,
        identicalCodeOnly,
        fingerprintSourceUrl: fingerprint?.sourceUrl ?? null,
        fingerprintSignalsCount: fingerprint?.signalsCount ?? 0,
        identicalMatchesCount,
        searchStage: 'source_page',
        sourcePageCheckedCount,
        sourcePageMatchesCount,
        page: 0,
        results: verifiedEntries.map((entry) => entry.row),
        scannedCount: totalScanned,
        filteredOutCount: totalFilteredOut,
        shutDownFilteredCount,
        rejectedMismatchCount,
        githubMatchesCount,
        webMatchesCount,
        checkedHosts: [...allCheckedHosts],
        checkedUrls: [...allCheckedUrls],
        sourcesChecked: [...sourcesChecked].slice(0, 16),
        useremail,
        extensionId,
      };
    }

    // Stage 1 found zero unblocked links on the source's page — automatically pivot to whole-web search
    searchStage = 'web_fallback';
  }

  // Stage 2: Take to the web to discover mirrors, forks, and identical-code clones across the internet
  const maxAttempts = providers.includes('all') ? 4 : 5;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (verifiedEntries.length >= TARGET_RESULTS) break;
    if (attempt > 0 && Date.now() - startTime > TOTAL_TIME_BUDGET_MS - 3500) break;

    const currentPage = startPage + attempt;
    lastUsedPage = currentPage;

    const gathered = await gatherCandidatesForRound(config, currentPage, providers, fingerprint);
    for (const srcLabel of gathered.sourcesChecked) {
      sourcesChecked.add(srcLabel);
    }

    const unseenGithub = new Map<string, SourceCandidate>();
    const unseenWeb = new Map<string, SourceCandidate>();

    for (const cand of gathered.candidates) {
      if (!matchesHostProviders(cand.host, providers)) continue;
      const variants = getHostVariants(cand.host);
      if (variants.some((v) => excludedHostsSet.has(v))) continue;
      if (excludedUrlsSet.has(cand.exactKey)) continue;
      if (unseenGithub.has(cand.exactKey) || unseenWeb.has(cand.exactKey)) continue;

      if (qLower) {
        const hay = `${cand.url} ${cand.label} ${cand.sourceDetail}`.toLowerCase();
        if (!hay.includes(qLower)) continue;
      }

      if (cand.origin === 'github_official' || cand.origin === 'source_page') {
        if (unseenGithub.size < MAX_GITHUB_BATCH + 40) {
          unseenGithub.set(cand.exactKey, cand);
        }
      } else if (unseenWeb.size < MAX_WEB_BATCH + 40) {
        unseenWeb.set(cand.exactKey, cand);
      }
    }

    const ghList = [...unseenGithub.values()];
    const webList = [...unseenWeb.values()];
    const batch: SourceCandidate[] = [];
    let gi = 0;
    let wi = 0;
    while (batch.length < MAX_CANDIDATES_PER_ROUND && (gi < ghList.length || wi < webList.length)) {
      if (gi < ghList.length && (gi < MAX_GITHUB_BATCH || wi >= webList.length)) {
        batch.push(ghList[gi++]!);
      }
      if (
        batch.length < MAX_CANDIDATES_PER_ROUND &&
        wi < webList.length &&
        (wi < MAX_WEB_BATCH || gi >= ghList.length)
      ) {
        batch.push(webList[wi++]!);
      }
      if (gi >= MAX_GITHUB_BATCH && wi >= MAX_WEB_BATCH) break;
    }

    if (batch.length === 0) continue;

    await evaluateCandidateBatch(batch, attempt, false);
  }

  verifiedEntries.sort((a, b) => b.similarity - a.similarity);
  const verifiedResults = verifiedEntries.map((entry) => entry.row);

  return {
    source,
    query,
    provider,
    providers,
    identicalCodeOnly,
    fingerprintSourceUrl: fingerprint?.sourceUrl ?? null,
    fingerprintSignalsCount: fingerprint?.signalsCount ?? 0,
    identicalMatchesCount,
    searchStage,
    sourcePageCheckedCount,
    sourcePageMatchesCount,
    page: lastUsedPage,
    results: verifiedResults,
    scannedCount: totalScanned,
    filteredOutCount: totalFilteredOut,
    shutDownFilteredCount,
    rejectedMismatchCount,
    githubMatchesCount,
    webMatchesCount,
    checkedHosts: [...allCheckedHosts],
    checkedUrls: [...allCheckedUrls],
    sourcesChecked: [...sourcesChecked].slice(0, 16),
    useremail,
    extensionId,
  };
}
