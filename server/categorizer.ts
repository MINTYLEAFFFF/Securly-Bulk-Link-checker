import type { LinkBucket } from '../src/types.ts';

interface CategorizeInput {
  url: string;
  host: string;
  label?: string;
  securlyCategories?: string[];
}

export interface CategorizeResult {
  bucket: LinkBucket;
  reason: string;
}

interface CategoryRuleSet {
  bucket: LinkBucket;
  securlyCategories?: string[];
  domains: string[];
  pattern: RegExp;
  tldSuffixes?: string[];
  domainReason: string;
}

function matchesDomain(hostLower: string, domains: string[]): boolean {
  return domains.some((entry) => {
    if (entry.includes('.')) {
      return hostLower === entry || hostLower.endsWith(`.${entry}`);
    }
    return hostLower.includes(entry);
  });
}

const PROXY_RULE: CategoryRuleSet = {
  bucket: 'proxy',
  securlyCategories: ['Proxy & VPN'],
  domains: [
    'rammerhead',
    'croxyproxy',
    'holyub',
    'interstellar',
    'ultraviolet',
    'voidnetwork',
    'proxysite',
    'hide.me',
    'kproxy',
    'whoer.net',
    'blockaway',
    'plainproxies',
    'vpnbook',
    'kazwire',
    'shuttleproxy',
    'dogeunblocker',
    'nebulaproxy',
    'metallic.eu.org',
    'incognitoproxy',
    'utopiaunblocker',
    'shadowbrowser',
    'phantomgames',
    'titaniumnetwork',
    'nordvpn.com',
    'expressvpn.com',
    'protonvpn.com',
    'mullvad.net',
    'surfshark.com',
    'windscribe.com',
    'psiphon.ca',
    'torproject.org',
  ],
  pattern:
    /\b(proxy|proxies|vpn|unblock|unblocker|anonymizer|rammerhead|ultraviolet|void[- ]?network|fern[- ]?proxy|interstellar|holyub|croxy|incognito|cloak|bypass|utopia|nebula|emerald|shuttle|asteroid|doge|metallic|artclass|cobalt|shadow|phantom|abyss|tidal|kazwire|titanium|womginx|alloy|corrosion|nodeunblocker|lightspeed[- ]?bypass)\b/i,
  domainReason: 'Matched proxy / unblocker domain signature',
};

const AI_RULE: CategoryRuleSet = {
  bucket: 'ai',
  securlyCategories: ['Artificial Intelligence'],
  domains: [
    'openai.com',
    'chatgpt.com',
    'claude.ai',
    'anthropic.com',
    'gemini.google.com',
    'aistudio.google.com',
    'bard.google.com',
    'notebooklm.google.com',
    'perplexity.ai',
    'character.ai',
    'poe.com',
    'huggingface.co',
    'deepseek.com',
    'grok.com',
    'x.ai',
    'copilot.microsoft.com',
    'midjourney.com',
    'civitai.com',
    'leonardo.ai',
    'ideogram.ai',
    'runwayml.com',
    'suno.com',
    'suno.ai',
    'udio.com',
    'elevenlabs.io',
    'phind.com',
    'you.com',
    'blackbox.ai',
    'janitorai.com',
    'crushon.ai',
    'spicychat.ai',
    'quillbot.com',
    'grammarly.com',
    'jasper.ai',
    'copy.ai',
    'writesonic.com',
    'mistral.ai',
    'cohere.com',
    'replicate.com',
    'together.ai',
    'groq.com',
    'ollama.com',
    'lmstudio.ai',
    'cursor.com',
    'cursor.sh',
    'v0.dev',
    'bolt.new',
    'lovable.dev',
    'meta.ai',
    'pi.ai',
    'krea.ai',
    'pika.art',
    'luma.ai',
    'lumalabs.ai',
    'heygen.com',
    'synthesia.io',
    'caktus.ai',
    'gauthmath.com',
    'question.ai',
    'studyx.ai',
    'answer.ai',
    'mindgrasp.ai',
    'gamma.app',
    'tome.app',
    'openrouter.ai',
    'deepai.org',
    'craiyon.com',
    'nightcafe.studio',
  ],
  tldSuffixes: ['.ai'],
  pattern:
    /\b(chatgpt|openai|claude|anthropic|gemini|perplexity|deepseek|midjourney|character\.ai|janitorai|huggingface|copilot|ollama|openrouter|suno|elevenlabs|mistral|groq|llm|chatbot|ai[- ]?chat|ai[- ]?writer|ai[- ]?tutor|ai[- ]?solver|ai[- ]?helper|ai[- ]?assistant|ai[- ]?image|ai[- ]?video|ai[- ]?voice|ai[- ]?generator|artificial intelligence|gpt-?4|gpt-?3|stable diffusion|text[- ]to[- ](?:image|video|speech))\b/i,
  domainReason: 'Matched AI platform domain signature',
};

