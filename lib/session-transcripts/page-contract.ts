import { createHash } from 'node:crypto';
import type {
  CodexParsedTranscriptWithProvenance,
  CodexParserMcpUiHostFact,
  CodexParserImage,
  CodexParserMessage,
  CodexParserMessageProvenance,
  CodexParserToolUse,
} from './codex-parser';
import {
  fragmentSessionTranscriptPageField,
  joinSessionTranscriptUtf8Fragments,
  type SessionTranscriptPageFieldFragment,
} from './page-fragments';

export const SESSION_TRANSCRIPT_PAGE_CONTRACT_VERSION = 1 as const;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_FRAGMENT_BYTES = 64 * 1024;

export class SessionTranscriptPageContractError extends Error {
  constructor(
    readonly code: 'invalid_page_request' | 'page_too_large',
    message: string,
  ) {
    super(message);
    this.name = 'SessionTranscriptPageContractError';
  }
}

export interface SessionTranscriptPageIdentity {
  readonly provider: 'codex' | 'meta' | 'local';
  readonly homeIdentity: string;
  readonly sessionId: string;
  readonly fileRevision: string;
  readonly parserArtifactSha256: string;
}

export type SessionTranscriptPageDirection = 'forward' | 'backward';

export interface SessionTranscriptPageRequest {
  readonly start: number;
  readonly limit: number;
  readonly maxResponseBytes: number;
  readonly direction?: SessionTranscriptPageDirection;
}

export interface SessionTranscriptPageFragmentField {
  readonly field: 'text' | 'thinking' | 'tool_input' | 'image_url';
  readonly fieldIndex?: number;
}

/**
 * The page representation omits only fields named by `fragmentedFields`.
 * Joining every fragment for an item reconstructs its legacy parser message.
 */
export interface SessionTranscriptPageMessage extends Omit<CodexParserMessage, 'text' | 'thinking' | 'toolUses' | 'images'> {
  readonly text?: string;
  readonly thinking?: string;
  readonly toolUses?: readonly (Omit<CodexParserToolUse, 'input'> & { readonly input?: unknown })[];
  readonly images?: readonly (Omit<CodexParserImage, 'url'> & { readonly url?: string })[];
}

/** Bounded tool facts for one visible turn; host computes the final summary. */
export interface SessionTranscriptPageChangeSummaryFact {
  readonly type: 'change_summary';
  readonly toolUses: readonly { readonly name: string; readonly input: unknown }[];
}
export type SessionTranscriptPageFieldFact =
  | { readonly type: 'field'; readonly itemId: string; readonly role: 'user' | 'assistant'; readonly field: 'text' | 'image_url'; readonly value: string }
  | { readonly type: 'field_too_large'; readonly itemId: string; readonly role: 'user' | 'assistant'; readonly field: 'text' | 'image_url' }
  | { readonly type: 'field_passthrough'; readonly itemId: string; readonly role: 'user' | 'assistant'; readonly field: 'image_url' };

export interface SessionTranscriptPageItem {
  readonly position: number;
  readonly itemId: string;
  readonly message: SessionTranscriptPageMessage;
  readonly provenance: CodexParserMessageProvenance;
  readonly fragmentedFields: readonly SessionTranscriptPageFragmentField[];
  /** Worker-to-host-only candidate; the route never returns this raw value. */
  readonly hostFact?: SessionTranscriptPageChangeSummaryFact;
}

export interface SessionTranscriptPageFragment extends SessionTranscriptPageFieldFragment {
  readonly position: number;
}

export interface SessionTranscriptPageUpdate {
  readonly type: 'update';
  readonly position: number;
  readonly itemId: string;
  readonly source: CodexParserMessageProvenance;
  /** Worker-to-host-only candidate; the route never returns this raw value. */
  readonly hostFact?: CodexParserMcpUiHostFact;
}

