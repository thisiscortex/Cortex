import type { ChatMessage, ToolUse } from '@/lib/types';
import { stripRealtimeDelegationWrapper } from '@/lib/injected-messages';

export interface VoiceTurn {
  /** Distinguishes event sequences that restart from one on a later call. */
  callId: number;
  /** Stable event key. Raw WebRTC turns use a renderer-owned negative key. */
  seq: number;
  /** Renderer receipt order across SSE and WebRTC data-channel events. */
  order: number;
  role: 'user' | 'assistant';
  text: string;
  /** Hidden canonical-provider spellings of the same spoken relay request. */
  aliases?: string[];
  /** Deduplicates item/started + item/completed views of each alias. */
  aliasKeys?: string[];
  status: 'streaming' | 'final';
  /** Application-owned completed speech uses wall-clock insertion, never provider ordinals. */
  archiveTimestamp?: number;
  /** When a live line was said, for calls whose chat turns carry no voice anchor. */
  spokenAt?: number;
  /** A direct `screen_task`: the card under this row follows its transcript. */
  screenTask?: { call: string; since: number };
}

const MAX_REALTIME_UI_EVENT_SEQS = 2_048;

type VoiceTranscriptRole = VoiceTurn['role'];
type VoiceTranscriptTransport = 'raw' | 'normalized';

interface VoiceMirrorChunk {
  role: VoiceTranscriptRole;
  text: string;
}

interface VoiceTerminalMirror {
  role: VoiceTranscriptRole;
  text: string;
  turnSeq: number;
  source: string;
  sourceId: string | null;
}

export type RealtimeVoiceUiInput =
  | { kind: 'call_started'; relayMode?: boolean }
  | { kind: 'call_stopped' }
  | { kind: 'call_identified'; historyCallId: string }
  | { kind: 'reset' }
  | { kind: 'normalized'; event: { type: string; [key: string]: unknown } }
  | { kind: 'raw'; event: { type?: unknown; [key: string]: unknown } };

export type VoiceWorkEntry =
  | { key: string; seq: number; order: number; kind: 'tool'; tool: ToolUse; sourceMethod: string }
  | { key: string; seq: number; order: number; kind: 'progress' | 'thinking'; text: string; sourceMethod: string };

export interface VoiceWorkGroup {
  id: string;
  callId: number;
  firstSeq: number;
  firstOrder: number;
  status: 'streaming' | 'final';
  workState?: 'running' | 'queued' | 'stopping';
  startedAt?: number;
  completedAt?: number;
  latestStep?: string;
  voiceTurnId?: string;
  slug?: string;
  sessionId?: string;
  entries: VoiceWorkEntry[];
}

export interface RealtimeVoiceUiState {
  callId: number;
  historyCallId: string | null;
  historyWarning: string | null;
  active: boolean;
  relayMode: boolean;
  eventOrder: number;
  rawTurnSeq: number;
  seenSeqs: number[];
  turns: VoiceTurn[];
  activeTurnSeq: Partial<Record<VoiceTranscriptRole, number>>;
  committedUserSeq: number | null;
  committedUserItemId: string | null;
  committedUserTransports: VoiceTranscriptTransport[];
  rawInputTurnActive: boolean;
  workGroups: VoiceWorkGroup[];
  activeWorkGroupId: string | null;
  /** Rotates executor text at provider assistant-message boundaries. */
  activeExecutorMessageKey: string | null;
  /** Cross-transport chunks and terminal rows waiting for their counterpart. */
  unmatchedRawTranscriptChunks: VoiceMirrorChunk[];
  unmatchedNormalizedTranscriptChunks: VoiceMirrorChunk[];
  unmatchedRawTerminals: VoiceTerminalMirror[];
  unmatchedNormalizedTerminals: VoiceTerminalMirror[];
}

export function emptyRealtimeVoiceUiState(callId = 0): RealtimeVoiceUiState {
  return {
    callId,
    historyCallId: null,
    historyWarning: null,
    active: false,
    relayMode: false,
    eventOrder: 0,
    rawTurnSeq: 0,
    seenSeqs: [],
    turns: [],
    activeTurnSeq: {},
    committedUserSeq: null,
    committedUserItemId: null,
    committedUserTransports: [],
    rawInputTurnActive: false,
    workGroups: [],
    activeWorkGroupId: null,
    activeExecutorMessageKey: null,
    unmatchedRawTranscriptChunks: [],
    unmatchedNormalizedTranscriptChunks: [],
    unmatchedRawTerminals: [],
    unmatchedNormalizedTerminals: [],
  };
}

export function preserveRealtimeVoiceForConversationChange(
  previousKey: string | null | undefined,
  nextKey: string | null | undefined,
  adoptionKey: string | null,
): boolean {
  return !!previousKey && previousKey !== nextKey && !!nextKey && nextKey === adoptionKey;
}

export function realtimeVoiceOwnedByConversation(
  conversationKey: string | null | undefined,
  ownerKey: string | null,
  requested: boolean,
): boolean {
  return requested && !!conversationKey && ownerKey === conversationKey;
}

function realtimeEventSeq(event: Record<string, unknown>): number | null {
  return typeof event.seq === 'number' && Number.isSafeInteger(event.seq) && event.seq >= 0
    ? event.seq
    : null;
}

function voiceTranscriptRole(value: unknown): VoiceTranscriptRole | null {
  return value === 'user' || value === 'assistant' ? value : null;
}

export function mergeRealtimeTranscriptText(current: string, incoming: string): string {
  if (!incoming) return current;
  if (!current) return incoming;
  // Cumulative transcript snapshots replace/confirm prefixes. Exact chunks are
  // deliberately appended: "yes yes" and no-space languages are valid speech.
  // Cross-transport exact mirrors are paired FIFO in the reducer below.
  if (incoming !== current && incoming.startsWith(current)) return incoming;
  if (incoming !== current && current.startsWith(incoming)) return current;
  return `${current}${incoming}`;
}

const MAX_MIRROR_ENTRIES = 2_048;
const MAX_MIRROR_TEXT_CHARS = 256 * 1024;

function boundMirrorQueue<T extends { text: string }>(queue: T[]): T[] {
  let start = Math.max(0, queue.length - MAX_MIRROR_ENTRIES);
  let chars = 0;
  for (let index = queue.length - 1; index >= start; index -= 1) {
    chars += queue[index].text.length;
    if (chars > MAX_MIRROR_TEXT_CHARS) {
      start = index + 1;
      break;
    }
  }
  return start ? queue.slice(start) : queue;
}

function addMirroredChunk(
  queue: VoiceMirrorChunk[],
  role: VoiceTranscriptRole,
  text: string,
): VoiceMirrorChunk[] {
  return boundMirrorQueue([...queue, { role, text }]);
}

function consumeMirroredChunk(
  queue: VoiceMirrorChunk[],
  role: VoiceTranscriptRole,
  text: string,
): { matched: boolean; queue: VoiceMirrorChunk[] } {
  const index = queue.findIndex((entry) => entry.role === role && entry.text === text);
  if (index < 0) return { matched: false, queue };
  return { matched: true, queue: [...queue.slice(0, index), ...queue.slice(index + 1)] };
}

function clearTranscriptMirrorQueues(state: RealtimeVoiceUiState): RealtimeVoiceUiState {
  if (
    !state.unmatchedRawTranscriptChunks.length
    && !state.unmatchedNormalizedTranscriptChunks.length
    && !state.unmatchedRawTerminals.length
    && !state.unmatchedNormalizedTerminals.length
  ) return state;
  return {
    ...state,
    unmatchedRawTranscriptChunks: [],
    unmatchedNormalizedTranscriptChunks: [],
    unmatchedRawTerminals: [],
    unmatchedNormalizedTerminals: [],
  };
}

