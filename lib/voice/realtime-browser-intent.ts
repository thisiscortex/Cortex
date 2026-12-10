import {
  hasInternalBrowserActionIntent,
  inferInternalBrowserNavigationTarget,
  normalizeSpokenUrlText,
} from '@/lib/internal-browser-intent';

/**
 * Realtime transcripts vary by STT/model and machine. Keep these additional
 * normalizations confined to realtime voice so typed and local-STT routing do
 * not change as part of the browser-authority fix.
 */
export function normalizeRealtimeBrowserSpeech(text: string): string {
  return normalizeSpokenUrlText(String(text || ''))
    .replace(/\binternal[\s-]*browser\b/gi, 'internal browser')
    .replace(/\bweb[\s-]*view\b/gi, 'webview')
    .replace(/-+dot-+(com|net|org|io|dev|ai|co|app|edu|gov|vn|uk|me|sh)\b/gi, '.$1')
    // Realtime English commonly transcribes "go to" as "come to", while
    // "take me to" is another natural navigation phrasing absent from the
    // shared typed-intent grammar.
    .replace(/\b(?:come\s+to|take\s+me\s+to)\b/gi, 'go to')
    .replace(/\s+/g, ' ')
    .trim();
}

export function inferRealtimeBrowserNavigationTarget(text: string): string | null {
  const normalized = normalizeRealtimeBrowserSpeech(text);
  // Whisper and the realtime model both split CoinMarketCap into ordinary
  // words; one observed transcript even substituted "current" for "coin".
  // Resolve that branded spoken host before the shared URL matcher sees only
  // the trailing `cap.com` fragment.
  if (/\b(?:coin|current)\s*market\s*cap(?:\.com)?\b/i.test(normalized)) {
    return 'https://coinmarketcap.com';
  }
  return inferInternalBrowserNavigationTarget(normalized, { spoken: true });
}

export function hasRealtimeBrowserActionIntent(text: string): boolean {
  return hasInternalBrowserActionIntent(normalizeRealtimeBrowserSpeech(text), { spoken: true });
}
