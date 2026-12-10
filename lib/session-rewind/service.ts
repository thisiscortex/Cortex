import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getEngine } from '@/lib/engines';
import { revertCodexThread } from '@/lib/engines/codex';
import type { AppServerThreadTurn } from '@/lib/engines/codex-app-server';
import { revertMetaThread } from '@/lib/engines/meta';
import type { Engine, EngineKind } from '@/lib/engines/types';
import { CORTEX_DATA_DIR } from '@/lib/paths';
import { isSessionTurnQuarantined, tryAcquireSessionTurn } from '@/lib/session-turn-gate';
import { isSessionForkMessageCutoff, sessionForkMessageIdentity, type SessionForkMessageCutoff } from '@/lib/session-fork/message-cutoff';
import type { ChatMessage } from '@/lib/types';
import { SESSION_REWIND_IN_PLACE } from './capabilities';
import { cutClaudeTranscriptBeforeUser } from './claude-transcript';
import { selectCodexRewindTurn } from './codex-turns';
import { releaseHeldClaudeSession } from '@/lib/engines/claude-held-sessions';

export type SessionRewindErrorCode = 'unsupported' | 'invalid' | 'busy' | 'not_found' | 'conflict' | 'first_message';

const STATUS: Record<SessionRewindErrorCode, number> = {
  unsupported: 400, invalid: 400, busy: 409, not_found: 404, conflict: 409, first_message: 400,
};

export class SessionRewindError extends Error {
  readonly status: number;
  constructor(readonly code: SessionRewindErrorCode, message: string) {
    super(message);
    this.status = STATUS[code];
  }
}

export interface SessionRewindInput {
  readonly provider: EngineKind;
  readonly slug: string;
  readonly sessionId: string;
  readonly selection: unknown;
  readonly engine?: Engine;
  /** Where removed records are kept for manual recovery; tests override it. */
  readonly backupDir?: string;
  /** Codex-harness thread revert; tests override it. */
  readonly revertThread?: CodexThreadRevert;
}

export type CodexThreadRevert = (
  sessionId: string,
  selectTurn: (turns: readonly AppServerThreadTurn[]) => string,
) => Promise<void>;

/**
 * `rewound`: later turns were removed in place. `restart`: the selected
 * message is the session's only user message; nothing was changed, and the
 * caller starts over in a fresh draft (deleting this session only once that
 * draft's first turn is persisted, so cancelling keeps it).
 */
export type SessionRewindResult =
  | { readonly mode: 'rewound'; readonly removedMessageCount: number }
  | { readonly mode: 'restart' };

type RewindApplier = (input: {
  provider: EngineKind;
  filePath: string;
  messages: readonly ChatMessage[];
  index: number;
  backupDir: string;
  sessionId: string;
  assertIdle: () => void;
  revertThread?: CodexThreadRevert;
}) => void | Promise<void>;

const REWIND_APPLIERS: Record<EngineKind, RewindApplier | null> = {
  claude: rewindClaudeTranscript,
  codex: rewindCodexHarnessThread,
  meta: rewindCodexHarnessThread,
  local: null,
  antigravity: null,
  grok: null,
  kimi: null,
};

export async function rewindSession(input: SessionRewindInput): Promise<SessionRewindResult> {
  const applier = REWIND_APPLIERS[input.provider];
  if (!SESSION_REWIND_IN_PLACE[input.provider] || !applier) {
    throw new SessionRewindError('unsupported', 'This provider cannot rewind a conversation in place.');
  }
  if (!isSessionForkMessageCutoff(input.selection)) {
    throw new SessionRewindError('invalid', 'A valid message selection is required.');
  }
  // Holding the turn lease keeps a Cortex turn from starting mid-rewind.
  const lease = tryAcquireSessionTurn(input.provider, input.sessionId, `rewind:${randomUUID()}`);
  if (!lease) throw new SessionRewindError('busy', 'Wait for the current turn to finish before rewinding.');
  try {
    return await rewindLeasedSession(input, input.selection, applier);
  } finally {
    lease.release();
  }
}

