/**
 * Classifies provider failures that mean "this machine cannot reach the
 * internet" so the chat shows a plain offline message instead of a raw CLI
 * string ("workspace routing discovery failed") wrapped in a generic
 * "Something went wrong" card with an AI repair offer that cannot help.
 */

export const NETWORK_UNAVAILABLE_CODE = 'network_unavailable';

export const NETWORK_UNAVAILABLE_MESSAGE =
  "No internet connection. Check your network and send your message again.";

// Codex CLI 0.16x resolves the ChatGPT workspace before a turn; offline it fails
// with exactly this sentence. Its 401/cancelled/account-changed siblings are
// auth or lifecycle failures and must keep their own wording.
const CODEX_WORKSPACE_ROUTING_OFFLINE = /^workspace routing discovery failed\.?$/i;

// Transport-level signals from reqwest/hyper (Codex), Node/undici and curl.
const TRANSPORT_FAILURE = new RegExp([
  String.raw`\berror sending request\b`,
  String.raw`\bdns error\b`,
  String.raw`\bfailed to lookup address\b`,
  String.raw`\bnodename nor servname provided\b`,
  String.raw`\bgetaddrinfo (?:ENOTFOUND|EAI_AGAIN)\b`,
  String.raw`\b(?:ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|ENETDOWN)\b`,
  String.raw`\bnetwork is unreachable\b`,
  String.raw`\bno route to host\b`,
  String.raw`\bcould not resolve host\b`,
  String.raw`\binternet connection appears to be offline\b`,
].join('|'), 'i');

export function isNetworkUnavailableMessage(message: unknown): boolean {
  if (typeof message !== 'string') return false;
  const text = message.trim();
  if (!text) return false;
  return CODEX_WORKSPACE_ROUTING_OFFLINE.test(text) || TRANSPORT_FAILURE.test(text);
}

export function isNetworkUnavailableCode(code: unknown): boolean {
  return code === NETWORK_UNAVAILABLE_CODE;
}
