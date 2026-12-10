import assert from 'node:assert/strict';
import { codexProtocolError } from '../lib/engines/codex-app-server';
import { claudeTurnError } from '../lib/engines/claude';
import {
  CONTEXT_WINDOW_EXCEEDED_CODE as CONTEXT,
  MODEL_OVERLOADED_CODE as BUSY,
  isTurnLimitCode,
  turnLimitCodeFromMessage,
} from '../lib/turn-limit/turn-limit';

type Failure = Error & { status?: number; code?: string };

// Sentences seen in local Codex rollouts and in the Claude Code 2.1.335 binary.
const CODEX_FULL = "Codex ran out of room in the model's context window. Start a new thread or clear earlier history before retrying.";
const CODEX_BUSY = 'Selected model is at capacity. Please try a different model.';

for (const message of [
  CODEX_FULL,
  'Prompt is too long',
  'Prompt is too long · automatic compaction failed: API Error: 500',
  'Conversation too long. Press esc twice to go up a few messages and try again.',
  'Autocompact is thrashing: the context refilled to the limit within 3 turns of the previous compact, 3 times in a row.',
  '{"error":{"code":"context_length_exceeded"}}',
]) assert.equal(turnLimitCodeFromMessage(message), CONTEXT, message);

for (const message of [
  CODEX_BUSY,
  'API Error: 529 Overloaded. This is a server-side issue, usually temporary — try again in a moment.',
  'API Error: Repeated 529 Overloaded errors',
  'Opus is experiencing high load, please use /model to switch to Sonnet',
  'API Error: Server is temporarily limiting requests (not your usage limit)',
]) assert.equal(turnLimitCodeFromMessage(message), BUSY, message);

// Other failures keep the existing error handling.
for (const message of [
  'Not logged in · Please run /login',
  "You've hit your usage limit.",
  'API Error: Unable to connect to API: SSL certificate verification failed',
  'Claude exited with code 1',
  undefined,
]) assert.equal(turnLimitCodeFromMessage(message), undefined, String(message));

// Codex: the structured field decides, in both shapes the app-server sends.
const completed = codexProtocolError({ message: 'x', codexErrorInfo: 'contextWindowExceeded' }, 'turn failed') as Failure;
assert.equal(completed.code, CONTEXT);
const notified = codexProtocolError({ error: { message: 'x', codexErrorInfo: 'serverOverloaded' }, willRetry: false }, 'turn failed') as Failure;
assert.equal(notified.code, BUSY);
assert.equal(notified.message, 'x');
assert.equal((codexProtocolError({ message: CODEX_BUSY }, 'turn failed') as Failure).code, BUSY);
assert.equal((codexProtocolError({ message: 'bad', codexErrorInfo: 'badRequest' }, 'turn failed') as Failure).code, undefined);

// Claude: the CLI's sentence wins over unrelated stderr noise.
const full = claudeTurnError('Prompt is too long', 'warning: hook output', 'exit 1') as Failure;
assert.equal(full.code, CONTEXT);
assert.equal(full.message, 'Prompt is too long');
const busy = claudeTurnError('server_error', 'API Error: 529 Overloaded', 'exit 1') as Failure;
assert.equal(busy.code, BUSY);
assert.equal(busy.message, 'API Error: 529 Overloaded');
const plain = claudeTurnError(undefined, '', 'Claude exited with code 1') as Failure;
assert.equal(plain.code, undefined);
assert.equal(plain.message, 'Claude exited with code 1');

assert.equal(isTurnLimitCode(CONTEXT), true);
assert.equal(isTurnLimitCode('network_unavailable'), false);

console.log('verify-turn-limit: ok');