export interface SessionTranscriptPage {
  readonly contractVersion: typeof SESSION_TRANSCRIPT_PAGE_CONTRACT_VERSION;
  readonly generation: string;
  readonly direction: SessionTranscriptPageDirection;
  /** Number of presentation messages, excluding fragments and update operations. */
  readonly totalItems: number;
  /** Number of selector entries: item envelopes, fragments, and updates. */
  readonly totalEntries: number;
  /** Inclusive selector position of this page's first entry. */
  readonly start: number;
  /** Exclusive selector position of this page's final entry. */
  readonly end: number;
  readonly nextStart: number | null;
  readonly items: readonly SessionTranscriptPageItem[];
  readonly fragments: readonly SessionTranscriptPageFragment[];
  readonly operations: readonly SessionTranscriptPageUpdate[];
}

type PageEntry =
  | { readonly type: 'item'; readonly item: Omit<SessionTranscriptPageItem, 'position'> }
  | { readonly type: 'fragment'; readonly fragment: Omit<SessionTranscriptPageFragment, 'position'> }
  | { readonly type: 'update'; readonly operation: Omit<SessionTranscriptPageUpdate, 'position'> };

interface FragmentedMessage {
  readonly message: SessionTranscriptPageMessage;
  readonly fragmentedFields: readonly SessionTranscriptPageFragmentField[];
  readonly fragments: readonly Omit<SessionTranscriptPageFragment, 'position'>[];
}

function digest(parts: readonly string[]): string {
  const hash = createHash('sha256');
  for (const part of parts) {
    hash.update(String(Buffer.byteLength(part, 'utf8')));
    hash.update(':');
    hash.update(part, 'utf8');
    hash.update('\0');
  }
  return hash.digest('base64url');
}

export function generationFor(identity: SessionTranscriptPageIdentity): string {
  return digest([
    `v${SESSION_TRANSCRIPT_PAGE_CONTRACT_VERSION}`,
    identity.provider,
    identity.homeIdentity,
    identity.sessionId,
    identity.fileRevision,
    identity.parserArtifactSha256,
  ]);
}

function itemIdFor(
  identity: SessionTranscriptPageIdentity,
  source: CodexParserMessageProvenance,
): string {
  return digest([
    `v${SESSION_TRANSCRIPT_PAGE_CONTRACT_VERSION}`,
    identity.provider,
    identity.homeIdentity,
    identity.sessionId,
    identity.parserArtifactSha256,
    source.eventIdentity,
    source.turnIdentity || '',
    String(source.recordOrdinal),
    String(source.startByte),
    String(source.endByte),
    String(source.emissionOrdinal),
  ]);
}

function validIdentity(identity: SessionTranscriptPageIdentity): boolean {
  return ['codex', 'meta', 'local'].includes(identity.provider)
    && [identity.homeIdentity, identity.sessionId, identity.fileRevision, identity.parserArtifactSha256].every((value) => (
      typeof value === 'string' && value.length > 0 && value.length <= 512
    ))
    && /^[a-f0-9]{64}$/.test(identity.parserArtifactSha256);
}

function validRequest(request: SessionTranscriptPageRequest): request is SessionTranscriptPageRequest & { readonly direction: SessionTranscriptPageDirection } {
  const direction = request.direction ?? 'forward';
  return Number.isSafeInteger(request.start) && request.start >= 0
    && Number.isSafeInteger(request.limit) && request.limit >= 1 && request.limit <= 500
    && Number.isSafeInteger(request.maxResponseBytes) && request.maxResponseBytes >= 1 && request.maxResponseBytes <= MAX_RESPONSE_BYTES
    && (direction === 'forward' || direction === 'backward');
}

function fieldKey(field: SessionTranscriptPageFragmentField): string {
  return `${field.field}:${field.fieldIndex ?? ''}`;
}

function fragmentByteLimit(maxResponseBytes: number): number {
  return Math.max(4, Math.min(MAX_FRAGMENT_BYTES, Math.floor(maxResponseBytes / 8)));
}