function clearTranscriptMirrorsForRole(
  state: RealtimeVoiceUiState,
  role: VoiceTranscriptRole,
): RealtimeVoiceUiState {
  return {
    ...state,
    unmatchedRawTranscriptChunks: state.unmatchedRawTranscriptChunks.filter((entry) => entry.role !== role),
    unmatchedNormalizedTranscriptChunks: state.unmatchedNormalizedTranscriptChunks.filter((entry) => entry.role !== role),
  };
}

function clearTerminalMirrorsForRole(
  state: RealtimeVoiceUiState,
  role: VoiceTranscriptRole,
): RealtimeVoiceUiState {
  return {
    ...state,
    unmatchedRawTerminals: state.unmatchedRawTerminals.filter((entry) => entry.role !== role),
    unmatchedNormalizedTerminals: state.unmatchedNormalizedTerminals.filter((entry) => entry.role !== role),
  };
}

function finalizeRealtimeVoiceTurns(
  state: RealtimeVoiceUiState,
  role?: VoiceTranscriptRole,
): RealtimeVoiceUiState {
  const activeEntries = Object.entries(state.activeTurnSeq)
    .filter(([activeRole]) => !role || activeRole === role) as Array<[VoiceTranscriptRole, number]>;
  if (!activeEntries.length) return state;
  const activeKeys = new Set(activeEntries.map(([activeRole, seq]) => `${activeRole}:${seq}`));
  const turns = state.turns.map((turn) => (
    turn.callId === state.callId && activeKeys.has(`${turn.role}:${turn.seq}`)
      ? { ...turn, status: 'final' as const }
      : turn
  ));
  const activeTurnSeq = { ...state.activeTurnSeq };
  for (const [activeRole] of activeEntries) delete activeTurnSeq[activeRole];
  return { ...state, turns, activeTurnSeq };
}

/** Marks only the lines this event created; a revised line keeps its first time. */
function stampSpokenAt(before: RealtimeVoiceUiState, after: RealtimeVoiceUiState, spokenAt: number): RealtimeVoiceUiState {
  const key = (turn: VoiceTurn) => `${turn.callId}:${turn.role}:${turn.seq}`;
  const known = new Set(before.turns.map(key));
  return { ...after, turns: after.turns.map((turn) => (
    known.has(key(turn)) || turn.spokenAt !== undefined ? turn : { ...turn, spokenAt }
  )) };
}

function applyRealtimeTranscript(
  state: RealtimeVoiceUiState,
  role: VoiceTranscriptRole,
  text: string,
  seq: number,
  order: number,
  final: boolean,
): RealtimeVoiceUiState {
  const activeSeq = state.activeTurnSeq[role];
  if (activeSeq === undefined) {
    return {
      ...state,
      turns: [...state.turns, {
        callId: state.callId,
        seq,
        order,
        role,
        text,
        status: final ? 'final' : 'streaming',
      }],
      activeTurnSeq: final ? state.activeTurnSeq : { ...state.activeTurnSeq, [role]: seq },
    };
  }

  const turns = state.turns.map((turn) => {
    if (turn.callId !== state.callId || turn.role !== role || turn.seq !== activeSeq) return turn;
    // Both measured `*.added` events and normalized `transcript` events carry
    // deltas. Append literally so three identical real chunks remain three;
    // cross-transport mirrors are removed before this function is called.
    const nextText = final && text ? text : `${turn.text}${text}`;
    return { ...turn, text: nextText, status: final ? 'final' as const : turn.status };
  });
  if (!final) return { ...state, turns };
  const activeTurnSeq = { ...state.activeTurnSeq };
  delete activeTurnSeq[role];
  return { ...state, turns, activeTurnSeq };
}

function terminalTextKey(text: string): string {
  return normalizedVoiceText(text);
}

function updateFinalTranscriptTurn(
  state: RealtimeVoiceUiState,
  role: VoiceTranscriptRole,
  turnSeq: number,
  text: string,
): RealtimeVoiceUiState {
  const activeTurnSeq = { ...state.activeTurnSeq };
  if (activeTurnSeq[role] === turnSeq) delete activeTurnSeq[role];
  return {
    ...state,
    activeTurnSeq,
    turns: state.turns.map((turn) => (
      turn.callId === state.callId && turn.role === role && turn.seq === turnSeq
        ? { ...turn, text: text || turn.text, status: 'final' as const }
        : turn
    )),
    ...(role === 'user' ? { committedUserSeq: turnSeq } : {}),
  };
}

function consumeTerminalMirror(
  queue: VoiceTerminalMirror[],
  role: VoiceTranscriptRole,
  text: string,
): { match: VoiceTerminalMirror | null; queue: VoiceTerminalMirror[] } {
  const key = terminalTextKey(text);
  const index = queue.findIndex((entry) => entry.role === role && terminalTextKey(entry.text) === key);
  if (index < 0) return { match: null, queue };
  return {
    match: queue[index],
    queue: [...queue.slice(0, index), ...queue.slice(index + 1)],
  };
}

function appendTerminalMirror(
  queue: VoiceTerminalMirror[],
  mirror: VoiceTerminalMirror,
): VoiceTerminalMirror[] {
  return boundMirrorQueue([...queue, mirror]);
}

function oppositeTerminalQueue(
  state: RealtimeVoiceUiState,
  transport: VoiceTranscriptTransport,
): VoiceTerminalMirror[] {
  return transport === 'raw' ? state.unmatchedNormalizedTerminals : state.unmatchedRawTerminals;
}

function applyTransportDelta(
  state: RealtimeVoiceUiState,
  transport: VoiceTranscriptTransport,
  role: VoiceTranscriptRole,
  text: string,
  seq: number,
  order: number,
): RealtimeVoiceUiState {
  const oppositeChunks = transport === 'raw'
    ? state.unmatchedNormalizedTranscriptChunks
    : state.unmatchedRawTranscriptChunks;
  const mirrored = consumeMirroredChunk(oppositeChunks, role, text);
  if (mirrored.matched) {
    return transport === 'raw'
      ? { ...state, eventOrder: order, unmatchedNormalizedTranscriptChunks: mirrored.queue }
      : { ...state, eventOrder: order, unmatchedRawTranscriptChunks: mirrored.queue };
  }

  // A terminal-only counterpart may arrive before this transport's delayed
  // chunks. Keep rendering one row and let its terminal event consume the
  // authoritative mirror rather than flashing a duplicate streaming bubble.
  const normalizedDelta = terminalTextKey(text);
  if (oppositeTerminalQueue(state, transport).some((entry) => (
    entry.role === role
    && (terminalTextKey(entry.text).includes(normalizedDelta) || normalizedDelta.includes(terminalTextKey(entry.text)))
  ))) {
    return { ...state, eventOrder: order };
  }

  const withMirror = transport === 'raw'
    ? {
      ...state,
      eventOrder: order,
      unmatchedRawTranscriptChunks: addMirroredChunk(state.unmatchedRawTranscriptChunks, role, text),
    }
    : {
      ...state,
      eventOrder: order,
      unmatchedNormalizedTranscriptChunks: addMirroredChunk(state.unmatchedNormalizedTranscriptChunks, role, text),
    };
  return applyRealtimeTranscript(withMirror, role, text, seq, order, false);
}

