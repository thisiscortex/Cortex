/**
 * Navigation-intent detection for the Cortex internal browser.
 *
 * The renderer pre-navigates the internal browser before a turn reaches the
 * engine, which is also what *starts* a closed browser (`navigate` and `start`
 * are the same route action). Text turns hit that path often enough that the
 * model almost always sees a running browser.
 *
 * Live-voice transcripts do not: they arrive without punctuation, without the
 * word "browser", and with spoken hostnames ("you tube dot com"). Detection had
 * to name the browser explicitly and match a dotted host, so voice turns never
 * pre-navigated, the browser stayed closed, and the model truthfully reported
 * "the browser is not open" instead of opening it.
 *
 * `spoken: true` relaxes the browser keyword and normalizes dictated URLs, but
 * deliberately keeps the loose bare-word fallback keyword-gated: without it,
 * "open the file" would navigate to `file`.
 */

const BROWSER_NAMED = /\b(internal\s+browser|browser|webview|web\s+view|web\s+preview)\b/i;
const NAVIGATE_VERB = /\b(open|open\s+up|access|visit|load|go\s+to|navigate|browse|pull\s+up|bring\s+up)\b/i;
const URL_LIKE = /https?:\/\/[^\s)]+|(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s)]*)?/i;
/**
 * Every optional group consumes its own trailing whitespace. The original form
 * left them bare, so "open the browser" let the second verb alternative match
 * the "browse" inside "browser" and captured the leftover "r" as a hostname.
 */
const BARE_TARGET =
  /\b(?:open|access|visit|load|go\s+to|navigate\s+to|browse)\s+(?:(?:your|the|my)\s+)?(?:internal\s+)?(?:(?:browser|webview|web\s+view|web\s+preview)\s*)?(?:and\s+)?(?:(?:open|access|visit|load|go\s+to|navigate\s+to|browse)\s+)?(?:to\s+)?([a-z0-9][\w.-]*)/i;
const BARE_TARGET_STOPWORD = /^(your|the|my|internal|browser|webview|web|preview)$/i;

/**
 * Sites common enough in speech to resolve without a dictated hostname. Speech
 * recognition splits compound names ("you tube"), so each alias tolerates an
 * internal space.
 */
const SITE_ALIASES: ReadonlyArray<readonly [RegExp, string]> = [
  [/\byou\s?tube\b/i, 'https://www.youtube.com'],
  [/\bgoogle\b/i, 'https://www.google.com'],
  [/\bgit\s?hub\b/i, 'https://github.com'],
  [/\bg\s?mail\b/i, 'https://mail.google.com'],
  [/\bchat\s?g\s?p\s?t\b/i, 'https://chatgpt.com'],
  [/\bfacebook\b/i, 'https://www.facebook.com'],
  [/\b(?:twitter|x\.com)\b/i, 'https://x.com'],
  [/\breddit\b/i, 'https://www.reddit.com'],
  [/\bwikipedia\b/i, 'https://www.wikipedia.org'],
  [/\blinked\s?in\b/i, 'https://www.linkedin.com'],
];

/**
 * Common spoken top-level domains, so "example dot com" rejoins as
 * "example.com". The leading \s* matters: without it the host keeps a space
 * ("example .com") and no longer looks like a URL.
 */
const SPOKEN_TLD = /\s*\bdot\s+(com|net|org|io|dev|ai|co|app|edu|gov|vn|uk|me|sh)\b/gi;

/**
 * Rewrites dictated URL fragments into parseable text. Only ever applied to a
 * throwaway copy used for target extraction, never to the user's prompt.
 */
