export interface ParsedLinkInput {
  url: string;
  label?: string;
}

const MARKDOWN_LINK_RE = /\[([^\]]+)\]\(((?:https?:\/\/)?[^)\s]+)\)/gi;
const FULL_URL_RE = /https?:\/\/[^\s<>"'`()\[\]{},;]+/gi;
const BARE_DOMAIN_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9-]{1,63})*\.[a-z]{2,14}(?::\d{2,5})?(?:[/?#][^\s<>"'`()\[\]]*)?$/i;

const NON_DOMAIN_FILE_TLDS = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'svg',
  'webp',
  'ico',
  'css',
  'js',
  'mjs',
  'ts',
  'tsx',
  'jsx',
  'json',
  'xml',
  'pdf',
  'zip',
  'txt',
  'md',
  'csv',
  'html',
  'htm',
  'mp3',
  'mp4',
]);

const TRACKING_PARAM_EXACT = new Set([
  'fbclid',
  'gclid',
  'gclsrc',
  'dclid',
  'gbraid',
  'wbraid',
  'msclkid',
  'ttclid',
  'twclid',
  'li_fat_id',
  'yclid',
  'mc_cid',
  'mc_eid',
  'igshid',
  'igsh',
  'si',
  '_ga',
  '_gl',
  '_hsenc',
  '_hsmi',
  'hsctatracking',
  'mkt_tok',
  'vero_conv',
  'vero_id',
  'oly_enc_id',
  'oly_anon_id',
  'wickedid',
  'epik',
  'ref_src',
  'ref_url',
  'spm',
  'irclickid',
  'cmpid',
  'ncid',
  's_kwcid',
  'rb_clickid',
  'sr_share',
  'zanpid',
  'sc_channel',
  'sc_campaign',
  'sc_content',
  'sc_medium',
  'sc_outcome',
  'sc_geo',
  'sc_country',
]);

function isTrackingParam(key: string): boolean {
  const lower = key.toLowerCase();
  return lower.startsWith('utm_') || TRACKING_PARAM_EXACT.has(lower);
}