function finalizeTransportTranscript(
  state: RealtimeVoiceUiState,
  transport: VoiceTranscriptTransport,
  role: VoiceTranscriptRole,
  text: string,
  seq: number,
  order: number,
  source: string,
  sourceId: string | null = null,
): RealtimeVoiceUiState {
  const oppositeKey = transport === 'raw' ? 'unmatchedNormalizedTerminals' : 'unmatchedRawTerminals';
  const ownKey = transport === 'raw' ? 'unmatchedRawTerminals' : 'unmatchedNormalizedTerminals';
  const opposite = consumeTerminalMirror(state[oppositeKey], role, text);
  if (opposite.match) {
    const activeSeq = state.activeTurnSeq[role];
    let next = updateFinalTranscriptTurn(
      { ...state, eventOrder: order, [oppositeKey]: opposite.queue },
      role,
      opposite.match.turnSeq,
      text,
    );
    // If delayed chunks created a provisional row before the opposite terminal
    // was visible, retire that provisional mirror now that identity is proven.
    if (activeSeq !== undefined && activeSeq !== opposite.match.turnSeq) {
      next = {
        ...next,
        turns: next.turns.filter((turn) => !(
          turn.callId === next.callId && turn.role === role && turn.seq === activeSeq
        )),
      };
      const activeTurnSeq = { ...next.activeTurnSeq };
      delete activeTurnSeq[role];
      next.activeTurnSeq = activeTurnSeq;
    }
    next = clearTranscriptMirrorsForRole(next, role);
    if (role === 'user') {
      next = {
        ...next,
        committedUserTransports: [...new Set([...state.committedUserTransports, transport])],
      };
    }
    return next;
  }


  // The durable handoff can commit a user row before either transcript
  // transport reaches its terminal event. Each transport may adopt that row
  // once; a second terminal from the same transport is a distinct utterance.
  if (
    role === 'user'
    && state.committedUserSeq !== null
    && !state.committedUserTransports.includes(transport)
  ) {
    const committed = state.turns.find((turn) => (
      turn.callId === state.callId && turn.role === role && turn.seq === state.committedUserSeq
    ));
    const authoritativeText = committed && terminalTextKey(committed.text) === terminalTextKey(text)
      ? committed.text
      : text;
    return {
      ...updateFinalTranscriptTurn(
        { ...state, eventOrder: order },
        role,
        state.committedUserSeq,
        authoritativeText,
      ),
      committedUserTransports: [...state.committedUserTransports, transport],
    };
  }

  const key = terminalTextKey(text);
  const ownQueue = state[ownKey];
  const ownIndex = ownQueue.findIndex((entry) => (
    entry.role === role
    && terminalTextKey(entry.text) === key
    && (
      (!!sourceId && sourceId === entry.sourceId)
      || (transport === 'raw' && source === 'turn.done' && entry.source !== 'turn.done')
    )
  ));
  if (ownIndex >= 0) {
    const existing = ownQueue[ownIndex];
    const updated = ownQueue.slice();
    updated[ownIndex] = { ...existing, text: text || existing.text, source, sourceId: sourceId || existing.sourceId };
    return updateFinalTranscriptTurn(
      { ...state, eventOrder: order, [ownKey]: updated },
      role,
      existing.turnSeq,
      text,
    );
  }

  const activeSeq = state.activeTurnSeq[role];
  const applied = applyRealtimeTranscript({ ...state, eventOrder: order }, role, text, seq, order, true);
  const turnSeq = activeSeq ?? seq;
  const turnText = applied.turns.find((turn) => (
    turn.callId === applied.callId && turn.role === role && turn.seq === turnSeq
  ))?.text || text;
  if (!terminalTextKey(turnText)) return applied;
  const mirror: VoiceTerminalMirror = { role, text: turnText, turnSeq, source, sourceId };
  return {
    ...applied,
    [ownKey]: appendTerminalMirror(applied[ownKey], mirror),
    ...(role === 'user' ? {
      committedUserSeq: turnSeq,
      committedUserItemId: null,
      committedUserTransports: [transport],
    } : {}),
  };
}

function finalizeRawBoundary(
  state: RealtimeVoiceUiState,
  role: VoiceTranscriptRole,
  order: number,
  source: string,
): RealtimeVoiceUiState {
  const activeSeq = state.activeTurnSeq[role];
  if (activeSeq === undefined) return { ...state, eventOrder: order };
  const turn = state.turns.find((entry) => (
    entry.callId === state.callId && entry.role === role && entry.seq === activeSeq
  ));
  if (!turn?.text) return finalizeRealtimeVoiceTurns({ ...state, eventOrder: order }, role);
  return finalizeTransportTranscript(state, 'raw', role, turn.text, activeSeq, order, source);
}

function voiceStableValue(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? String(value);
  if (Array.isArray(value)) return `[${value.map(voiceStableValue).join(',')}]`;
  return `{${Object.entries(value as Record<string, unknown>)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, entry]) => `${JSON.stringify(key)}:${voiceStableValue(entry)}`)
    .join(',')}}`;
}

function realtimeToolFromItem(value: unknown): ToolUse | null {
  if (!value || typeof value !== 'object') return null;
  const item = value as Record<string, unknown>;
  if (realtimeRelayRequest(item)) {
    // This is the invisible speech-model → durable-provider transport, not a
    // user-facing execution step. The host executor events below carry the
    // real tool activity and remain fully visible.
    return null;
  }
  switch (item.type) {
    case 'commandExecution':
      return { name: 'exec_command', input: { command: item.command, cwd: item.cwd } };
    case 'mcpToolCall':
      return { name: String(item.tool || item.server || 'tool'), input: item.arguments };
    case 'dynamicToolCall':
      return { name: String(item.tool || 'tool'), input: item.arguments };
    case 'webSearch':
      return { name: 'web_search', input: { query: item.query } };
    case 'fileChange':
      return { name: 'apply_patch', input: { changes: item.changes } };
    case 'imageView':
      return { name: 'view_image', input: { path: item.path } };
    case 'imageGeneration':
      return { name: 'generate_image', input: {} };
    default:
      return null;
  }
}

function realtimeRelayRequest(item: Record<string, unknown>): string | null {
  const namespace = typeof item.namespace === 'string' ? item.namespace : '';
  const toolName = typeof item.tool === 'string' ? item.tool : '';
  if (
    item.type !== 'dynamicToolCall'
    || !((namespace === 'cortex_relay' && toolName === 'execute_task')
      || toolName === 'cortex_relay.execute_task')
  ) return null;
  let args = item.arguments;
  if (typeof args === 'string') {
    try { args = JSON.parse(args); } catch { return null; }
  }
  if (!args || typeof args !== 'object') return null;
  const request = (args as { request?: unknown }).request;
  return typeof request === 'string' && request.trim() ? request.trim() : null;
}

function attachRealtimeUserAlias(state: RealtimeVoiceUiState, alias: string, aliasKey: string): RealtimeVoiceUiState {
  if (state.turns.some((turn) => turn.aliasKeys?.includes(aliasKey))) return state;
  // execute_task calls correspond to handoffs FIFO. Picking the oldest final
  // unaliased row stays correct even if the user starts another utterance while
  // the relay is still producing the first tool call.
  const pending = state.turns.find((turn) => (
    turn.callId === state.callId
    && turn.role === 'user'
    && turn.status === 'final'
    && !turn.aliasKeys?.length
  ));
  const seq = pending?.seq ?? state.committedUserSeq ?? state.activeTurnSeq.user;
  if (seq === undefined || seq === null) return state;
  return {
    ...state,
    turns: state.turns.map((turn) => {
      if (turn.callId !== state.callId || turn.role !== 'user' || turn.seq !== seq) return turn;
      const aliases = turn.aliases || [];
      const aliasKeys = turn.aliasKeys || [];
      return {
        ...turn,
        aliases: aliases.includes(alias) ? aliases : [...aliases, alias],
        aliasKeys: [...aliasKeys, aliasKey],
      };
    }),
  };
}

function realtimeHandoffTranscript(item: Record<string, unknown>): string | null {
  if (item.type !== 'handoff_request') return null;
  if (typeof item.input_transcript === 'string' && item.input_transcript.trim()) {
    return item.input_transcript.trim();
  }
  if (!Array.isArray(item.active_transcript)) return null;
  const text = item.active_transcript
    .filter((entry) => entry && typeof entry === 'object' && (entry as { role?: unknown }).role === 'user')
    .map((entry) => typeof (entry as { text?: unknown }).text === 'string' ? String((entry as { text: string }).text) : '')
    .filter(Boolean)
    .join(' ')
    .trim();
  return text || null;
}

