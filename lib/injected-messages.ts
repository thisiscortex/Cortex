/**
 * Machine-authored user turns.
 *
 * Some flows send a "user" message the user never typed: an approval judge that
 * replays an agent transcript for assessment, or a request wrapped in an
 * in-app-browser context preamble. Both land in the transcript as role `user`
 * and read as if the person wrote them, which is confusing at best and, for the
 * judge prompt, drowns the conversation in a quoted transcript.
 *
 * `stripBrowserMemory` (lib/browser-memory) already removes hidden *blocks*
 * inside an otherwise human message. These helpers cover the other case: a turn
 * that is entirely scaffolding (hidden outright) or a human request buried in
 * scaffolding (unwrapped down to the request).
 *
 * Detection is intentionally anchored and narrow — a false positive silently
 * deletes something the user wrote, which is far worse than leaving one
 * scaffolding message on screen.
 */

/** Marker an approval/judge prompt uses to fence the replayed transcript. */
const TRANSCRIPT_FENCE = /^>>>\s*TRANSCRIPT START\s*$/m;

/**
 * Opening line of an assessment prompt, e.g.
 * "The following is the Codex agent history whose request action you are assessing."
 */
const ASSESSMENT_OPENER = /^\s*The following is the .{0,40}?agent history\b/i;

/** In-app-browser preamble wrapped around a request the user did type. */
const BROWSER_PREAMBLE = /^\s*#+\s*In[- ]app browser:\s*$/im;

/** Heading that introduces the human part of a wrapped request. */
const REQUEST_HEADING = /^\s*#+\s*My request(?: for [^\n:]{1,40})?:\s*$/im;

/**
 * Codex app-server persists a native realtime handoff as a user message whose
 * visible request is wrapped in provider-owned XML-like context. Keep this
 * signature deliberately exact: ordinary user-authored angle-bracket text must
 * never be rewritten just because it happens to contain an `<input>` element.
 */
const REALTIME_DELEGATION = /^\s*<realtime_delegation>[\s\S]*<\/realtime_delegation>\s*$/i;

/**
 * App-server bookkeeping for an interrupted turn. It is persisted as a role
 * `user` item and otherwise renders as a bubble claiming the person said it.
 * Same class as the `<environment_context>`/`<recommended_plugins>` blocks the
 * Codex rollout reader already drops.
 */
const TURN_ABORTED = /^\s*<turn_aborted>[\s\S]*<\/turn_aborted>\s*$/i;
const REALTIME_DELEGATION_INPUT = /<input>([\s\S]*?)<\/input>/i;
const REALTIME_TRANSCRIPT_TAIL_FLUSH = /<source>\s*transcript_tail_flush\s*<\/source>/i;

function decodeRealtimeDelegationXml(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    // Decode ampersand last so `&amp;lt;` remains the literal entity `&lt;`
    // rather than being decoded twice into a less-than sign.
    .replace(/&amp;/g, '&');
}

/**
 * True when a user turn is entirely generated scaffolding and should not be
 * rendered at all. Only assessment/judge prompts qualify today.
 */
export function isAutoInjectedUserText(text: string): boolean {
  const value = String(text || '');
  if (!value.trim()) return false;
  if (TURN_ABORTED.test(value)) return true;
  return ASSESSMENT_OPENER.test(value) && TRANSCRIPT_FENCE.test(value);
}

/**
 * Unwrap an in-app-browser context preamble, returning just the request the
 * user actually wrote. Text without the wrapper is returned unchanged, and a
 * wrapper with an empty body is left alone rather than rendered as a blank
 * bubble.
 */
export function stripInjectedRequestWrapper(text: string): string {
  const value = String(text || '');
  if (!BROWSER_PREAMBLE.test(value)) return value;

  const heading = value.match(REQUEST_HEADING);
  if (!heading || heading.index === undefined) return value;

  const body = value.slice(heading.index + heading[0].length).trim();
  return body || value;
}

/** Return the spoken request stored inside a native Codex realtime handoff. */
export function stripRealtimeDelegationWrapper(text: string): string {
  const value = String(text || '');
  if (!REALTIME_DELEGATION.test(value)) return value;
  // App-server may persist a bookkeeping-only tail flush as a user-shaped
  // response item. It is hidden context, not something the person said.
  if (REALTIME_TRANSCRIPT_TAIL_FLUSH.test(value)) return '';
  const request = value.match(REALTIME_DELEGATION_INPUT)?.[1];
  return request === undefined ? value : decodeRealtimeDelegationXml(request).trim();
}
