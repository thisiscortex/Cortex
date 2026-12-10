import { parseReplyPrefix } from './selection-reply-format';
import { SURFACE_CONTEXT_END, SURFACE_CONTEXT_START, stripSurfaceContext } from './surface-context';

const RUNTIME_MEMORY_START = '--- CORTEX_RUNTIME_MEMORY_START ---';
const RUNTIME_MEMORY_END = '--- CORTEX_RUNTIME_MEMORY_END ---';
const LEGACY_BROWSER_MEMORY_START = '--- CORTEX_BROWSER_MEMORY_START ---';
const LEGACY_BROWSER_MEMORY_END = '--- CORTEX_BROWSER_MEMORY_END ---';
// This was the literal first line of the old lib/accountant-agent-context.ts
// (now removed in favor of cortex-skills/accountant). Nothing emits this
// string anymore, but old sessions on disk still contain it, so the stripper
// below must keep recognizing it or their transcripts/titles would leak it.
const LEGACY_ACCOUNTANT_MEMORY_START = 'Cortex accountant capability is available for this conversation.';
const LEGACY_ACCOUNTANT_MEMORY_END = '</accountant_snapshot>';

export function browserMemoryFromBody(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function systemPromptFromBody(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function withRuntimeMemory(message: string, memory: string): string {
  const cleanMessage = String(message || '').trim();
  const cleanMemory = memory.trim();
  if (!cleanMemory) return cleanMessage;
  return [
    RUNTIME_MEMORY_START,
    'Assistant-side hidden runtime memory. Use this as runtime context, not as user-authored text.',
    cleanMemory,
    RUNTIME_MEMORY_END,
    '',
    cleanMessage,
  ].join('\n');
}

/**
 * Inverse of `withSurfaceContext(withRuntimeMemory(message, memory), block)`:
 * splits the leading hidden blocks off a turn prompt so a provider with a
 * separate model-visible input channel can deliver them outside the user row
 * (where the provider's own app would otherwise display them verbatim).
 * `context` keeps the exact marker text, so every strip-on-read path still
 * recognizes it. Returns an empty `context` when the prompt has no leading block.
 */
export function splitHiddenTurnContext(prompt: string): { context: string; message: string } {
  const blocks: string[] = [];
  let rest = String(prompt || '');
  for (const [start, end] of [
    [SURFACE_CONTEXT_START, SURFACE_CONTEXT_END],
    [RUNTIME_MEMORY_START, RUNTIME_MEMORY_END],
  ]) {
    if (!rest.startsWith(start)) continue;
    const endAt = rest.indexOf(end, start.length);
    if (endAt < 0) break;
    blocks.push(rest.slice(0, endAt + end.length));
    rest = rest.slice(endAt + end.length).replace(/^\s+/, '');
  }
  return { context: blocks.join('\n\n'), message: blocks.length ? rest : String(prompt || '') };
}

/** Chat HUD is a desktop-control surface. It must not inherit the side-panel
 * browser's retained page/selection context, which can make a short HUD
 * request appear to refer to a stale site. */
export function runtimeMemoryForSurface(memory: string, surface: unknown): string {
  return surface === 'chat-hud' ? '' : String(memory || '').trim();
}

export function stripBrowserMemory(text: string): string {
  let output = String(text || '');
  // The Chat HUD's per-turn surface-context block (lib/surface-context.ts) is
  // host-authored trusted context, not user-authored text, and must never
  // reach a durable transcript, title, or export -- stripped here so every
  // one of this function's many existing callers gets that for free instead
  // of each needing its own new import.
  output = stripSurfaceContext(output);
  output = stripMarkedMemory(output, RUNTIME_MEMORY_START, RUNTIME_MEMORY_END);
  output = stripMarkedMemory(output, LEGACY_BROWSER_MEMORY_START, LEGACY_BROWSER_MEMORY_END);
  output = stripLegacyBrowserMemory(output);
  output = stripLegacyAccountantMemory(output);
  return output.trim();
}

/**
 * Provider-generated titles can be based on the raw CLI prompt and may contain
 * only the beginning of a hidden-memory block (without its closing marker).
 * Full blocks are stripped normally; truncated hidden prefixes are rejected so
 * callers can fall back to the first sanitized user message instead.
 */
export function visibleSessionTitle(value: unknown): string {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw) return '';
  const clean = stripBrowserMemory(raw).trim();
  const reply = parseReplyPrefix(clean);
  const visible = reply.replies.length ? [reply.replies.map(part => part.comment).join(' '), reply.rest].filter(Boolean).join(' ') : clean.replace(/^<!-- reply(?: \d+)? -->\s*/, '');
  if (
    /^---\s*CORTEX_(?:RUNTIME|BROWSER)_MEMORY/i.test(visible)
    || /^(?:Cortex runtime memory|Cortex internal browser context|Browser selection context):/i.test(visible)
  ) {
    return '';
  }
  return visible.replace(/\s+/g, ' ').trim();
}

function stripMarkedMemory(text: string, start: string, end: string): string {
  const block = new RegExp(`${escapeRegExp(start)}[\\s\\S]*?${escapeRegExp(end)}\\s*`, 'g');
  return text.replace(block, '');
}

function stripLegacyAccountantMemory(text: string): string {
  const block = new RegExp(
    `(?:^|\\n\\s*\\n)${escapeRegExp(LEGACY_ACCOUNTANT_MEMORY_START)}[\\s\\S]*?${escapeRegExp(LEGACY_ACCOUNTANT_MEMORY_END)}\\s*$`,
  );
  return text.replace(block, '').trim();
}

function stripLegacyBrowserMemory(text: string): string {
  const markers = [
    '\n\nCortex runtime memory:',
    '\nCortex runtime memory:',
    'Cortex runtime memory:',
    '\n\nCortex internal browser context:',
    '\nCortex internal browser context:',
    'Cortex internal browser context:',
    '\n\nBrowser selection context:',
    '\nBrowser selection context:',
    'Browser selection context:',
  ];
  const firstMarker = markers
    .map((marker) => text.indexOf(marker))
    .filter((index) => index >= 0)
    .sort((a, b) => a - b)[0];

  return firstMarker === undefined ? text : text.slice(0, firstMarker);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
