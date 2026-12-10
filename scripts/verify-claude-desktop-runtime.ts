import assert from 'node:assert/strict';
import { createClaudeDesktopRuntime } from '../lib/external-session/claude-desktop-runtime';
import { createDesktopPermissionRegistry } from '../lib/external-session/desktop-permission-registry';
import type { DesktopNativeSnapshot } from '../lib/external-session/types';
import { scrubLocalConciergeProviderEnvironment } from '../lib/local-concierge/mcp';

const desktopId = 'local_de9d10cb-8a9d-4b99-a5ab-fef24d5a2f3e';
let generation = 'frame-a'; let now = 1000; let actions = 0;
const snapshot: DesktopNativeSnapshot = { status: 'available', sessionId: desktopId, appVersion: '2.26454.0', ownerKey: 'owner',
  signature: 'a'.repeat(64), phase: 'waiting_approval', canStop: true,
  capabilities: { canStop: true },
  permission: { title: 'Permission request: act on', body: 'Allow Claude to act on https://example.org?', complete: true } };
let native = structuredClone(snapshot);
const registry = createDesktopPermissionRegistry(() => now);
const manager = createClaudeDesktopRuntime({ now: () => now, registry,
  resolve: (slug, id) => slug === 'fixture' && id === 'cli-id' ? { cliSessionId: id, desktopSessionId: desktopId, generation } : null,
  call: async (id, action, signature) => {
    assert.equal(id, desktopId);
    if (action) {
      assert.equal(action, 'stop', 'the native host only ever receives Stop');
      assert.equal(signature, native.signature); actions++;
      native = { ...native, signature: 'b'.repeat(64), phase: 'idle', canStop: false, permission: null, capabilities: { canStop: false } };
      return { status: 'action_requested' };
    }
    return structuredClone(native);
  },
});
assert.deepEqual(await manager.read('fixture', 'cli-id'), { available: true, runtime: null });
assert.equal(await manager.isActive('fixture', 'cli-id'), true, 'native activity blocks sends even before transcript flush/connection');
assert.equal(await manager.isActive('wrong-slug', 'cli-id'), false);
let view = await manager.connect('fixture', 'cli-id');
assert(view.runtime?.canStop);
assert(view.runtime.permission && view.runtime.permission.decisions.length === 0 && view.runtime.permission.source === 'native',
  "Desktop's own website dialog is read-only");
assert.equal((await manager.read('fixture', 'cli-id')).runtime?.revision, view.runtime.revision, 'unchanged polling preserves the receipt and ETag');
await assert.rejects(manager.act('fixture', 'different-id', 'stop', view.runtime.controlId!), /desktop_session_unavailable/);
await assert.rejects(manager.act('fixture', 'cli-id', 'stop', 'forged'), /stale_request/);
generation = 'frame-b';
await assert.rejects(manager.act('fixture', 'cli-id', 'stop', view.runtime.controlId!), /stale_request/);
view = await manager.read('fixture', 'cli-id');
const receipt = view.runtime!.controlId!;
const resolved = await manager.act('fixture', 'cli-id', 'stop', receipt);
assert.equal(resolved.confirmed, true); assert.equal(resolved.runtime!.permission, null); assert.equal(actions, 1);
assert.equal(await manager.isActive('fixture', 'cli-id'), false);
await assert.rejects(manager.act('fixture', 'cli-id', 'stop', receipt), /stale_request/);
native = { ...snapshot, signature: 'c'.repeat(64) };
view = await manager.read('fixture', 'cli-id'); now += 16000;
await assert.rejects(manager.act('fixture', 'cli-id', 'stop', view.runtime!.controlId!), /stale_request/);
assert.equal(actions, 1);
manager.disconnect('fixture', 'cli-id');
await assert.rejects(manager.act('fixture', 'cli-id', 'stop', 'old-receipt'), /stale_request/);

