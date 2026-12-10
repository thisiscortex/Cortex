import assert from 'node:assert/strict';
import { ENGINE_KINDS } from '@/lib/engines/types';
import type { Engine } from '@/lib/engines/types';
import { canRenameProjectSession } from '@/components/session-workspace/ProjectGroup';
import { ENGINE_DISPLAY_NAMES } from '@/lib/engine-display-names';
import { PERSISTED_ACTIVE_TURN_PROVIDERS } from '@/lib/session-activity-policy';
import { SESSION_RENAME_CAN_RESET } from '@/lib/session-rename-capabilities';
import { assertSessionCanRename, sessionRenameResetError } from '@/lib/session-rename-guard';
import { isSessionRenameAppliedEvent, isSessionRenameFailedEvent, isSessionRenameRequestEvent } from '@/components/session-workspace/sessionRename';
import fs from 'node:fs';
import path from 'node:path';

const session = { sessionId: 'session', title: 'Session', mtime: 0 };
assert.equal(isSessionRenameRequestEvent({ type: 'session_rename_request', id: 'turn', name: 'New name' }), true);
assert.equal(isSessionRenameRequestEvent({ type: 'session_rename_request', id: 'turn', name: 'bad\nname' }), false);
assert.equal(isSessionRenameAppliedEvent({ type: 'session_rename_applied', provider: 'codex', slug: 's', sessionId: 'id', name: 'N', title: 'N', derivedTitle: null, refreshed: true }), true);
assert.equal(isSessionRenameAppliedEvent({ type: 'session_rename_applied', provider: 'codex', name: 'N' }), false);
assert.equal(isSessionRenameFailedEvent({ type: 'session_rename_failed', name: 'N', error: 'busy' }), true);
for (const provider of ENGINE_KINDS) {
  assert.equal(canRenameProjectSession(session, false, true), true, `${provider} writable session should allow rename`);
  assert.equal(canRenameProjectSession(session, true, true), false, `${provider} read-only session must refuse rename`);
  assert.equal(canRenameProjectSession(session, false, false), false, `${provider} without a handler must refuse rename`);
}
assert.equal(canRenameProjectSession(session, (candidate) => candidate.sessionId === 'session', true), false);
assert.equal(canRenameProjectSession(session, () => false, true), true);

for (const record of [ENGINE_DISPLAY_NAMES, PERSISTED_ACTIVE_TURN_PROVIDERS, SESSION_RENAME_CAN_RESET]) {
  assert.deepEqual(Object.keys(record).sort(), [...ENGINE_KINDS].sort());
}
for (const provider of ENGINE_KINDS.filter((kind) => !SESSION_RENAME_CAN_RESET[kind])) {
  const error = sessionRenameResetError(provider);
  assert.equal(error.status, 400);
  assert(error.message.includes(ENGINE_DISPLAY_NAMES[provider]));
}

let fullReads = 0;
const engine = {
  kind: 'codex',
  listProjects: () => [],
  readSession: () => { fullReads += 1; return { title: null, messages: [] }; },
  runTurn: async () => ({ slug: '', sessionId: '', reply: '' }),
} as Engine;
assert.throws(() => assertSessionCanRename({
  provider: 'codex', slug: 'project', sessionId: 'active', engine,
  resolveSummary: () => ({ supported: true, summary: { title: null, cwd: '/tmp', messageCount: 1, activeTurn: true, revision: 'r' } }),
  hasActive: () => false,
}), (error: unknown) => (error as { status?: number }).status === 409);
assert.equal(fullReads, 0, 'cached Codex activity must not full-parse the transcript');
// A cache miss is not proof of absence: an existing session that was never
// parsed in this process must fall back to the full read and be renamable.
assert.doesNotThrow(() => assertSessionCanRename({
  provider: 'codex', slug: 'project', sessionId: 'cold', engine,
  resolveSummary: () => ({ supported: true, summary: null }),
  hasActive: () => false,
}));
assert.equal(fullReads, 1, 'an uncached Codex session must fall back to the full read');
const activeEngine = { ...engine, readSession: () => ({ title: null, messages: [], activeTurn: true }) } as Engine;
assert.throws(() => assertSessionCanRename({
  provider: 'codex', slug: 'project', sessionId: 'cold-active', engine: activeEngine,
  resolveSummary: () => ({ supported: true, summary: null }),
  hasActive: () => false,
}), (error: unknown) => (error as { status?: number }).status === 409);
const missingEngine = { ...engine, readSession: () => { throw new Error('Session not found.'); } } as Engine;
assert.throws(() => assertSessionCanRename({
  provider: 'codex', slug: 'project', sessionId: 'missing', engine: missingEngine,
  resolveSummary: () => ({ supported: true, summary: null }),
  hasActive: () => false,
}), (error: unknown) => (error as { status?: number }).status === 404);

for (const file of [
  'app/api/session/[slug]/[sessionId]/name/route.ts',
  'app/api/projects/[slug]/route.ts',
]) {
  const source = fs.readFileSync(path.resolve(file), 'utf8');
  assert(!source.includes("provider === '"), `${file} must use total provider records`);
}
console.log('sidebar rename policy: ok');