export function normalizeSpokenUrlText(text: string): string {
  return String(text || '')
    // "double u double u double u" / "w w w" → www
    .replace(/\b(?:double\s*u[\s,]*){3}/gi, 'www ')
    .replace(/\b(?:w[\s.,]+){2}w\b/gi, 'www')
    .replace(SPOKEN_TLD, '.$1')
    .replace(/\s+dot\s+/gi, '.')
    .replace(/\bdot\s+/gi, '.')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface NavigationIntentOptions {
  /** Transcribed speech: relax the browser keyword and normalize spoken URLs. */
  spoken?: boolean;
}

/** A pre-navigation is safe only when one destination owns the request. For
 * multi-source research, choosing the first named site mutates the user's
 * active tab before the executor can plan tabs or preserve browser state. */
export function isMultiSourceBrowserRequest(
  text: string,
  options: NavigationIntentOptions = {},
): boolean {
  const raw = options.spoken ? normalizeSpokenUrlText(String(text || '')) : String(text || '');
  const source = raw.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const sources = new Set<string>();

  for (const match of source.matchAll(/https?:\/\/[^\s),]+|(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s),]*)?/g)) {
    const candidate = match[0].replace(/[.,!?]+$/, '');
    try {
      const url = new URL(candidate.includes('://') ? candidate : `https://${candidate}`);
      sources.add(url.hostname.replace(/^www\./, ''));
    } catch { /* a malformed spoken host is handled by the ordinary target parser */ }
  }
  if (/\bcoin\s*market\s*cap\b|\bcoinmarketcap\b/.test(source)) sources.add('coinmarketcap.com');
  if (/\breuters\b/.test(source)) sources.add('reuters.com');
  if (/\btwitter\b|\bx\.com\b|(?:^|[^a-z0-9])(?:tren\s+)?x(?:[^a-z0-9]|$)/.test(source)) sources.add('x.com');
  if (/\b(?:official|chinh\s+thuc)\b[^.\n]{0,80}\b(?:project|projects|du\s+an|announcement|announcements|thong\s+bao|channel|channels|kenh)\b/.test(source)) {
    sources.add('official-project-sources');
  }
  return sources.size >= 2;
}

/**
 * Returns the URL/host the user asked the internal browser to open, or null when
 * the text is not a navigation request.
 */
export function inferInternalBrowserNavigationTarget(
  text: string,
  options: NavigationIntentOptions = {},
): string | null {
  const raw = String(text || '');
  const source = options.spoken ? normalizeSpokenUrlText(raw) : raw;
  const namesBrowser = BROWSER_NAMED.test(source);
  const navigates = NAVIGATE_VERB.test(source);
  if (!navigates) return null;
  // Text turns keep requiring the browser to be named; a bare "open foo.com" in
  // a coding chat usually means a file or a link, not a browser navigation.
  if (!namesBrowser && !options.spoken) return null;

  const explicitUrl = source.match(URL_LIKE)?.[0];
  if (explicitUrl) return explicitUrl.replace(/[.,!?]+$/, '');

  for (const [pattern, url] of SITE_ALIASES) {
    if (pattern.test(source)) return url;
  }

  // Loose single-word fallback. Only safe when the browser was named, since it
  // will happily treat any noun after "open" as a host.
  if (!namesBrowser) return null;
  const target = source.match(BARE_TARGET)?.[1];
  if (!target || BARE_TARGET_STOPWORD.test(target)) return null;
  return target;
}

/**
 * True when the request plausibly needs the internal browser to act, not just
 * to be described. Used to keep voice turns on a capable model instead of the
 * fastest conversational one.
 */
export function hasInternalBrowserActionIntent(text: string, options: NavigationIntentOptions = {}): boolean {
  const source = options.spoken ? normalizeSpokenUrlText(String(text || '')) : String(text || '');
  if (inferInternalBrowserNavigationTarget(source, options)) return true;
  const comparable = source.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  // Extension management is itself a browser action. Spoken requests often
  // omit the word "browser" after an earlier turn established the target, so
  // retain the selected session model for install/remove/check operations.
  if (/\b(extension|browser extension|tien ich)\b/.test(comparable)
    && /\b(install|uninstall|remove|delete|list|check|inspect|reload|sync|toggle|enable|disable|cai|thao|go|xoa|kiem tra|tai lai|bat|tat)\b/.test(comparable)) {
    return true;
  }
  if (!BROWSER_NAMED.test(source)) return false;
  return /\b(click|scroll|inspect|screenshot|type|fill|submit|reload|refresh|back|forward|tab|page|console|network|log|error|diagnostic|element|button|link|form|extension|install|uninstall|remove|delete|check)\b/i.test(comparable)
    || /\b(nhan|cuon|kiem tra|anh chup|nhap|dien|gui|tai lai|lam moi|quay lai|chuyen tiep|trang|mang|nhat ky|loi|chan doan|nut|lien ket|bieu mau|tien ich|cai|thao|go|xoa)\b/.test(comparable);
}