function cleanTrailingPunctuation(value: string): string {
  return value.trim().replace(/[),.;'">\]]+$/g, '');
}

function isLikelyBareDomain(candidate: string): boolean {
  if (!BARE_DOMAIN_RE.test(candidate) || candidate.includes('@')) return false;
  const hostOnly = candidate.split(/[/?#:]/)[0]?.toLowerCase() ?? '';
  const tld = hostOnly.split('.').pop() ?? '';
  return !NON_DOMAIN_FILE_TLDS.has(tld);
}

function unwrapKnownRedirect(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    if (
      (u.hostname === 'www.google.com' || u.hostname === 'google.com') &&
      u.pathname === '/url'
    ) {
      const target = u.searchParams.get('q') || u.searchParams.get('url');
      if (target && /^https?:\/\//i.test(target)) {
        return target;
      }
    }
    if (u.hostname === 'l.facebook.com' && u.pathname === '/l.php') {
      const target = u.searchParams.get('u');
      if (target && /^https?:\/\//i.test(target)) {
        return target;
      }
    }
  } catch {
    // ignore
  }
  return rawUrl;
}

/**
 * Sanitizes a raw URL or bare domain string by:
 * 1. Adding an `https://` prefix when no `http://` or `https://` scheme is present.
 * 2. Unwrapping Google/Facebook redirect links.
 * 3. Removing common tracking query parameters (utm_*, fbclid, gclid, si, etc.).
 */
export function sanitizeUrl(raw: string): string | null {
  let cleaned = cleanTrailingPunctuation(raw);
  if (!cleaned) return null;

  if (cleaned.startsWith('//')) {
    cleaned = `https:${cleaned}`;
  } else if (!/^https?:\/\//i.test(cleaned)) {
    cleaned = `https://${cleaned}`;
  }

  try {
    const unwrapped = unwrapKnownRedirect(cleaned);
    const parsed = new URL(unwrapped);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!parsed.hostname || !parsed.hostname.includes('.')) return null;

    const keysToDelete: string[] = [];
    parsed.searchParams.forEach((_, key) => {
      if (isTrackingParam(key)) {
        keysToDelete.push(key);
      }
    });
    for (const key of keysToDelete) {
      parsed.searchParams.delete(key);
    }

    if (parsed.pathname === '/' && !parsed.search && !parsed.hash) {
      return parsed.origin;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Sanitizes all URLs and bare domains inside the Bulk Link Check text box
 * in-place while preserving line structure and comments.
 */
export function sanitizeBulkInputText(rawText: string): string {
  return rawText
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) return line;

      // Sanitize markdown links first, masking them temporarily so bare-domain pass won't alter labels
      const mdPlaceholders: string[] = [];
      let updated = line.replace(MARKDOWN_LINK_RE, (full, label: string, rawUrl: string) => {
        const sanitized = sanitizeUrl(rawUrl);
        const token = `__MD_LINK_${mdPlaceholders.length}__`;
        mdPlaceholders.push(sanitized ? `[${label}](${sanitized})` : full);
        return token;
      });

      // Sanitize full URLs
      updated = updated.replace(FULL_URL_RE, (rawUrl) => {
        return sanitizeUrl(rawUrl) ?? rawUrl;
      });

      // Sanitize bare domain tokens (without already having a protocol)
      updated = updated
        .split(/(\s+|,|;)/)
        .map((part) => {
          if (
            !part ||
            /^(\s+|,|;)$/.test(part) ||
            /^https?:\/\//i.test(part) ||
            /^__MD_LINK_\d+__$/.test(part)
          ) {
            return part;
          }
          const leadingMatch = part.match(/^([-*•\d.)]*)(.+)$/);
          const prefix = leadingMatch?.[1] ?? '';
          const body = leadingMatch?.[2] ?? part;
          const stripped = cleanTrailingPunctuation(body);
          if (isLikelyBareDomain(stripped)) {
            const sanitized = sanitizeUrl(stripped);
            if (sanitized) {
              return `${prefix}${sanitized}`;
            }
          }
          return part;
        })
        .join('');

      mdPlaceholders.forEach((value, idx) => {
        updated = updated.replace(`__MD_LINK_${idx}__`, value);
      });

      return updated;
    })
    .join('\n');
}