function clonePageMessage(message: CodexParserMessage): SessionTranscriptPageMessage {
  return {
    ...message,
    ...(message.toolUses ? { toolUses: message.toolUses.map((tool) => ({ ...tool })) } : {}),
    ...(message.images ? { images: message.images.map((image) => ({ ...image })) } : {}),
  };
}

function serializedToolInput(value: unknown): string | null {
  const serialized = JSON.stringify(value);
  return typeof serialized === 'string' ? serialized : null;
}

function fragmentMessage(
  itemId: string,
  source: CodexParserMessage,
  provenance: CodexParserMessageProvenance,
  maxResponseBytes: number,
): FragmentedMessage {
  const message = clonePageMessage(source);
  const fragmentedFields: SessionTranscriptPageFragmentField[] = [];
  const fragments: Omit<SessionTranscriptPageFragment, 'position'>[] = [];
  const candidates: Array<{
    readonly field: SessionTranscriptPageFragmentField;
    readonly value: string;
    readonly remove: () => void;
  }> = [];

  candidates.push({
    field: { field: 'text' },
    value: source.text,
    remove: () => { delete (message as { text?: string }).text; },
  });
  if (typeof source.thinking === 'string') {
    candidates.push({
      field: { field: 'thinking' },
      value: source.thinking,
      remove: () => { delete (message as { thinking?: string }).thinking; },
    });
  }
  source.toolUses?.forEach((tool, fieldIndex) => {
    const value = serializedToolInput(tool.input);
    if (value === null) return;
    candidates.push({
      field: { field: 'tool_input', fieldIndex },
      value,
      remove: () => {
        const toolUses = message.toolUses?.map((candidate) => ({ ...candidate }));
        const current = toolUses?.[fieldIndex];
        if (!toolUses || !current) throw new SessionTranscriptPageContractError('page_too_large', 'The tool input fragment target is unavailable.');
        const { input: _input, ...withoutInput } = current;
        toolUses[fieldIndex] = withoutInput;
        (message as { toolUses?: typeof toolUses }).toolUses = toolUses;
      },
    });
  });
  source.images?.forEach((image, fieldIndex) => {
    candidates.push({
      field: { field: 'image_url', fieldIndex },
      value: image.url,
      remove: () => {
        const images = message.images?.map((candidate) => ({ ...candidate }));
        const current = images?.[fieldIndex];
        if (!images || !current) throw new SessionTranscriptPageContractError('page_too_large', 'The image fragment target is unavailable.');
        const { url: _url, ...withoutUrl } = current;
        images[fieldIndex] = withoutUrl;
        (message as { images?: typeof images }).images = images;
      },
    });
  });

  const fragment = (candidate: typeof candidates[number]): void => {
    if (fragmentedFields.some((field) => fieldKey(field) === fieldKey(candidate.field))) return;
    candidate.remove();
    fragmentedFields.push(candidate.field);
    const fieldFragments = fragmentSessionTranscriptPageField(
      itemId,
      candidate.field.field,
      candidate.value,
      fragmentByteLimit(maxResponseBytes),
      candidate.field.fieldIndex,
    );
    fragments.push(...fieldFragments);
  };

  for (const candidate of candidates) {
    if (Buffer.byteLength(candidate.value, 'utf8') > fragmentByteLimit(maxResponseBytes)) fragment(candidate);
  }

  const itemEnvelopeBytes = (): number => Buffer.byteLength(JSON.stringify({ itemId, message, provenance, fragmentedFields }), 'utf8');
  const envelopeLimit = Math.max(1, Math.floor(maxResponseBytes / 2));
  while (itemEnvelopeBytes() > envelopeLimit) {
    const next = candidates
      .filter((candidate) => !fragmentedFields.some((field) => fieldKey(field) === fieldKey(candidate.field)))
      .sort((left, right) => Buffer.byteLength(right.value, 'utf8') - Buffer.byteLength(left.value, 'utf8'))[0];
    if (!next) throw new SessionTranscriptPageContractError('page_too_large', 'The transcript item envelope cannot fit within the page budget.');
    fragment(next);
  }

  return { message, fragmentedFields, fragments };
}

