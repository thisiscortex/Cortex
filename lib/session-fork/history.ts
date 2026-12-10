import { stripBrowserMemory } from '@/lib/browser-memory';
import type { ChatMessage } from '@/lib/types';
import type { SessionForkOmissionSummary } from './types';

/**
 * The portable archive is deliberately narrower than the renderer transcript.
 * Tool inputs/results, reasoning, usage, attachments, and renderer metadata
 * belong to the source provider or its UI; a cross-provider child receives
 * only visible conversational text.
 */
export interface PortableSessionForkMessage {
  readonly role: 'user' | 'assistant';
  readonly text: string;
}

export class SessionForkHistoryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SessionForkHistoryError';
  }
}

function projectMessage(value: unknown): PortableSessionForkMessage {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new SessionForkHistoryError('The fork archive contains an invalid message.');
  }
  const message = value as Partial<ChatMessage>;
  if ((message.role !== 'user' && message.role !== 'assistant') || typeof message.text !== 'string') {
    throw new SessionForkHistoryError('The fork archive contains an invalid message.');
  }
  // A literal runtime-memory end marker inside old user-visible text would end
  // the new turn's outer hidden-memory envelope early during transcript
  // readback. Preserve legibility without retaining a delimiter that Cortex
  // itself recognizes.
  const text = stripBrowserMemory(message.text)
    .replace(/--- CORTEX_(?:RUNTIME|BROWSER)_MEMORY_(?:START|END) ---/g, (marker) => marker.replace('CORTEX_', 'CORTEX\u2060_'));
  return Object.freeze({ role: message.role, text });
}

/** Project provider transcript rows into the only portable fork representation. */
export function projectSessionForkMessages(messages: readonly ChatMessage[]): readonly PortableSessionForkMessage[] {
  return Object.freeze(messages.map((message) => projectMessage(message)));
}

/** Content-free fidelity record for fields intentionally excluded by the portable policy. */
export function sessionForkOmissionSummary(messages: readonly ChatMessage[]): SessionForkOmissionSummary {
  // One pass over the transcript, not two reductions plus five filters.
  let imageAssets = 0;
  let toolUses = 0;
  let reasoningMessages = 0;
  let usageMessages = 0;
  let schedules = 0;
  let changeSummaries = 0;
  let presentationMetadataMessages = 0;
  for (const message of messages) {
    imageAssets += message.images?.length || 0;
    toolUses += message.toolUses?.length || 0;
    if (typeof message.thinking === 'string' && message.thinking.length > 0) reasoningMessages += 1;
    if (message.usage !== undefined) usageMessages += 1;
    if (message.schedule !== undefined) schedules += 1;
    if (message.changeSummary !== undefined) changeSummaries += 1;
    if (message.model !== undefined
      || message.phase !== undefined
      || message.timestamp !== undefined
      || message.clientMessageId !== undefined
      || message.steering !== undefined
      || message.voice !== undefined
      || message.voiceOrder !== undefined) {
      presentationMetadataMessages += 1;
    }
  }
  return Object.freeze({
    version: 1,
    policy: 'visible_text_only',
    imageAssets,
    toolUses,
    reasoningMessages,
    usageMessages,
    schedules,
    changeSummaries,
    presentationMetadataMessages,
  });
}

/**
 * Reject an archive which is valid JSON but contains non-portable fields.
 *
 * This compares structurally instead of serializing the whole archive twice.
 * The only caller passes `JSON.parse` output, so a key is never
 * present-but-undefined, and the key-order check reproduces exactly what the
 * previous `JSON.stringify` comparison enforced.
 */
export function isPortableSessionForkArchive(value: unknown): value is readonly PortableSessionForkMessage[] {
  if (!Array.isArray(value)) return false;
  for (const entry of value) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false;
    const keys = Object.keys(entry as object);
    if (keys.length !== 2 || keys[0] !== 'role' || keys[1] !== 'text') return false;
    let projected: PortableSessionForkMessage;
    try {
      projected = projectMessage(entry);
    } catch {
      return false;
    }
    const raw = entry as { readonly role: unknown; readonly text: unknown };
    // Text already carrying a marker the projection would rewrite is not portable.
    if (projected.role !== raw.role || projected.text !== raw.text) return false;
  }
  return true;
}