function realtimeHandoffId(item: Record<string, unknown>): string | null {
  const value = item.handoff_id || item.item_id || item.id;
  return typeof value === 'string' && value ? value : null;
}

function commitRealtimeUserTurn(
  state: RealtimeVoiceUiState,
  text: string,
  seq: number,
  order: number,
  itemId: string | null,
): RealtimeVoiceUiState {
  const clean = text.trim();
  if (!clean) return state;

  if (state.committedUserSeq !== null) {
    const current = state.turns.find((turn) => (
      turn.callId === state.callId && turn.role === 'user' && turn.seq === state.committedUserSeq
    ));
    const sameItem = !!itemId && itemId === state.committedUserItemId;
    const adoptsRawCommit = !!itemId
      && state.committedUserItemId === null
      && !!current
      && normalizedVoiceText(current.text) === normalizedVoiceText(clean);
    if (!itemId || sameItem || adoptsRawCommit) {
      return {
        ...state,
        committedUserItemId: itemId || state.committedUserItemId,
        turns: state.turns.map((turn) => (
          turn.callId === state.callId && turn.role === 'user' && turn.seq === state.committedUserSeq
            ? { ...turn, text: clean, status: 'final' as const }
            : turn
        )),
      };
    }
  }

  // A new handoff id is a new utterance even when the text repeats ("yes",
  // "continue"). Clear the prior commit before using the generic upsert path.
  const base = {
    ...state,
    committedUserSeq: null,
    committedUserItemId: null,
    committedUserTransports: [],
  };
  const activeSeq = base.activeTurnSeq.user;
  const committed = applyRealtimeTranscript(base, 'user', clean, seq, order, true);
  return {
    ...committed,
    committedUserSeq: activeSeq ?? seq,
    committedUserItemId: itemId,
  };
}

function realtimeItemText(value: unknown): { kind: 'progress' | 'thinking'; text: string } | null {
  if (!value || typeof value !== 'object') return null;
  const item = value as Record<string, unknown>;
  if (item.type === 'agentMessage' && typeof item.text === 'string' && item.text.trim()) {
    return { kind: 'progress', text: item.text };
  }
  if (item.type !== 'reasoning') return null;
  const direct = typeof item.text === 'string' ? item.text : '';
  const summary = Array.isArray(item.summary)
    ? item.summary.map((entry) => (
      typeof entry === 'string'
        ? entry
        : entry && typeof entry === 'object' && typeof (entry as { text?: unknown }).text === 'string'
          ? String((entry as { text: string }).text)
          : ''
    )).filter(Boolean).join('\n')
    : '';
  const text = direct || summary;
  return text.trim() ? { kind: 'thinking', text } : null;
}

function realtimeItemKey(item: Record<string, unknown>, fallback: string): string {
  const id = item.id || item.item_id || item.handoff_id || item.callId || item.call_id;
  if (typeof id === 'string' && id) return `item:${id}`;
  const tool = realtimeToolFromItem(item);
  return tool ? `tool:${tool.name}:${voiceStableValue(tool.input)}` : fallback;
}

function updateVoiceWorkGroup(
  state: RealtimeVoiceUiState,
  groupId: string,
  seq: number,
  order: number,
  update: (entries: VoiceWorkEntry[]) => VoiceWorkEntry[],
): RealtimeVoiceUiState {
  const existingIndex = state.workGroups.findIndex((group) => group.id === groupId && group.callId === state.callId);
  if (existingIndex < 0) {
    return {
      ...state,
      workGroups: [...state.workGroups, {
        id: groupId,
        callId: state.callId,
        firstSeq: seq,
        firstOrder: order,
        status: 'streaming',
        entries: update([]),
      }],
      activeWorkGroupId: groupId,
    };
  }
  const workGroups = state.workGroups.slice();
  const existing = workGroups[existingIndex];
  workGroups[existingIndex] = {
    ...existing,
    firstSeq: Math.min(existing.firstSeq, seq),
    firstOrder: Math.min(existing.firstOrder, order),
    entries: update(existing.entries),
  };
  return { ...state, workGroups, activeWorkGroupId: groupId };
}

function beginVoiceWorkGroup(
  state: RealtimeVoiceUiState,
  input: {
    id: string;
    seq: number;
    order: number;
    workState: 'running' | 'queued';
    startedAt?: number;
    voiceTurnId?: string;
    slug?: string;
    sessionId?: string;
  },
): RealtimeVoiceUiState {
  const existing = state.workGroups.find((group) => group.id === input.id && group.callId === state.callId);
  const makeActive = input.workState !== 'queued' || state.activeWorkGroupId === null;
  if (existing) {
    return {
      ...state,
      activeWorkGroupId: makeActive ? input.id : state.activeWorkGroupId,
      workGroups: state.workGroups.map((group) => group === existing ? {
        ...group,
        status: 'streaming',
        workState: input.workState,
        startedAt: input.startedAt || group.startedAt,
        voiceTurnId: input.voiceTurnId || group.voiceTurnId,
        slug: input.slug || group.slug,
        sessionId: input.sessionId || group.sessionId,
      } : group),
    };
  }
  return {
    ...state,
    activeWorkGroupId: makeActive ? input.id : state.activeWorkGroupId,
    workGroups: [...state.workGroups, {
      id: input.id,
      callId: state.callId,
      firstSeq: input.seq,
      firstOrder: input.order,
      status: 'streaming',
      workState: input.workState,
      startedAt: input.startedAt,
      voiceTurnId: input.voiceTurnId,
      slug: input.slug,
      sessionId: input.sessionId,
      entries: [],
    }],
  };
}

function upsertVoiceWorkEntry(
  state: RealtimeVoiceUiState,
  entry: VoiceWorkEntry,
  options: { appendText?: boolean; replaceAgentDelta?: boolean } = {},
): RealtimeVoiceUiState {
  const groupId = state.activeWorkGroupId || `work:${entry.seq}`;
  return updateVoiceWorkGroup(state, groupId, entry.seq, entry.order, (current) => {
    let entries = options.replaceAgentDelta
      ? current.filter((candidate) => candidate.key !== 'agent-delta')
      : current.slice();
    const index = entries.findIndex((candidate) => candidate.key === entry.key);
    if (index < 0) return [...entries, entry].sort((left, right) => left.order - right.order);
    const previous = entries[index];
    entries[index] = options.appendText && previous.kind !== 'tool' && entry.kind !== 'tool'
      ? { ...entry, seq: previous.seq, order: previous.order, text: `${previous.text}${entry.text}` }
      : { ...entry, seq: previous.seq, order: previous.order };
    return entries.sort((left, right) => left.order - right.order);
  });
}

function completeVoiceWorkGroup(state: RealtimeVoiceUiState, requestedId?: string): RealtimeVoiceUiState {
  // A completion carrying an explicit id may belong to a queued/superseded job
  // whose start edge fell outside the replay window. Never let that stale edge
  // finalize whichever unrelated work group happens to be active now.
  const groupId = requestedId
    ? state.workGroups.some((group) => group.id === requestedId) ? requestedId : null
    : state.activeWorkGroupId;
  if (!groupId) return state;
  return {
    ...state,
    workGroups: state.workGroups.map((group) => (
      group.callId === state.callId && group.id === groupId
        ? { ...group, status: 'final' as const, completedAt: Date.now() }
        : group
    )),
    activeWorkGroupId: state.activeWorkGroupId === groupId ? null : state.activeWorkGroupId,
  };
}