const GAME_RULE: CategoryRuleSet = {
  bucket: 'game',
  securlyCategories: ['Games'],
  domains: [
    'poki.com',
    'coolmathgames.com',
    'crazygames.com',
    'now.gg',
    'itch.io',
    'roblox.com',
    'minecraft.net',
    'hoodamath.com',
    'mathplayground.com',
    'armorgames.com',
    'kongregate.com',
    'newgrounds.com',
    'addictinggames.com',
    'friv.com',
    'y8.com',
    'kizi.com',
    '1v1.lol',
    'krunker.io',
    'bloxd.io',
    'shellshock.io',
    'territorial.io',
    'agar.io',
    'slither.io',
    'diep.io',
    'paper-io.com',
    'smashkarts.io',
    'ev.io',
    'venge.io',
    'zombsroyale.io',
    'surviv.io',
    'gimkit.com',
    'blooket.com',
    'nitrotype.com',
    'scratch.mit.edu',
    'monkeytype.com',
    'chess.com',
    'lichess.org',
    'geoguessr.com',
    'nytimes.com/games',
    'selenite.cc',
    '3kh0.github.io',
    'monkeygg2.github.io',
    'shsgames.github.io',
    'ubg100.github.io',
    'ubg365.github.io',
    'classroom6x.gitlab.io',
    'unblockedgames',
    'steampowered.com',
    'store.steampowered.com',
    'epicgames.com',
    'xbox.com',
    'playstation.com',
    'nintendo.com',
    'ea.com',
    'riotgames.com',
    'fortnite.com',
    'valorant',
    'hoyoverse.com',
    'fandom.com',
    'curseforge.com',
    'modrinth.com',
  ],
  pattern:
    /\b(game|games|gaming|arcade|unblocked|play|poki|coolmath|crazygames|now\.gg|roblox|minecraft|eagler|eaglercraft|slope|1v1|itch\.io|hoodamath|mathplayground|emulator|gba|snes|nes|fnf|friday night|geometry dash|basketball|drift|clicker|cookie|shooter|agar\.io|slither\.io|krunker|shellshock|smashkarts|bloxd|territorial|diep|paper[- ]?io|wordle|chess|tetris|snake|retrobowl|bitlife|run ?3|moto ?x3m|vex|ovo|subwaysurfers|flappy|pacman|2048|monkeymart|stickman|sandbox|tycoon|parkour|selenite|3kh0|ubg)\b/i,
  domainReason: 'Matched gaming domain signature',
};

const MOVIE_RULE: CategoryRuleSet = {
  bucket: 'movie',
  securlyCategories: ['Streaming Media', 'Entertainment'],
  domains: [
    'netflix.com',
    'hulu.com',
    'disneyplus.com',
    'max.com',
    'hbomax.com',
    'primevideo.com',
    'peacocktv.com',
    'paramountplus.com',
    'appletv.apple.com',
    'tv.apple.com',
    'tubitv.com',
    'pluto.tv',
    'plex.tv',
    'crunchyroll.com',
    'funimation.com',
    'hidive.com',
    'youtube.com',
    'youtu.be',
    'twitch.tv',
    'kick.com',
    'vimeo.com',
    'dailymotion.com',
    'rumble.com',
    'odysee.com',
    'fmovies',
    'soap2day',
    '123movies',
    'sflix',
    'hdtoday',
    'braflix',
    'hianime',
    'aniwave',
    '9anime',
    'zoro.to',
    'vidsrc',
    'putlocker',
    'moviesjoy',
    'flixhq',
    'hurawatch',
    'imdb.com',
    'letterboxd.com',
    'rottentomatoes.com',
    'themoviedb.org',
    'mydramalist.com',
    'viki.com',
  ],
  pattern:
    /\b(movie|movies|film|films|cinema|watch|stream|streaming|tv|shows?|series|episode|anime|netflix|hulu|disney|primevideo|peacock|tubi|pluto|plex|crunchyroll|hianime|aniwave|9anime|fmovies|soap2day|123movies|sflix|hdtoday|braflix|vidsrc|putlocker|flix|youtube|vimeo|twitch|dailymotion|imdb|letterboxd|rotten ?tomatoes|cartoon|kdrama|dramacool)\b/i,
  domainReason: 'Matched movie / video streaming domain signature',
};