function flattenPageEntries(
  parsed: CodexParsedTranscriptWithProvenance,
  identity: SessionTranscriptPageIdentity,
  maxResponseBytes: number,
): { readonly entries: readonly PageEntry[]; readonly totalItems: number } {
  const entries: PageEntry[] = [];
  const idsByMessageIndex = new Map<number, string>();
  for (const operation of parsed.operations) {
    if (operation.type !== 'append') continue;
    const message = parsed.messages[operation.messageIndex];
    if (!message) throw new SessionTranscriptPageContractError('invalid_page_request', 'A transcript provenance append has no message.');
    if (idsByMessageIndex.has(operation.messageIndex)) {
      throw new SessionTranscriptPageContractError('invalid_page_request', 'A transcript message has duplicate append provenance.');
    }
    idsByMessageIndex.set(operation.messageIndex, itemIdFor(identity, operation.source));
  }
  const changeFacts = changeSummaryFacts(parsed.messages, idsByMessageIndex);
  let totalItems = 0;
  for (const operation of parsed.operations) {
    if (operation.type === 'append') {
      const message = parsed.messages[operation.messageIndex];
      const itemId = idsByMessageIndex.get(operation.messageIndex);
      if (!message || !itemId) throw new SessionTranscriptPageContractError('invalid_page_request', 'A transcript provenance append has no page identity.');
      const fragmented = fragmentMessage(itemId, message, operation.source, maxResponseBytes);
      entries.push({
        type: 'item',
        item: {
          itemId,
          message: fragmented.message,
          provenance: operation.source,
          fragmentedFields: fragmented.fragmentedFields,
          ...(changeFacts.get(operation.messageIndex) ? { hostFact: changeFacts.get(operation.messageIndex)! } : {}),
        },
      });
      for (const fragment of fragmented.fragments) entries.push({ type: 'fragment', fragment });
      totalItems += 1;
      continue;
    }
    const itemId = idsByMessageIndex.get(operation.messageIndex);
    if (!itemId) throw new SessionTranscriptPageContractError('invalid_page_request', 'A transcript provenance update has no matching append.');
    entries.push({
      type: 'update',
      operation: {
        type: 'update',
        itemId,
        source: operation.source,
        ...(operation.hostFact ? { hostFact: operation.hostFact } : {}),
      },
    });
  }
  return { entries, totalItems };
}

/**
 * Flattening clones every message and serializes every tool input, so a
 * 200-entry page costs the whole transcript. One-second polling and upward
 * scrolling ask for pages from the same parse, so keep the most recent result.
 *
 * The parse is held weakly and the key carries its file revision: a new
 * generation is a different object under a different key, so this can never
 * serve entries from a stale parse or extend the caller's parse-cache lifetime.
 */
let flattenedEntries: {
  readonly parsed: WeakRef<CodexParsedTranscriptWithProvenance>;
  readonly key: string;
  readonly value: { readonly entries: readonly PageEntry[]; readonly totalItems: number };
} | null = null;

function flattenPageEntriesForParse(
  parsed: CodexParsedTranscriptWithProvenance,
  identity: SessionTranscriptPageIdentity,
  maxResponseBytes: number,
): { readonly entries: readonly PageEntry[]; readonly totalItems: number } {
  const key = [
    identity.provider, identity.homeIdentity, identity.sessionId,
    identity.fileRevision, identity.parserArtifactSha256, String(maxResponseBytes),
  ].join('\u0000');
  const cached = flattenedEntries;
  if (cached && cached.key === key && cached.parsed.deref() === parsed) return cached.value;
  // Release the previous entries before building the next set.
  flattenedEntries = null;
  const value = flattenPageEntries(parsed, identity, maxResponseBytes);
  flattenedEntries = { parsed: new WeakRef(parsed), key, value };
  return value;
}