async function rewindLeasedSession(
  input: SessionRewindInput,
  selection: SessionForkMessageCutoff,
  applier: RewindApplier,
): Promise<SessionRewindResult> {
  const assertIdle = () => {
    if (isSessionTurnQuarantined(input.provider, input.sessionId)) {
      throw new SessionRewindError('busy', 'Wait for the current turn to finish before rewinding.');
    }
  };
  assertIdle();
  // Its in-memory history would come back on the next turn, and closing it writes the transcript.
  if (input.provider === 'claude') await releaseHeldClaudeSession(input.sessionId, 'rewind');
  const engine = input.engine || getEngine(input.provider);
  const filePath = engine.getSessionFilePath?.(input.slug, input.sessionId);
  if (!filePath || !isRegularFile(filePath)) throw new SessionRewindError('not_found', 'The session transcript was not found.');
  const conversation = engine.readSession(input.slug, input.sessionId, { full: true });
  if (conversation.activeTurn) throw new SessionRewindError('busy', 'Wait for the current turn to finish before rewinding.');
  const index = resolveSelectedUserMessage(conversation.messages, selection);
  if (index === null) {
    throw new SessionRewindError('conflict', 'The selected message is missing, changed or ambiguous. Reopen the conversation and try again.');
  }
  if (!conversation.messages.slice(0, index).some((message) => message.role === 'assistant')) {
    // A provider cannot resume an empty session, so a session's only message
    // restarts as a new draft; the first message of a longer session is refused.
    const onlyUserMessage = !conversation.messages.some((message, position) => position !== index && message.role === 'user');
    if (!onlyUserMessage) {
      throw new SessionRewindError('first_message', 'The first message cannot be rewound in place. Start a new session instead.');
    }
    return { mode: 'restart' };
  }
  await applier({
    provider: input.provider,
    filePath,
    messages: conversation.messages,
    index,
    backupDir: input.backupDir || path.join(CORTEX_DATA_DIR, 'session-rewinds'),
    sessionId: input.sessionId,
    assertIdle,
    revertThread: input.revertThread,
  });
  return { mode: 'rewound', removedMessageCount: conversation.messages.length - index };
}

function resolveSelectedUserMessage(messages: readonly ChatMessage[], selection: SessionForkMessageCutoff): number | null {
  const matches: number[] = [];
  messages.forEach((message, index) => {
    if (message.role !== 'user') return;
    const digest = createHash('sha256').update(sessionForkMessageIdentity(message), 'utf8').digest('hex');
    if (digest === selection.messageDigest) matches.push(index);
  });
  return matches.length === 1 ? matches[0] : null;
}

function isRegularFile(filePath: string): boolean {
  try {
    const leaf = fs.lstatSync(filePath);
    return leaf.isFile() && !leaf.isSymbolicLink();
  } catch {
    return false;
  }
}

function revision(stat: fs.Stats): string {
  return [stat.dev, stat.ino, stat.size, stat.mtimeMs].join(':');
}

function rewindClaudeTranscript({ filePath, messages, index, backupDir, sessionId, assertIdle }: Parameters<RewindApplier>[0]): void {
  const target = messages[index];
  const uuid = /^claude-(.+)-user$/.exec(target.transcriptItemId || '')?.[1];
  if (!uuid) throw new SessionRewindError('conflict', 'The selected message has no transcript record.');
  const before = fs.statSync(filePath);
  const text = fs.readFileSync(filePath, 'utf8');
  const lines = text.split('\n').filter((line) => line.trim());
  const cut = cutClaudeTranscriptBeforeUser(lines, uuid);
  if (!cut.ok) {
    throw cut.reason === 'first_message'
      ? new SessionRewindError('first_message', 'The first message cannot be rewound in place. Start a new session instead.')
      : new SessionRewindError('conflict', 'The selected message is missing or ambiguous in the transcript.');
  }

  fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
  const backupPath = path.join(backupDir, `claude-${path.basename(sessionId)}-${Date.now()}.jsonl`);
  fs.writeFileSync(backupPath, `${cut.removed.join('\n')}\n`, { mode: 0o600, flag: 'wx' });

  const tmpPath = `${filePath}.rewind-${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(tmpPath, `${cut.kept.join('\n')}\n`, { mode: before.mode & 0o777, flag: 'wx' });
    // A turn started, or the CLI appended, while we were cutting: keep the
    // newer file rather than silently dropping those records.
    assertIdle();
    if (revision(fs.statSync(filePath)) !== revision(before)) {
      throw new SessionRewindError('conflict', 'The conversation changed while rewinding. Try again.');
    }
    fs.renameSync(tmpPath, filePath);
  } finally {
    fs.rmSync(tmpPath, { force: true });
  }
}

const CODEX_REVERTS: Partial<Record<EngineKind, CodexThreadRevert>> = { codex: revertCodexThread, meta: revertMetaThread };

/**
 * Codex and Meta rewind through the provider's own `thread/revert`, which
 * keeps the model's memory and every Codex client in step. The provider
 * history is not edited; Codex writes a new segment the reader resolves.
 */
async function rewindCodexHarnessThread({ provider, messages, index, sessionId, assertIdle, revertThread }: Parameters<RewindApplier>[0]): Promise<void> {
  const revert = revertThread || CODEX_REVERTS[provider];
  if (!revert) throw new SessionRewindError('unsupported', 'This provider cannot rewind a conversation in place.');
  await revert(sessionId, (turns) => {
    assertIdle();
    const selected = selectCodexRewindTurn(messages, index, turns);
    if (selected.ok) return selected.turnId;
    throw selected.reason === 'first_message'
      ? new SessionRewindError('first_message', 'The first message cannot be rewound in place. Start a new session instead.')
      : new SessionRewindError('conflict', 'The selected message could not be matched to exactly one provider turn. Reopen the conversation and try again.');
  });
}