// Hook permissions: answerable, independent of the native read, decided exactly once.
const rule = { type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'npm test' }], behavior: 'allow', destination: 'localSettings' };
const register = (command = 'npm test') => registry.register({ sessionId: 'cli-id', toolName: 'Bash',
  toolInput: { command, description: 'Run tests' }, cwd: '/p', suggestions: [rule, { type: 'addDirectories', directories: ['/p'], destination: 'session' }] })!;
native = { status: 'unavailable' } as DesktopNativeSnapshot;
const first = register();
let hookView = await manager.read('fixture', 'cli-id');
assert.equal(hookView.available, true); assert.equal(hookView.runtime?.phase, 'waiting_approval');
assert.deepEqual(hookView.runtime?.permission?.decisions, ['allow', 'allow_always', 'deny']);
assert.equal(hookView.runtime?.permission?.command, 'npm test'); assert.equal(hookView.runtime?.permission?.requestId, first.id);
assert.equal((await manager.read('unknown-slug', 'cli-id')).runtime?.permission?.requestId, first.id, 'a hook request needs no Desktop metadata');
assert.equal(await manager.isActive('unknown-slug', 'cli-id'), true,
  'a pending Desktop hook blocks competing Cortex sends even without native identity/visibility');
await assert.rejects(manager.act('fixture', 'other-id', 'allow', first.id), /stale_request/, 'request ids are bound to their session');
await assert.rejects(manager.act('fixture', 'cli-id', 'allow', 'forged'), /stale_request/);
const answered = await manager.act('fixture', 'cli-id', 'allow_always', first.id);
assert.equal(answered.confirmed, true);
const delivered = await first.wait;
assert.deepEqual(delivered.kind === 'decision' && delivered.body, { hookSpecificOutput: { hookEventName: 'PermissionRequest',
  decision: { behavior: 'allow', updatedPermissions: [rule] } } }, 'only the CLI-suggested addRules is saved');
await assert.rejects(manager.act('fixture', 'cli-id', 'deny', first.id), /stale_request/, 'a decision is single-use');
assert.equal((await manager.read('fixture', 'cli-id')).runtime, null);

// Desktop answered first: native idle reads (debounced) or PostToolUse hand the decision back.
native = { ...snapshot, signature: 'd'.repeat(64), phase: 'running', permission: null, canStop: true };
const second = register('ls');
await manager.connect('fixture', 'cli-id');
await manager.read('fixture', 'cli-id');
assert.equal(registry.pendingFor('cli-id')?.id, second.id, 'a card that may not have rendered yet is not treated as answered');
now += 3000;
await manager.read('fixture', 'cli-id'); assert.equal(registry.pendingFor('cli-id')?.id, second.id, 'one idle read is not enough');
await manager.read('fixture', 'cli-id');
assert.equal(registry.pendingFor('cli-id'), null); assert.deepEqual(await second.wait, { kind: 'none' });
native = { ...snapshot, signature: 'e'.repeat(64) };
const third = register('rm -rf x');
now += 3000;
await manager.read('fixture', 'cli-id'); await manager.read('fixture', 'cli-id');
assert.equal(registry.pendingFor('cli-id')?.id, third.id, 'a visible Desktop card keeps the request pending');
assert.equal(registry.resolveFromDesktop('cli-id', 'Bash', { command: 'rm -rf x', description: 'Run tests' }), 1);
assert.deepEqual(await third.wait, { kind: 'none' });
const env = scrubLocalConciergeProviderEnvironment({ ELECTRON_CLAUDE_DESKTOP_HOST_TOKEN: 'private', ELECTRON_CLAUDE_DESKTOP_HOST_URL: 'private',
  ELECTRON_CLAUDE_DESKTOP_HOOK_TOKEN: 'private', PATH: 'keep' });
assert.deepEqual(env, { PATH: 'keep' });
console.log('Desktop runtime: Stop receipts, read-only native dialogs, hook permission decisions, Desktop-answered resolution and secret isolation passed.');