function isSameUrlOrHostLabel(label: string, sanitizedUrl: string): boolean {
  const clean = label.trim().toLowerCase().replace(/\/+$/, '');
  const normUrl = sanitizedUrl.toLowerCase().replace(/\/+$/, '');
  if (clean === normUrl) return true;
  try {
    const parsed = new URL(sanitizedUrl);
    const noProto = normUrl.replace(/^https?:\/\//, '');
    return clean === noProto || clean === parsed.hostname.toLowerCase();
  } catch {
    return false;
  }
}

/**
 * Extracts and registers hyperlinks from rich clipboard HTML (such as text copied
 * from Google Docs, Google Sheets, Notion, or webpages), falling back to plain text
 * and text/uri-list when no HTML anchors are present.
 */
export function extractBulkTextFromClipboard(params: {
  plainText: string;
  htmlText?: string;
  uriList?: string;
}): string {
  const { plainText, htmlText = '', uriList = '' } = params;

  if (htmlText && typeof DOMParser !== 'undefined' && /<a\b/i.test(htmlText)) {
    try {
      const doc = new DOMParser().parseFromString(htmlText, 'text/html');
      doc.querySelectorAll('script, style, meta, title, noscript').forEach((el) => el.remove());

      let replacedAnchorCount = 0;
      doc.querySelectorAll('a[href]').forEach((anchor) => {
        const rawHref = anchor.getAttribute('href')?.trim() ?? '';
        if (!rawHref || /^(mailto:|tel:|javascript:|data:|about:|blob:|#)/i.test(rawHref)) {
          return;
        }
        const sanitized = sanitizeUrl(rawHref);
        if (!sanitized) return;

        const cleanLabel = (anchor.textContent ?? '').replace(/[\[\]\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
        const formatted =
          cleanLabel && !isSameUrlOrHostLabel(cleanLabel, sanitized)
            ? `[${cleanLabel}](${sanitized})`
            : sanitized;

        anchor.replaceWith(doc.createTextNode(formatted));
        replacedAnchorCount++;
      });

      if (replacedAnchorCount > 0) {
        doc.querySelectorAll('br').forEach((br) => br.replaceWith(doc.createTextNode('\n')));
        doc.querySelectorAll('td, th').forEach((cell) => {
          cell.appendChild(doc.createTextNode(' '));
        });
        doc
          .querySelectorAll('p, div, li, tr, h1, h2, h3, h4, h5, h6, blockquote')
          .forEach((block) => {
            block.appendChild(doc.createTextNode('\n'));
          });

        const extracted = (doc.body?.textContent ?? '')
          .replace(/\r\n/g, '\n')
          .replace(/[ \t]+\n/g, '\n')
          .replace(/\n{3,}/g, '\n\n')
          .trim();

        if (extracted) {
          return sanitizeBulkInputText(extracted);
        }
      }
    } catch {
      // Fall through to plainText / uriList
    }
  }

  if (uriList.trim()) {
    const uriLines = uriList
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'))
      .map((l) => sanitizeUrl(l))
      .filter((u): u is string => Boolean(u));
    if (uriLines.length > 0 && parseBulkLinks(plainText).length === 0) {
      return uriLines.join('\n');
    }
  }

  return sanitizeBulkInputText(plainText);
}

export function parseBulkLinks(rawText: string): ParsedLinkInput[] {
  const seen = new Map<string, ParsedLinkInput>();

  // 1. Extract markdown links [Label](https://...) or [Label](domain.com)
  for (const match of rawText.matchAll(MARKDOWN_LINK_RE)) {
    const label = match[1]?.trim();
    const rawTarget = match[2] ?? '';
    if (!/^https?:\/\//i.test(rawTarget) && !isLikelyBareDomain(rawTarget)) {
      continue;
    }
    const url = sanitizeUrl(rawTarget);
    if (url && !seen.has(url)) {
      seen.set(url, { url, label });
    }
  }

  // 2. Process line by line to preserve plain URLs and bare domains
  const lines = rawText.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    // Remove already-parsed markdown links before scanning plain tokens on this line
    const withoutMarkdown = trimmed.replace(MARKDOWN_LINK_RE, ' ');
    if (!withoutMarkdown.trim()) continue;

    // Split on whitespace, commas, or semicolons
    const tokens = withoutMarkdown.split(/[\s,;]+/);
    let foundOnLine = false;

    for (const token of tokens) {
      if (!token) continue;
      if (/^https?:\/\//i.test(token)) {
        const url = sanitizeUrl(token);
        if (url && !seen.has(url)) {
          seen.set(url, { url });
        }
        foundOnLine = true;
      } else {
        const stripped = cleanTrailingPunctuation(token.replace(/^[-*•\d.)]+/, ''));
        if (isLikelyBareDomain(stripped)) {
          const url = sanitizeUrl(stripped);
          if (url && !seen.has(url)) {
            seen.set(url, { url });
          }
          foundOnLine = true;
        }
      }
    }

    if (!foundOnLine) {
      for (const match of withoutMarkdown.matchAll(FULL_URL_RE)) {
        const url = sanitizeUrl(match[0]);
        if (url && !seen.has(url)) {
          seen.set(url, { url });
        }
      }
    }
  }

  return [...seen.values()];
}

export const SAMPLE_BULK_LINKS = [
  'https://coolmathgames.com',
  'https://poki.com',
  'https://rammerhead.org',
  'https://croxyproxy.com',
  'https://chatgpt.com',
  'https://claude.ai',
  'https://perplexity.ai',
  'https://netflix.com',
  'https://youtube.com',
  'https://spotify.com',
  'https://discord.com',
  'https://github.com',
  'https://khanacademy.org',
  'https://amazon.com',
].join('\n');