/** Return one bounded whole field from the worker's normalized cache for host policy only. */
export function readSessionTranscriptPageFieldFact(
  parsed: CodexParsedTranscriptWithProvenance,
  identity: SessionTranscriptPageIdentity,
  itemId: string,
  field: 'text' | 'image_url',
): SessionTranscriptPageFieldFact | null {
  // Open/refresh pages are at the tail. Do not hash every historical operation
  // before reaching the requested recent field, especially image fields.
  for (let index = parsed.operations.length - 1; index >= 0; index--) {
    const operation = parsed.operations[index];
    if (operation.type !== 'append') continue;
    const message = parsed.messages[operation.messageIndex];
    if (field === 'image_url' && !message?.images?.length) continue;
    if (!message || itemIdFor(identity, operation.source) !== itemId) continue;
    if (field === 'text') return Buffer.byteLength(message.text, 'utf8') <= 512 * 1024
      ? { type: 'field', itemId, role: message.role, field, value: message.text }
      : { type: 'field_too_large', itemId, role: message.role, field };
    // These schemes are identity transformations in the host image policy.
    // Certify ALL images because this fact is keyed by item/field, not index.
    // Their already-bounded fragments can pass through without copying entire
    // data URLs into the host's whole-field materialization budget.
    if (message.images?.length && message.images.every((image) => /^(?:https?:|data:|\/api\/)/i.test(image.url))) {
      return { type: 'field_passthrough', itemId, role: message.role, field: 'image_url' };
    }
    const value = message.images?.[0]?.url;
    return typeof value === 'string' && Buffer.byteLength(value, 'utf8') <= 512 * 1024
      ? { type: 'field', itemId, role: message.role, field, value }
      : typeof value === 'string' ? { type: 'field_too_large', itemId, role: message.role, field } : null;
  }
  return null;
}

function changeSummaryFacts(
  messages: readonly CodexParserMessage[],
  idsByMessageIndex: ReadonlyMap<number, string>,
): ReadonlyMap<number, SessionTranscriptPageChangeSummaryFact> {
  const facts = new Map<number, SessionTranscriptPageChangeSummaryFact>();
  let turnStart = -1;
  for (let index = 0; index <= messages.length; index += 1) {
    if (index < messages.length && messages[index]?.role !== 'user') continue;
    if (turnStart >= 0) {
      const turn = messages.slice(turnStart + 1, index);
      const toolUses = turn.flatMap((message) => message.toolUses || []).map((tool) => ({ name: tool.name, input: tool.input }));
      let target = -1;
      for (let cursor = index - 1; cursor > turnStart; cursor -= 1) {
        if (messages[cursor]?.role === 'assistant' && !messages[cursor]?.toolUses?.length) {
          target = cursor;
          break;
        }
      }
      if (target < 0) {
        for (let cursor = index - 1; cursor > turnStart; cursor -= 1) {
          if (messages[cursor]?.role === 'assistant') {
            target = cursor;
            break;
          }
        }
      }
      if (target >= 0 && idsByMessageIndex.has(target) && toolUses.length) {
        try {
          const serialized = JSON.stringify(toolUses);
          if (Buffer.byteLength(serialized, 'utf8') <= 512 * 1024) {
            facts.set(target, { type: 'change_summary', toolUses: JSON.parse(serialized) as SessionTranscriptPageChangeSummaryFact['toolUses'] });
          }
        } catch {
          // The host only receives serializable, bounded facts. Omit otherwise.
        }
      }
    }
    turnStart = index;
  }
  return facts;
}