const ADULT_RULE: CategoryRuleSet = {
  bucket: 'adult',
  securlyCategories: ['Pornography', 'Nudity', 'Mature', 'Gambling', 'Dating'],
  domains: [
    'pornhub.com',
    'xvideos.com',
    'xnxx.com',
    'onlyfans.com',
    'chaturbate.com',
    'rule34.xxx',
    'e621.net',
    'nhentai.net',
    'stake.com',
    'draftkings.com',
    'fanduel.com',
    'bet365.com',
    'betmgm.com',
    'pokerstars.com',
    'tinder.com',
    'bumble.com',
    'hinge.co',
    'omegle',
  ],
  pattern: /\b(porn|nsfw|hentai|rule34|onlyfans|casino|gambling|betting|sportsbook|poker|slots|dating)\b/i,
  domainReason: 'Matched adult or gambling domain signature',
};

const MUSIC_RULE: CategoryRuleSet = {
  bucket: 'music',
  domains: [
    'spotify.com',
    'open.spotify.com',
    'music.apple.com',
    'music.youtube.com',
    'soundcloud.com',
    'bandcamp.com',
    'pandora.com',
    'tidal.com',
    'deezer.com',
    'genius.com',
    'last.fm',
    'musescore.com',
    'ultimate-guitar.com',
    'iheart.com',
    'audible.com',
    'mixcloud.com',
    'audiomack.com',
    'shazam.com',
    'music.amazon.com',
    'tunein.com',
  ],
  pattern: /\b(spotify|soundcloud|bandcamp|pandora|tidal|deezer|music|podcast|audio|lyrics|playlist|radio|mp3|album|soundtrack|beats)\b/i,
  domainReason: 'Matched music / audio domain signature',
};

const SOCIAL_RULE: CategoryRuleSet = {
  bucket: 'social',
  securlyCategories: ['Social Media', 'Chat & Messaging', 'Forums & Blogs'],
  domains: [
    'discord.com',
    'discord.gg',
    'discordapp.com',
    'reddit.com',
    'tiktok.com',
    'instagram.com',
    'twitter.com',
    'x.com',
    'facebook.com',
    'fb.com',
    'messenger.com',
    'snapchat.com',
    'pinterest.com',
    'tumblr.com',
    'threads.net',
    'bsky.app',
    'mastodon.social',
    'linkedin.com',
    'telegram.org',
    't.me',
    'whatsapp.com',
    'signal.org',
    'slack.com',
    'guilded.gg',
    'quora.com',
    '4chan.org',
    'spacehey.com',
    'padlet.com',
  ],
  pattern: /\b(discord|reddit|tiktok|instagram|snapchat|facebook|twitter|mastodon|bluesky|threads|tumblr|pinterest|whatsapp|telegram|social|forum|chatroom|messaging|community)\b/i,
  domainReason: 'Matched social / chat domain signature',
};