export function realtimeVoiceUiReducer(
  state: RealtimeVoiceUiState,
  input: RealtimeVoiceUiInput,
): RealtimeVoiceUiState {
  if (input.kind === 'reset') return emptyRealtimeVoiceUiState();
  if (input.kind === 'call_identified') return { ...state, historyCallId: input.historyCallId };
  if (input.kind === 'call_started') {
    return {
      ...emptyRealtimeVoiceUiState(state.callId + 1),
      active: true,
      relayMode: input.relayMode === true,
    };
  }
  if (input.kind === 'call_stopped') {
    const finalized = clearTranscriptMirrorQueues(finalizeRealtimeVoiceTurns(state));
    const completedAt = Date.now();
    return {
      ...finalized,
      active: false,
      committedUserSeq: null,
      committedUserItemId: null,
      committedUserTransports: [],
      rawInputTurnActive: false,
      workGroups: finalized.workGroups.map((group) => ({
        ...group,
        status: 'final',
        completedAt: group.completedAt ?? completedAt,
      })),
      activeWorkGroupId: null,
      activeExecutorMessageKey: null,
    };
  }
  if (input.kind === 'raw') {
    const type = typeof input.event.type === 'string' ? input.event.type : '';
    const order = state.eventOrder + 1;
    if (type === 'input_audio_buffer.speech_started' || type === 'input_transcript.added') {
      const newUtterance = type === 'input_audio_buffer.speech_started' || !state.rawInputTurnActive;
      let started: RealtimeVoiceUiState = {
        ...state,
        eventOrder: order,
        rawInputTurnActive: true,
        ...(newUtterance ? {
          committedUserSeq: null,
          committedUserItemId: null,
          committedUserTransports: [],
        } : {}),
      };
      if (newUtterance) started = clearTerminalMirrorsForRole(started, 'user');
      started = finalizeRawBoundary(started, 'assistant', order, 'barge-in');
      if (type !== 'input_transcript.added') return started;
      const item = input.event.item && typeof input.event.item === 'object'
        ? input.event.item as Record<string, unknown>
        : {};
      const text = typeof item.text === 'string' ? item.text : '';
      if (!text) return started;
      const activeSeq = started.activeTurnSeq.user;
      const rawTurnSeq = activeSeq === undefined ? started.rawTurnSeq + 1 : started.rawTurnSeq;
      return applyTransportDelta(
        { ...started, rawTurnSeq },
        'raw',
        'user',
        text,
        activeSeq ?? -rawTurnSeq,
        order,
      );
    }
    if (type === 'turn.created') {
      const turn = input.event.turn && typeof input.event.turn === 'object'
        ? input.event.turn as Record<string, unknown>
        : {};
      if (turn.role !== 'user' || state.rawInputTurnActive) return state;
      return clearTerminalMirrorsForRole({
        ...state,
        eventOrder: order,
        rawInputTurnActive: true,
        committedUserSeq: null,
        committedUserItemId: null,
        committedUserTransports: [],
      }, 'user');
    }
    if (type === 'output_transcript.added') {
      const item = input.event.item && typeof input.event.item === 'object'
        ? input.event.item as Record<string, unknown>
        : {};
      const text = typeof item.text === 'string' ? item.text : '';
      if (!text) return state;
      const activeSeq = state.activeTurnSeq.assistant;
      const rawTurnSeq = activeSeq === undefined ? state.rawTurnSeq + 1 : state.rawTurnSeq;
      const seq = activeSeq ?? -rawTurnSeq;
      return applyTransportDelta({ ...state, rawTurnSeq }, 'raw', 'assistant', text, seq, order);
    }
    if (type === 'turn.done') {
      const turn = input.event.turn && typeof input.event.turn === 'object'
        ? input.event.turn as Record<string, unknown>
        : {};
      const role = voiceTranscriptRole(turn.role);
      const text = typeof turn.transcript === 'string' ? turn.transcript : '';
      if (!role) return state;
      const activeSeq = state.activeTurnSeq[role];
      const rawTurnSeq = activeSeq === undefined
        ? state.rawTurnSeq + 1
        : state.rawTurnSeq;
      const seq = activeSeq ?? -rawTurnSeq;
      const next = { ...state, eventOrder: order, rawTurnSeq, rawInputTurnActive: role === 'user' ? false : state.rawInputTurnActive };
      const sourceId = typeof turn.id === 'string' && turn.id ? turn.id : null;
      if (text) return finalizeTransportTranscript(next, 'raw', role, text, seq, order, 'turn.done', sourceId);
      return finalizeRawBoundary(next, role, order, 'turn.done');
    }
    if (type === 'response.done' || type === 'response.cancelled') {
      return finalizeRawBoundary(state, 'assistant', order, type);
    }
    if (type === 'session.context.appended') {
      // The measured v3 data channel closes short spoken acknowledgements with
      // this marker and emits no assistant turn.done/response.done event.
      return finalizeRawBoundary(state, 'assistant', order, type);
    }
    return state;
  }

  const event = input.event;
  if (event.type === 'screen_task' && typeof event.request === 'string' && typeof event.call === 'string') {
    const at = state.eventOrder + 1;
    return { ...state, eventOrder: at, turns: [...state.turns, {
      callId: state.callId, seq: at, order: at, role: 'assistant', text: event.request, status: 'final',
      screenTask: { call: event.call, since: Number(event.since) || 0 },
    }] };
  }
  if (event.type === 'voice_history_warning') return { ...state, historyWarning: 'Voice history could not be saved. The current audio can continue.' };
  const seq = realtimeEventSeq(event);
  if (seq === null || state.seenSeqs.includes(seq)) return state;
  const seenSeqs = [...state.seenSeqs, seq].slice(-MAX_REALTIME_UI_EVENT_SEQS);
  const order = state.eventOrder + 1;
  let next: RealtimeVoiceUiState = { ...state, eventOrder: order, seenSeqs };
  const sourceMethod = typeof event.sourceMethod === 'string' ? event.sourceMethod : '';

  if (event.type === 'transcript' || event.type === 'transcript_done') {
    const role = voiceTranscriptRole(event.role);
    const value = event.type === 'transcript' ? event.delta : event.text;
    if (!role || typeof value !== 'string') return next;
    const applied = event.type === 'transcript'
      ? applyTransportDelta(next, 'normalized', role, value, seq, order)
      : finalizeTransportTranscript(next, 'normalized', role, value, seq, order, 'transcript_done');
    return typeof event.spokenAt === 'number' ? stampSpokenAt(state, applied, event.spokenAt) : applied;
  }

  // Relay-thread turn/item/delta notifications describe the invisible Codex
  // transport shell. Only its handoff_request represents user content; all
  // real delegated work arrives under the executor_* event family.
  if (next.relayMode && (event.type === 'turn_started' || event.type === 'turn_completed' || event.type === 'delta')) {
    return next;
  }

  if (event.type === 'executor_queued' || event.type === 'executor_started') {
    const rawId = event.type === 'executor_started' ? event.callId || event.turnId : event.turnId;
    const callId = event.callId || rawId;
    const id = typeof callId === 'string' && callId ? `executor_started:${callId}` : `executor_started:${seq}`;
    return beginVoiceWorkGroup(
      event.type === 'executor_started' ? { ...next, activeExecutorMessageKey: null } : next,
      {
        id,
        seq,
        order,
        workState: event.type === 'executor_queued' ? 'queued' : 'running',
        startedAt: typeof event.startedAt === 'number' ? event.startedAt : Date.now(),
        voiceTurnId: typeof event.voiceTurnId === 'string' ? event.voiceTurnId : undefined,
        slug: typeof event.slug === 'string' ? event.slug : undefined,
        sessionId: typeof event.sessionId === 'string' ? event.sessionId : undefined,
      },
    );
  }

  if (event.type === 'turn_started') {
    const rawId = event.turnId;
    return {
      ...next,
      activeWorkGroupId: typeof rawId === 'string' && rawId ? `turn_started:${rawId}` : `turn_started:${seq}`,
    };
  }

  if (event.type === 'executor_stopping') {
    const requestedVoiceTurnId = typeof event.voiceTurnId === 'string' ? event.voiceTurnId : null;
    return {
      ...next,
      workGroups: next.workGroups.map((group) => (
        (requestedVoiceTurnId ? group.voiceTurnId === requestedVoiceTurnId : group.id === next.activeWorkGroupId)
          ? { ...group, workState: 'stopping' as const }
          : group
      )),
    };
  }

  if (event.type === 'turn_control' && event.event && typeof event.event === 'object') {
    const controlEvent = event.event as Record<string, unknown>;
    if (controlEvent.type !== 'stop_requested') return next;
    const requestedVoiceTurnId = typeof event.voiceTurnId === 'string' ? event.voiceTurnId : null;
    return {
      ...next,
      workGroups: next.workGroups.map((group) => (
        (requestedVoiceTurnId ? group.voiceTurnId === requestedVoiceTurnId : group.id === next.activeWorkGroupId)
          ? { ...group, workState: 'stopping' as const }
          : group
      )),
    };
  }

  if (event.type === 'item' && event.item && typeof event.item === 'object') {
    const item = event.item as Record<string, unknown>;
    const handoffText = realtimeHandoffTranscript(item);
    if (handoffText) {
      // The handoff is the authoritative start of a new user turn. Some v3
      // streams omit or reorder the raw speech_started boundary; finalize the
      // prior assistant row here so its answer can never absorb the result of
      // this newly delegated request.
      const bounded = finalizeRawBoundary(next, 'assistant', order, 'handoff_request');
      return commitRealtimeUserTurn(bounded, handoffText, seq, order, realtimeHandoffId(item));
    }
    const relayRequest = realtimeRelayRequest(item);
    if (relayRequest) return attachRealtimeUserAlias(next, relayRequest, realtimeItemKey(item, `relay:${seq}`));
    if (next.relayMode) return next;
    const tool = realtimeToolFromItem(item);
    const key = realtimeItemKey(item, `item:${seq}`);
    if (tool) {
      return upsertVoiceWorkEntry(next, { key, seq, order, kind: 'tool', tool, sourceMethod });
    }
    const content = realtimeItemText(item);
    if (content) {
      return upsertVoiceWorkEntry(next, {
        key,
        seq,
        order,
        kind: content.kind,
        text: content.text,
        sourceMethod,
      }, { replaceAgentDelta: item.type === 'agentMessage' });
    }
    return next;
  }

  if ((event.type === 'delta' || event.type === 'executor_delta') && typeof event.text === 'string' && event.text) {
    const itemId = typeof event.itemId === 'string' && event.itemId ? event.itemId : null;
    const key = itemId
      ? `item:${itemId}`
      : event.type === 'executor_delta'
        ? next.activeExecutorMessageKey || 'executor-delta'
        : 'agent-delta';
    return upsertVoiceWorkEntry(next, {
      key,
      seq,
      order,
      kind: 'progress',
      text: event.text,
      sourceMethod,
    }, { appendText: true });
  }

  if (event.type === 'executor_event' && event.event && typeof event.event === 'object') {
    const executorEvent = event.event as Record<string, unknown>;
    if (executorEvent.type === 'message') {
      // `TurnStreamEvent.message` means a new canonical assistant bubble. Keep
      // following deltas separate so each provider row can recover its event
      // order instead of matching one concatenated executor transcript.
      return { ...next, activeExecutorMessageKey: `executor-message:${seq}` };
    }
    if (executorEvent.type === 'tool' && typeof executorEvent.name === 'string') {
      const stepName = executorEvent.name;
      const withStep = {
        ...next,
        workGroups: next.workGroups.map((group) => group.id === next.activeWorkGroupId
          ? { ...group, latestStep: stepName.slice(0, 80) }
          : group),
      };
      return upsertVoiceWorkEntry(withStep, {
        key: `executor-tool:${seq}`,
        seq,
        order,
        kind: 'tool',
        tool: { name: stepName, input: executorEvent.input },
        sourceMethod,
      });
    }
    if (executorEvent.type === 'thinking' && typeof executorEvent.text === 'string' && executorEvent.text) {
      const withStep = {
        ...next,
        workGroups: next.workGroups.map((group) => group.id === next.activeWorkGroupId
          ? { ...group, latestStep: 'Analyzing' }
          : group),
      };
      return upsertVoiceWorkEntry(withStep, {
        key: `executor-thinking:${seq}`,
        seq,
        order,
        kind: 'thinking',
        text: executorEvent.text,
        sourceMethod,
      });
    }
    return next;
  }

  if (event.type === 'turn_completed' || event.type === 'executor_completed') {
    const rawId = event.type === 'executor_completed' ? event.callId || event.turnId : event.turnId;
    const requestedId = typeof rawId === 'string' && rawId ? `${event.type === 'executor_completed' ? 'executor_started' : 'turn_started'}:${rawId}` : undefined;
    const completed = completeVoiceWorkGroup(next, requestedId);
    return event.type === 'executor_completed'
      ? { ...completed, activeExecutorMessageKey: null }
      : completed;
  }

  if (event.type === 'closed' || event.type === 'error') {
    const finalized = clearTranscriptMirrorQueues(finalizeRealtimeVoiceTurns(next));
    const completedAt = Date.now();
    return {
      ...finalized,
      active: false,
      committedUserSeq: null,
      committedUserItemId: null,
      committedUserTransports: [],
      rawInputTurnActive: false,
      workGroups: finalized.workGroups.map((group) => ({
        ...group,
        status: 'final',
        completedAt: group.completedAt ?? completedAt,
      })),
      activeWorkGroupId: null,
      activeExecutorMessageKey: null,
    };
  }

  return next;
}