function materializePage(
  entries: readonly PageEntry[],
  totalItems: number,
  generation: string,
  direction: SessionTranscriptPageDirection,
  start: number,
  end: number,
): SessionTranscriptPage {
  const selected = entries.slice(start, end);
  const items: SessionTranscriptPageItem[] = [];
  const fragments: SessionTranscriptPageFragment[] = [];
  const operations: SessionTranscriptPageUpdate[] = [];
  for (let offset = 0; offset < selected.length; offset += 1) {
    const position = start + offset;
    const entry = selected[offset];
    if (!entry) continue;
    if (entry.type === 'item') items.push({ ...entry.item, position });
    else if (entry.type === 'fragment') fragments.push({ ...entry.fragment, position });
    else operations.push({ ...entry.operation, position });
  }
  return {
    contractVersion: SESSION_TRANSCRIPT_PAGE_CONTRACT_VERSION,
    generation,
    direction,
    totalItems,
    totalEntries: entries.length,
    start,
    end,
    nextStart: direction === 'forward'
      ? (end < entries.length ? end : null)
      : (start > 0 ? start - 1 : null),
    items,
    fragments,
    operations,
  };
}

function responseBytes(page: SessionTranscriptPage): number {
  return Buffer.byteLength(JSON.stringify(page), 'utf8');
}

function selectPage(
  entries: readonly PageEntry[],
  totalItems: number,
  generation: string,
  request: SessionTranscriptPageRequest & { readonly direction: SessionTranscriptPageDirection },
): SessionTranscriptPage {
  const forward = request.direction === 'forward';
  const boundary = Math.min(request.start + (forward ? 0 : 1), entries.length);
  const available = Math.min(request.limit, forward ? entries.length - boundary : boundary);
  const pageForCount = (count: number) => materializePage(
    entries, totalItems, generation, request.direction,
    forward ? boundary : boundary - count,
    forward ? boundary + count : boundary,
  );
  // Almost all reads fit the entry limit. Measure once, not once per growing
  // prefix (which repeatedly serialized tens of MiB for a small cached page).
  const full = pageForCount(available);
  if (available === 0 || responseBytes(full) <= request.maxResponseBytes) return full;
  // Serialized size grows with each entry. Keep the exact byte-budget contract
  // on oversized pages using a bounded binary search over the selected range.
  let low = 0;
  let high = available - 1;
  while (low < high) {
    const count = Math.ceil((low + high) / 2);
    if (responseBytes(pageForCount(count)) <= request.maxResponseBytes) low = count;
    else high = count - 1;
  }
  if (low === 0) throw new SessionTranscriptPageContractError('page_too_large', 'The first transcript page entry cannot fit within the response budget.');
  return pageForCount(low);
}

/**
 * Builds a bounded, selector-addressable DTO. The selector moves through a
 * flattened stream so a giant item's envelope is emitted once and its lossless
 * fragments can safely continue on later pages.
 */
export function buildSessionTranscriptPage(
  parsed: CodexParsedTranscriptWithProvenance,
  identity: SessionTranscriptPageIdentity,
  request: SessionTranscriptPageRequest,
): SessionTranscriptPage {
  if (!validIdentity(identity) || !validRequest(request)) {
    throw new SessionTranscriptPageContractError('invalid_page_request', 'The transcript page request is invalid.');
  }
  const direction = request.direction ?? 'forward';
  const generation = generationFor(identity);
  const { entries, totalItems } = flattenPageEntriesForParse(parsed, identity, request.maxResponseBytes);
  return selectPage(entries, totalItems, generation, { ...request, direction });
}

function fragmentMapKey(itemId: string, field: SessionTranscriptPageFragmentField): string {
  return `${itemId}\0${fieldKey(field)}`;
}

function cloneProjectedMessage(message: SessionTranscriptPageMessage): CodexParserMessage {
  return {
    ...message,
    ...(message.toolUses ? { toolUses: message.toolUses.map((tool) => ({ ...tool })) } : {}),
    ...(message.images ? { images: message.images.map((image) => ({ ...image })) } : {}),
  } as CodexParserMessage;
}