const CODING_RULE: CategoryRuleSet = {
  bucket: 'coding',
  domains: [
    'github.com',
    'gist.github.com',
    'gitlab.com',
    'bitbucket.org',
    'stackoverflow.com',
    'stackexchange.com',
    'codepen.io',
    'jsfiddle.net',
    'codesandbox.io',
    'stackblitz.com',
    'replit.com',
    'glitch.com',
    'developer.mozilla.org',
    'npmjs.com',
    'pypi.org',
    'crates.io',
    'packagist.org',
    'hub.docker.com',
    'docker.com',
    'vercel.com',
    'netlify.com',
    'render.com',
    'railway.app',
    'cloudflare.com',
    'leetcode.com',
    'hackerrank.com',
    'codewars.com',
    'codeforces.com',
    'w3schools.com',
    'freecodecamp.org',
    'geeksforgeeks.org',
    'codecademy.com',
    'dev.to',
    'hashnode.dev',
    'typescriptlang.org',
    'react.dev',
    'nodejs.org',
    'python.org',
    'rust-lang.org',
    'go.dev',
  ],
  pattern: /\b(github|gitlab|stackoverflow|codepen|codesandbox|stackblitz|replit|leetcode|hackerrank|w3schools|freecodecamp|geeksforgeeks|programming|coding|developer|devtools|javascript|typescript|python|tutorial|docs|api)\b/i,
  domainReason: 'Matched coding / developer domain signature',
};

const EDUCATION_RULE: CategoryRuleSet = {
  bucket: 'education',
  securlyCategories: ['Education'],
  domains: [
    'khanacademy.org',
    'wikipedia.org',
    'wikimedia.org',
    'wiktionary.org',
    'quizlet.com',
    'kahoot.it',
    'kahoot.com',
    'duolingo.com',
    'coursera.org',
    'edx.org',
    'udemy.com',
    'brilliant.org',
    'desmos.com',
    'geogebra.org',
    'wolframalpha.com',
    'symbolab.com',
    'photomath.com',
    'classroom.google.com',
    'instructure.com',
    'schoology.com',
    'blackboard.com',
    'clever.com',
    'ixl.com',
    'brainpop.com',
    'britannica.com',
    'merriam-webster.com',
    'dictionary.com',
    'thesaurus.com',
    'scholar.google.com',
    'arxiv.org',
    'jstor.org',
    'pubmed.ncbi.nlm.nih.gov',
    'nasa.gov',
    'nationalgeographic.com',
    'ted.com',
    'mit.edu',
    'stanford.edu',
    'harvard.edu',
    'code.org',
    'typing.com',
    'typingclub.com',
    'ck12.org',
    'openstax.org',
    'studocu.com',
    'chegg.com',
    'coursehero.com',
    'sparknotes.com',
    'litcharts.com',
  ],
  tldSuffixes: ['.edu'],
  pattern: /\b(khanacademy|wikipedia|quizlet|kahoot|duolingo|coursera|desmos|wolfram|symbolab|classroom|schoology|canvas|britannica|textbook|study|homework|curriculum|worksheet|lesson|math|science|biology|chemistry|physics|history|flashcards|encyclopedia|university|college|academy)\b/i,
  domainReason: 'Matched education / reference domain signature',
};

const CLOUD_RULE: CategoryRuleSet = {
  bucket: 'cloud',
  securlyCategories: ['File Sharing'],
  domains: [
    'drive.google.com',
    'docs.google.com',
    'dropbox.com',
    'onedrive.live.com',
    '1drv.ms',
    'box.com',
    'icloud.com',
    'mega.nz',
    'mediafire.com',
    'wetransfer.com',
    'pastebin.com',
    'hastebin.com',
    'ghostbin.co',
    'gofile.io',
    'pixeldrain.com',
    'krakenfiles.com',
    'catbox.moe',
    'anonfiles',
    'sendspace.com',
    '4shared.com',
    'zippyshare',
    'imgur.com',
    'flickr.com',
    'notion.so',
    'notion.site',
    'airtable.com',
    'trello.com',
    'figma.com',
    'canva.com',
  ],
  pattern: /\b(dropbox|onedrive|mediafire|wetransfer|pastebin|gofile|pixeldrain|imgur|cloud[- ]?storage|file[- ]?share|file[- ]?host|download|mirror|archive)\b/i,
  domainReason: 'Matched cloud / file storage domain signature',
};