function normalizedVoiceText(value: string): string {
  return value.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Keep the renderer-known origin of the newest optimistic typed/steered turn
 * when a provider reread replaces those rows with canonical transcript rows.
 * Older turns need no carry-over: they are part of the next call's baseline.
 */
export function preserveLatestNonVoiceTurnOrigin(
  incoming: ChatMessage[],
  previous: ChatMessage[] | null,
): ChatMessage[] {
  if (!previous?.length || !incoming.length) return incoming;
  const previousUserIndex = previous.findLastIndex((message) => message.role === 'user');
  if (previousUserIndex < 0) return incoming;
  const previousUser = previous[previousUserIndex];
  if (previousUser.voice !== false && previousUser.steering !== true) return incoming;

  const previousText = normalizedVoiceText(stripRealtimeDelegationWrapper(previousUser.text));
  if (!previousText) return incoming;

  const candidates = incoming.flatMap((message, index) => (
    message.role === 'user'
    && normalizedVoiceText(stripRealtimeDelegationWrapper(message.text)) === previousText
      ? [index]
      : []
  ));
  if (!candidates.length) return incoming;

  const turnFingerprint = (messages: ChatMessage[], userIndex: number) => {
    const text: string[] = [];
    const thinking: string[] = [];
    const tools: ToolUse[] = [];
    for (let index = userIndex + 1; index < messages.length && messages[index].role !== 'user'; index += 1) {
      if (messages[index].text) text.push(messages[index].text);
      if (messages[index].thinking) thinking.push(messages[index].thinking!);
      tools.push(...(messages[index].toolUses || []));
    }
    const substantive = text.length > 0 || thinking.length > 0 || tools.length > 0;
    return {
      substantive,
      key: voiceStableValue({
        text: normalizedVoiceText(text.join(' ')),
        thinking: normalizedVoiceText(thinking.join(' ')),
        tools,
      }),
    };
  };
  const previousFingerprint = turnFingerprint(previous, previousUserIndex);
  // A bare optimistic user row has no canonical identity. A delayed provider
  // refresh for an earlier same-text voice turn is therefore indistinguishable;
  // keep the optimistic tail in SessionsApp and do not guess here.
  if (!previousFingerprint.substantive) return incoming;
  let incomingUserIndex: number | null = null;
  if (candidates.length === 1) {
    const candidateFingerprint = turnFingerprint(incoming, candidates[0]);
    // If both snapshots contain a finished assistant turn, a mismatch proves
    // that the same-text user row belongs to a different (for example voice)
    // turn and must not inherit typed provenance.
    if (!candidateFingerprint.substantive || previousFingerprint.key !== candidateFingerprint.key) return incoming;
    incomingUserIndex = candidates[0];
  } else {
    const exactTurnCandidates = candidates.filter((index) => {
      const fingerprint = turnFingerprint(incoming, index);
      return fingerprint.substantive && fingerprint.key === previousFingerprint.key;
    });
    // More than one same-text row can land in one provider poll. Bind the
    // optimistic origin only when its following canonical assistant sequence
    // selects exactly one of them; otherwise event-order markers remain the
    // source of truth instead of guessing.
    if (exactTurnCandidates.length === 1) incomingUserIndex = exactTurnCandidates[0];
  }
  if (incomingUserIndex === null) return incoming;
  const incomingUser = incoming[incomingUserIndex];

  const next = incoming.slice();
  next[incomingUserIndex] = {
    ...incomingUser,
    voice: false,
    ...(previousUser.steering === true ? { steering: true } : {}),
    ...(previousUser.clientMessageId ? { clientMessageId: previousUser.clientMessageId } : {}),
  };
  // A typed or steered user row owns the complete following assistant turn,
  // even when a canonical reader aggregates the optimistic streaming rows.
  for (let index = incomingUserIndex + 1; index < next.length && next[index].role !== 'user'; index += 1) {
    next[index] = { ...next[index], voice: false };
  }
  return next;
}

export function isRealtimeVoiceRunCurrent(
  requested: boolean,
  currentGeneration: number,
  expectedGeneration: number,
  ownsConversation: boolean,
): boolean {
  return requested && currentGeneration === expectedGeneration && ownsConversation;
}

/** A provider read that began before any renderer transcript mutation must not
 * replace a newer optimistic typed/steered tail when it settles. */
export function isRealtimeTranscriptRefreshCurrent(
  messagesAtRequest: ChatMessage[] | null,
  currentMessages: ChatMessage[] | null,
): boolean {
  return messagesAtRequest === currentMessages;
}

function voiceTranscriptSemanticKey(role: VoiceTranscriptRole, text: string): string {
  return `${role}\u0000${normalizedVoiceText(stripRealtimeDelegationWrapper(text))}`;
}

export interface NonVoiceTranscriptMarker {
  id: string;
  role: VoiceTranscriptRole,
  text: string;
  order: number;
}

/** Record renderer-known typed provenance in the same event-order space as
 * voice turns. Canonical provider rows can then consume voice/typed tokens FIFO
 * even after the optimistic row has been replaced and chronology is restored. */
export function addNonVoiceTranscriptMarker(
  markers: NonVoiceTranscriptMarker[],
  role: VoiceTranscriptRole,
  text: string,
  order: number,
  markerId = `nonvoice:${order}:${markers.length}`,
): NonVoiceTranscriptMarker[] {
  if (!normalizedVoiceText(stripRealtimeDelegationWrapper(text))) return markers;
  return [...markers, {
    id: markerId,
    role,
    text,
    order,
  }].slice(-MAX_REALTIME_UI_EVENT_SEQS);
}

export function removeNonVoiceTranscriptMarker(
  markers: NonVoiceTranscriptMarker[],
  markerId: string,
): NonVoiceTranscriptMarker[] {
  return markers.filter((marker) => marker.id !== markerId);
}

function voiceToolSemanticKey(tool: ToolUse): string {
  return `${tool.name.trim().toLowerCase()}\u0000${voiceStableValue(tool.input)}`;
}

function voiceMessageIdentity(message: ChatMessage): string {
  return [
    message.role,
    message.timestamp || '',
    message.text,
    voiceStableValue(message.toolUses || []),
    voiceStableValue(message.images || []),
  ].join('\u0000');
}

export function voiceMessageIdentityCounts(messages: ChatMessage[] | null): Map<string, number> {
  return addVoiceMessageBaselineCounts(new Map(), messages || []);
}

/** Add history loaded after call start to the non-candidate baseline. */
export function addVoiceMessageBaselineCounts(
  counts: Map<string, number>,
  messages: readonly ChatMessage[],
): Map<string, number> {
  const next = new Map(counts);
  for (const message of messages || []) {
    const key = voiceMessageIdentity(message);
    next.set(key, (next.get(key) || 0) + 1);
  }
  return next;
}

function enqueueVoiceMatch(map: Map<string, string[]>, key: string, value: string): void {
  if (!key) return;
  const queue = map.get(key);
  if (queue) queue.push(value);
  else map.set(key, [value]);
}

function takeVoiceMatch(map: Map<string, string[]>, key: string, consumed?: ReadonlySet<string>): string | null {
  const queue = map.get(key);
  if (!queue?.length) return null;
  let value: string | null = null;
  while (queue.length && !value) {
    const candidate = queue.shift() || null;
    if (candidate && !consumed?.has(candidate)) value = candidate;
  }
  if (!queue.length) map.delete(key);
  return value;
}

type TranscriptMatch =
  | { kind: 'voice'; id: string; order: number }
  | { kind: 'nonvoice'; id: string; order: number };

function enqueueTranscriptMatch(
  map: Map<string, TranscriptMatch[]>,
  key: string,
  value: TranscriptMatch,
): void {
  if (!key) return;
  const queue = map.get(key);
  if (queue) queue.push(value);
  else map.set(key, [value]);
}

function takeTranscriptMatch(
  map: Map<string, TranscriptMatch[]>,
  key: string,
  matchedTurns: ReadonlySet<string>,
  matchedNonVoice: ReadonlySet<string>,
): TranscriptMatch | null {
  const queue = map.get(key);
  if (!queue?.length) return null;
  while (queue.length) {
    const candidate = queue.shift()!;
    if (candidate.kind === 'voice' ? matchedTurns.has(candidate.id) : matchedNonVoice.has(candidate.id)) continue;
    if (!queue.length) map.delete(key);
    return candidate;
  }
  map.delete(key);
  return null;
}

function takeExplicitNonVoiceMatch(
  map: Map<string, TranscriptMatch[]>,
  key: string,
  matchedNonVoice: ReadonlySet<string>,
): TranscriptMatch | null {
  const queue = map.get(key);
  if (!queue?.length) return null;
  const index = queue.findIndex((candidate) => (
    candidate.kind === 'nonvoice' && !matchedNonVoice.has(candidate.id)
  ));
  if (index < 0) return null;
  const [candidate] = queue.splice(index, 1);
  if (!queue.length) map.delete(key);
  return candidate;
}

export interface VoiceMessageMerge {
  messages: ChatMessage[] | null;
  remainingTurns: VoiceTurn[];
  remainingWorkGroups: VoiceWorkGroup[];
}

/** Locate a live entry between canonical rows already anchored to event order. */
export function realtimeVoiceOverlayInsertionIndex(messages: readonly ChatMessage[], order: number): number {
  let previousAnchor = -1;
  for (let index = 0; index < messages.length; index += 1) {
    const anchor = messages[index].voiceOrder;
    if (typeof anchor !== 'number') continue;
    if (anchor > order) return index;
    previousAnchor = index;
  }
  return previousAnchor >= 0 ? previousAnchor + 1 : messages.length;
}

/**
 * Reconcile the ephemeral event overlay with provider-owned transcript rows.
 * Each provider row consumes at most one matching live item (FIFO), so repeated
 * short phrases such as "yes" remain distinct instead of all disappearing when
 * the first matching poll lands.
 */
export function mergeRealtimeVoiceOverlay(
  messages: ChatMessage[] | null,
  baselineCounts: Map<string, number>,
  turns: VoiceTurn[],
  workGroups: VoiceWorkGroup[],
  nonVoiceTranscriptMarkers: NonVoiceTranscriptMarker[] = [],
): VoiceMessageMerge {
  if (!messages) return { messages, remainingTurns: turns, remainingWorkGroups: workGroups };

  const remainingBaseline = new Map(baselineCounts);
  const candidate = new Set<number>();
  messages.forEach((message, index) => {
    // Archived speech is already an owned voice row, never a provider mirror
    // that may consume a new live utterance with the same short text.
    if (message.clientMessageId?.startsWith('saved-voice:')) return;
    const identity = voiceMessageIdentity(message);
    const priorCount = remainingBaseline.get(identity) || 0;
    if (priorCount > 0) {
      if (priorCount === 1) remainingBaseline.delete(identity);
      else remainingBaseline.set(identity, priorCount - 1);
    } else candidate.add(index);
  });

  const transcriptMatches = new Map<string, TranscriptMatch[]>();
  const transcriptOrders = new Map<string, number>();
  for (const turn of turns) {
    if (turn.status !== 'final') continue;
    const turnKey = `${turn.callId}:${turn.role}:${turn.seq}`;
    transcriptOrders.set(turnKey, turn.order);
    const spellings = new Set([turn.text, ...(turn.aliases || [])]);
    for (const spelling of spellings) {
      const text = normalizedVoiceText(spelling);
      if (text) enqueueTranscriptMatch(transcriptMatches, `${turn.role}\u0000${text}`, {
        kind: 'voice',
        id: turnKey,
        order: turn.order,
      });
    }
  }
  for (const marker of nonVoiceTranscriptMarkers) {
    enqueueTranscriptMatch(
      transcriptMatches,
      voiceTranscriptSemanticKey(marker.role, marker.text),
      { kind: 'nonvoice', id: marker.id, order: marker.order },
    );
  }
  for (const queue of transcriptMatches.values()) {
    queue.sort((left, right) => left.order - right.order);
  }

  const progressMatches = new Map<string, string[]>();
  const toolMatches = new Map<string, string[]>();
  const workOrders = new Map<string, number>();
  for (const group of workGroups) {
    for (const entry of group.entries) {
      const entryKey = `${group.callId}:${group.id}:${entry.key}`;
      workOrders.set(entryKey, entry.order);
      if (entry.kind === 'tool') {
        enqueueVoiceMatch(toolMatches, voiceToolSemanticKey(entry.tool), entryKey);
      } else {
        const text = normalizedVoiceText(entry.text);
        if (text) enqueueVoiceMatch(progressMatches, text, entryKey);
      }
    }
  }

  const matchedTurns = new Set<string>();
  const matchedNonVoice = new Set<string>();
  const matchedWorkEntries = new Set<string>();
  let conversationOrigin: 'voice' | 'nonvoice' | 'unknown' = 'unknown';
  let changed = false;
  const merged = messages.map((message, index) => {
    if (!candidate.has(index)) return message;
    const explicitNonVoice = message.voice === false || message.steering === true;
    let voice = message.voice === true;
    let transcriptOrigin: 'voice' | 'nonvoice' | null = null;
    const matchedOrders: number[] = [];
    const text = normalizedVoiceText(stripRealtimeDelegationWrapper(message.text));
    if (text) {
      const semanticKey = `${message.role}\u0000${text}`;
      const transcript = explicitNonVoice
        ? takeExplicitNonVoiceMatch(transcriptMatches, semanticKey, matchedNonVoice)
        : takeTranscriptMatch(transcriptMatches, semanticKey, matchedTurns, matchedNonVoice);
      if (transcript?.kind === 'voice') {
        transcriptOrigin = 'voice';
        matchedTurns.add(transcript.id);
        const matchedOrder = transcriptOrders.get(transcript.id);
        if (matchedOrder !== undefined) matchedOrders.push(matchedOrder);
        voice = true;
      } else if (transcript?.kind === 'nonvoice') {
        transcriptOrigin = 'nonvoice';
        matchedNonVoice.add(transcript.id);
      }
      if (
        message.role === 'assistant'
        && !explicitNonVoice
        && conversationOrigin !== 'nonvoice'
      ) {
        const progress = takeVoiceMatch(progressMatches, text, matchedWorkEntries);
        if (progress) {
          matchedWorkEntries.add(progress);
          const matchedOrder = workOrders.get(progress);
          if (matchedOrder !== undefined) matchedOrders.push(matchedOrder);
          voice = true;
        }
      }
    }
    if (message.role === 'user') {
      // An optimistic typed row is inserted out of band and can temporarily
      // sit between an earlier voice user row and that voice turn's delayed
      // provider result. Exclude the row itself without stealing the following
      // assistant provenance; its later canonical replacement consumes the
      // nonvoice marker and becomes the real boundary. Steering is different:
      // it intentionally changes the active assistant turn's origin.
      if (message.voice !== false || message.steering === true) {
        conversationOrigin = transcriptOrigin
          || (voice ? 'voice' : 'nonvoice');
      }
    }
    const allowVoiceWork = !explicitNonVoice && conversationOrigin !== 'nonvoice';
    const thinking = normalizedVoiceText(message.thinking || '');
    if (thinking && allowVoiceWork) {
      const progress = takeVoiceMatch(progressMatches, thinking, matchedWorkEntries);
      if (progress) {
        matchedWorkEntries.add(progress);
        const matchedOrder = workOrders.get(progress);
        if (matchedOrder !== undefined) matchedOrders.push(matchedOrder);
        voice = true;
      }
    }
    if (allowVoiceWork) {
      for (const tool of message.toolUses || []) {
        const workEntry = takeVoiceMatch(toolMatches, voiceToolSemanticKey(tool), matchedWorkEntries);
        if (!workEntry) continue;
        matchedWorkEntries.add(workEntry);
        const matchedOrder = workOrders.get(workEntry);
        if (matchedOrder !== undefined) matchedOrders.push(matchedOrder);
        voice = true;
      }
    }
    const voiceOrder = matchedOrders.length ? Math.min(...matchedOrders) : message.voiceOrder;
    if (!voice || explicitNonVoice) return message;
    if (message.voice === true && message.voiceOrder === voiceOrder) return message;
    changed = true;
    return { ...message, voice: true, ...(voiceOrder === undefined ? {} : { voiceOrder }) };
  });

  return {
    messages: changed ? merged : messages,
    remainingTurns: turns.filter((turn) => !matchedTurns.has(`${turn.callId}:${turn.role}:${turn.seq}`)),
    remainingWorkGroups: workGroups
      .flatMap((group) => {
        const matched = group.entries.some((entry) => (
          matchedWorkEntries.has(`${group.callId}:${group.id}:${entry.key}`)
        ));
        // A final provider turn lands atomically after executor_completed. Any
        // exact member match proves the canonical turn arrived, so discard its
        // whole ephemeral chip instead of leaving unmatched narration crumbs.
        if (group.status === 'final' && matched) return [];
        const entries = group.entries.filter((entry) => (
          !matchedWorkEntries.has(`${group.callId}:${group.id}:${entry.key}`)
        ));
        return [{
          ...group,
          firstOrder: entries[0]?.order ?? group.firstOrder,
          entries,
        }];
      })
      .filter((group) => group.entries.length > 0),
  };
}