/** Reconstructs the legacy parser messages after every page in a traversal is joined. */
export function projectSessionTranscriptPages(pages: readonly SessionTranscriptPage[]): {
  readonly messages: readonly CodexParserMessage[];
  readonly operations: readonly SessionTranscriptPageUpdate[];
} {
  if (!pages.length) return { messages: [], operations: [] };
  const first = pages[0];
  if (!first) return { messages: [], operations: [] };
  const entries = new Map<number, { readonly type: 'item' | 'fragment' | 'update'; readonly value: SessionTranscriptPageItem | SessionTranscriptPageFragment | SessionTranscriptPageUpdate }>();
  for (const page of pages) {
    if (page.contractVersion !== SESSION_TRANSCRIPT_PAGE_CONTRACT_VERSION
      || page.generation !== first.generation
      || page.totalItems !== first.totalItems
      || page.totalEntries !== first.totalEntries) {
      throw new SessionTranscriptPageContractError('invalid_page_request', 'Transcript pages do not belong to the same generation.');
    }
    for (const value of page.items) {
      if (entries.has(value.position)) throw new SessionTranscriptPageContractError('invalid_page_request', 'Transcript page positions overlap.');
      entries.set(value.position, { type: 'item', value });
    }
    for (const value of page.fragments) {
      if (entries.has(value.position)) throw new SessionTranscriptPageContractError('invalid_page_request', 'Transcript page positions overlap.');
      entries.set(value.position, { type: 'fragment', value });
    }
    for (const value of page.operations) {
      if (entries.has(value.position)) throw new SessionTranscriptPageContractError('invalid_page_request', 'Transcript page positions overlap.');
      entries.set(value.position, { type: 'update', value });
    }
  }
  if (entries.size !== first.totalEntries) {
    throw new SessionTranscriptPageContractError('invalid_page_request', 'Transcript page traversal has gaps.');
  }
  const ordered = [...entries.entries()].sort(([left], [right]) => left - right);
  for (let position = 0; position < ordered.length; position += 1) {
    if (ordered[position]?.[0] !== position) throw new SessionTranscriptPageContractError('invalid_page_request', 'Transcript page traversal is not contiguous.');
  }
  const fragments = new Map<string, SessionTranscriptPageFragment[]>();
  const items: SessionTranscriptPageItem[] = [];
  const operations: SessionTranscriptPageUpdate[] = [];
  for (const [, entry] of ordered) {
    if (entry.type === 'item') items.push(entry.value as SessionTranscriptPageItem);
    else if (entry.type === 'fragment') {
      const fragment = entry.value as SessionTranscriptPageFragment;
      const key = fragmentMapKey(fragment.itemId, fragment);
      const group = fragments.get(key) ?? [];
      group.push(fragment);
      fragments.set(key, group);
    } else operations.push(entry.value as SessionTranscriptPageUpdate);
  }
  const messages = items.map((item) => {
    const message = cloneProjectedMessage(item.message);
    for (const field of item.fragmentedFields) {
      const key = fragmentMapKey(item.itemId, field);
      const group = fragments.get(key);
      if (!group?.length) throw new SessionTranscriptPageContractError('invalid_page_request', 'A transcript fragment field is missing.');
      const value = joinSessionTranscriptUtf8Fragments([...group].sort((left, right) => left.offsetBytes - right.offsetBytes));
      if (field.field === 'text') message.text = value;
      else if (field.field === 'thinking') message.thinking = value;
      else if (field.field === 'tool_input') {
        const tool = message.toolUses?.[field.fieldIndex ?? -1];
        if (!tool) throw new SessionTranscriptPageContractError('invalid_page_request', 'A transcript tool fragment target is missing.');
        (tool as { input?: unknown }).input = JSON.parse(value) as unknown;
      } else {
        const image = message.images?.[field.fieldIndex ?? -1];
        if (!image) throw new SessionTranscriptPageContractError('invalid_page_request', 'A transcript image fragment target is missing.');
        (image as { url?: string }).url = value;
      }
    }
    if (typeof message.text !== 'string') throw new SessionTranscriptPageContractError('invalid_page_request', 'A transcript text fragment target is missing.');
    return message;
  });
  if (messages.length !== first.totalItems) throw new SessionTranscriptPageContractError('invalid_page_request', 'Transcript page item count is inconsistent.');
  return { messages, operations };
}