const SHOPPING_RULE: CategoryRuleSet = {
  bucket: 'shopping',
  securlyCategories: ['Shopping'],
  domains: [
    'amazon.com',
    'amzn.to',
    'ebay.com',
    'walmart.com',
    'target.com',
    'etsy.com',
    'bestbuy.com',
    'aliexpress.com',
    'temu.com',
    'shein.com',
    'nike.com',
    'adidas.com',
    'stockx.com',
    'goat.com',
    'newegg.com',
    'microcenter.com',
    'costco.com',
    'homedepot.com',
    'lowes.com',
    'ikea.com',
    'wayfair.com',
    'shopify.com',
    'sephora.com',
    'ulta.com',
    'gamestop.com',
    'uniqlo.com',
    'zara.com',
    'craigslist.org',
    'mercari.com',
    'poshmark.com',
    'depop.com',
  ],
  pattern: /\b(amazon|ebay|walmart|target|etsy|bestbuy|aliexpress|temu|shein|stockx|newegg|shop|store|merch|ecommerce|buy|cart|checkout|deal|coupon)\b/i,
  domainReason: 'Matched shopping / e-commerce domain signature',
};

const SPORTS_RULE: CategoryRuleSet = {
  bucket: 'sports',
  securlyCategories: ['Sports'],
  domains: [
    'espn.com',
    'nba.com',
    'nfl.com',
    'mlb.com',
    'nhl.com',
    'fifa.com',
    'uefa.com',
    'premierleague.com',
    'bleacherreport.com',
    'cbssports.com',
    'sports.yahoo.com',
    'ncaa.com',
    'formula1.com',
    'ufc.com',
    'pgatour.com',
    'strava.com',
    'pro-football-reference.com',
    'basketball-reference.com',
    'baseball-reference.com',
    'transfermarkt.com',
    'flashscore.com',
    'sofascore.com',
    'maxpreps.com',
    'hudl.com',
  ],
  pattern: /\b(espn|nba|nfl|mlb|nhl|fifa|uefa|ncaa|ufc|formula1|f1|sports|soccer|football|baseball|hockey|tennis|golf|scoreboard|standings|playoffs|athletics)\b/i,
  domainReason: 'Matched sports domain signature',
};

const NEWS_RULE: CategoryRuleSet = {
  bucket: 'news',
  securlyCategories: ['News'],
  domains: [
    'cnn.com',
    'bbc.com',
    'bbc.co.uk',
    'nytimes.com',
    'reuters.com',
    'apnews.com',
    'npr.org',
    'washingtonpost.com',
    'theguardian.com',
    'wsj.com',
    'bloomberg.com',
    'forbes.com',
    'businessinsider.com',
    'cnbc.com',
    'foxnews.com',
    'nbcnews.com',
    'cbsnews.com',
    'abcnews.go.com',
    'usatoday.com',
    'latimes.com',
    'axios.com',
    'politico.com',
    'theverge.com',
    'techcrunch.com',
    'wired.com',
    'arstechnica.com',
    'ign.com',
    'kotaku.com',
    'polygon.com',
    'pcgamer.com',
    'time.com',
    'theatlantic.com',
    'economist.com',
    'pbs.org',
    'news.ycombinator.com',
  ],
  pattern: /\b(news|breaking|headline|journal|gazette|times|tribune|reuters|apnews|bloomberg|forbes|techcrunch|theverge|wired|arstechnica|kotaku|polygon)\b/i,
  domainReason: 'Matched news / media domain signature',
};

const FINANCE_RULE: CategoryRuleSet = {
  bucket: 'finance',
  securlyCategories: ['Finance'],
  domains: [
    'paypal.com',
    'venmo.com',
    'cash.app',
    'stripe.com',
    'coinbase.com',
    'binance.com',
    'kraken.com',
    'robinhood.com',
    'tradingview.com',
    'finance.yahoo.com',
    'marketwatch.com',
    'investing.com',
    'chase.com',
    'bankofamerica.com',
    'wellsfargo.com',
    'capitalone.com',
    'fidelity.com',
    'schwab.com',
    'vanguard.com',
    'nerdwallet.com',
    'creditkarma.com',
    'coingecko.com',
    'coinmarketcap.com',
    'etherscan.io',
  ],
  pattern: /\b(paypal|venmo|coinbase|binance|robinhood|tradingview|bitcoin|ethereum|crypto|blockchain|finance|banking|stock|stocks|invest|portfolio|mortgage|wallet)\b/i,
  domainReason: 'Matched finance / crypto domain signature',
};

const READING_RULE: CategoryRuleSet = {
  bucket: 'reading',
  domains: [
    'webtoons.com',
    'mangadex.org',
    'tapas.io',
    'archiveofourown.org',
    'wattpad.com',
    'fanfiction.net',
    'goodreads.com',
    'gutenberg.org',
    'archive.org',
    'openlibrary.org',
    'medium.com',
    'substack.com',
    'royalroad.com',
    'scribd.com',
    'scribblehub.com',
    'webnovel.com',
    'viz.com',
    'mangaplus.shueisha.co.jp',
    'readcomiconline',
    'comicvine.gamespot.com',
    'audible.com',
  ],
  pattern: /\b(webtoon|manga|manhwa|comic|comics|novel|lightnovel|fanfic|wattpad|goodreads|gutenberg|ebook|epub|audiobook|substack|medium|ao3|library|books?)\b/i,
  domainReason: 'Matched books / comics / reading domain signature',
};

const ORDERED_RULES: ReadonlyArray<CategoryRuleSet> = [
  PROXY_RULE,
  AI_RULE,
  GAME_RULE,
  MOVIE_RULE,
  ADULT_RULE,
  MUSIC_RULE,
  SOCIAL_RULE,
  CODING_RULE,
  EDUCATION_RULE,
  CLOUD_RULE,
  SHOPPING_RULE,
  SPORTS_RULE,
  NEWS_RULE,
  FINANCE_RULE,
  READING_RULE,
];

function evaluateRule(
  rule: CategoryRuleSet,
  hostLower: string,
  combined: string,
  securlyCats: string[],
): CategorizeResult | null {
  if (rule.securlyCategories) {
    const matchedSecurly = rule.securlyCategories.find((cat) => securlyCats.includes(cat));
    if (matchedSecurly) {
      return { bucket: rule.bucket, reason: `Securly category: ${matchedSecurly}` };
    }
  }
  if (matchesDomain(hostLower, rule.domains)) {
    return { bucket: rule.bucket, reason: rule.domainReason };
  }
  if (rule.tldSuffixes?.some((suffix) => hostLower.endsWith(suffix))) {
    const suffix = rule.tldSuffixes.find((s) => hostLower.endsWith(s))!;
    return { bucket: rule.bucket, reason: `Matched ${suffix} domain` };
  }
  const keywordMatch = combined.match(rule.pattern);
  if (keywordMatch) {
    return { bucket: rule.bucket, reason: `Matched keyword: "${keywordMatch[0]}"` };
  }
  return null;
}

export function categorizeLink(input: CategorizeInput): CategorizeResult {
  const securlyCats = input.securlyCategories ?? [];
  const hostLower = input.host.toLowerCase();
  const combined = `${input.label ?? ''} ${input.url}`.toLowerCase();

  // Pass 1: Explicit domain signature across all categories (highest precision)
  for (const rule of ORDERED_RULES) {
    if (matchesDomain(hostLower, rule.domains)) {
      return { bucket: rule.bucket, reason: rule.domainReason };
    }
  }

  // Pass 2: Securly decoded category taxonomy
  for (const rule of ORDERED_RULES) {
    if (rule.securlyCategories) {
      const matchedSecurly = rule.securlyCategories.find((cat) => securlyCats.includes(cat));
      if (matchedSecurly) {
        return { bucket: rule.bucket, reason: `Securly category: ${matchedSecurly}` };
      }
    }
  }

  // Pass 3: TLD suffix & keyword matching across all categories
  for (const rule of ORDERED_RULES) {
    const result = evaluateRule(rule, hostLower, combined, securlyCats);
    if (result) return result;
  }

  // Pass 4: Fallback to Other (noting Securly category if available)
  if (securlyCats.length > 0) {
    return { bucket: 'other', reason: `Securly category: ${securlyCats[0]}` };
  }
  return { bucket: 'other', reason: 'No specific category matched' };
}
