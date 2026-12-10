/**
 * The agent-facing storage tools: strict argument validation, no paths in or
 * out, the preview -> token -> run gate, and the model in-use refusal.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-storage-tools-'));
const hub = path.join(root, 'hub');
process.env.HF_HUB_CACHE = hub;
process.env.CORTEX_MODELS_LEDGER = path.join(root, 'ledger.json');
process.env.CORTEX_APPS_ROOT = path.join(root, 'apps');

function repo(dirName: string, bytes: number) {
  const dir = path.join(hub, dirName);
  fs.mkdirSync(path.join(dir, 'blobs'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'snapshots', 'r'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'blobs', 'b'), Buffer.alloc(bytes, 1));
  fs.symlinkSync('../../blobs/b', path.join(dir, 'snapshots', 'r', 'f.bin'));
}

async function main() {
  const { validateCortexTool, CortexToolError } = await import('../lib/cortex-tools/contract');
  const { controlStorage } = await import('../lib/cortex-tools/storage');
  const { SUBAGENT_CORTEX_TOOLS } = await import('../lib/session-delegation/children');
  const { CORE_TOOLS } = await import('../scripts/cortex-mcp/core-tools.mjs');

  const ok = (tool: string, args: Record<string, unknown>) => validateCortexTool({ tool, arguments: args });
  const bad = (tool: string, args: Record<string, unknown>) => assert.throws(() => ok(tool, args), CortexToolError, `${tool} ${JSON.stringify(args)}`);

  ok('storage_usage', {}); ok('storage_usage', { refresh: true }); ok('storage_models_list', {});
  ok('storage_session_cleanup_preview', { provider: 'codex', olderThanDays: 60 });
  ok('storage_session_cleanup_run', { provider: 'claude', token: 'abcdEFGH12345678' });
  ok('storage_model_delete', { key: 'hf:org/name', force: true });
  ok('storage_model_delete', { key: 'ollama:qwen2.5:7b' });
  bad('storage_usage', { path: '/etc' });
  bad('storage_models_list', { key: 'x' });
  bad('storage_session_cleanup_preview', { provider: 'claude' });
  for (const provider of ['meta', 'local', 'grok', 'kimi']) ok('storage_session_cleanup_preview', { provider, olderThanDays: 30 });
  bad('storage_session_cleanup_preview', { provider: 'antigravity', olderThanDays: 30 });
  bad('storage_session_cleanup_preview', { provider: 'gemini', olderThanDays: 30 });
  bad('storage_session_cleanup_preview', { provider: 'claude', olderThanDays: 7 });
  bad('storage_session_cleanup_run', { provider: 'claude', token: '../../x' });
  bad('storage_session_cleanup_run', { provider: 'claude' });
  bad('storage_model_delete', { key: '/Users/me/.cache/x' });
  bad('storage_model_delete', { key: 'hf:../../etc' });
  bad('storage_model_delete', { key: 'hf:org/name', force: 'yes' });
  bad('storage_does_not_exist', {});

  const names = CORE_TOOLS.map((t: { name: string }) => t.name).filter((n: string) => n.startsWith('storage_')).sort();
  assert.deepEqual(names, ['storage_model_delete', 'storage_models_list', 'storage_session_cleanup_preview', 'storage_session_cleanup_run', 'storage_usage']);
  for (const name of names) assert.ok(!SUBAGENT_CORTEX_TOOLS.has(name), `${name} must not be available to a delegated subagent`);
  const flags = Object.fromEntries(CORE_TOOLS.filter((t: { name: string }) => t.name.startsWith('storage_')).map((t: any) => [t.name, t.annotations]));
  assert.equal(flags.storage_usage.readOnlyHint, true);
  assert.equal(flags.storage_session_cleanup_run.destructiveHint, true);
  assert.equal(flags.storage_model_delete.destructiveHint, true);
  assert.equal(flags.storage_session_cleanup_preview.readOnlyHint, true);

  const active = () => true;
  repo('models--org--used', 1000);
  repo('models--org--free', 700);
  fs.writeFileSync(process.env.CORTEX_MODELS_LEDGER!, JSON.stringify({ version: 1, models: { 'hf:org/used': [{ kind: 'app', id: 'demo-app', since: 1 }] } }));

  const list = await controlStorage('storage_models_list', {}, active) as any;
  assert.deepEqual(list.models.map((m: any) => m.key).sort(), ['hf:org/free', 'hf:org/used']);
  assert.ok(!JSON.stringify(list).includes(root), 'no filesystem path leaves the tool');
  assert.equal(list.models.find((m: any) => m.key === 'hf:org/used').claim, 'claimed');

  await assert.rejects(() => controlStorage('storage_model_delete', { key: 'hf:org/used' }, active), (e: any) => e instanceof CortexToolError && e.code === 'model_in_use' && /demo-app/.test(e.message));
  assert.ok(fs.existsSync(path.join(hub, 'models--org--used')), 'a refused delete leaves the model');
  const freed = await controlStorage('storage_model_delete', { key: 'hf:org/free' }, active) as any;
  assert.equal(freed.deleted.freedBytes, 700);
  assert.ok(!JSON.stringify(freed).includes(root));
  await assert.rejects(() => controlStorage('storage_model_delete', { key: 'hf:org/free' }, active), (e: any) => e.code === 'model_not_found' && e.status === 404);
  const forced = await controlStorage('storage_model_delete', { key: 'hf:org/used', force: true }, active) as any;
  assert.equal(forced.deleted.freedBytes, 1000);

  await assert.rejects(() => controlStorage('storage_session_cleanup_run', { provider: 'claude', token: 'neverIssued12345' }, active), (e: any) => e.code === 'preview_expired');
  await assert.rejects(() => controlStorage('storage_model_delete', { key: 'hf:org/x' }, () => false), (e: any) => e.code === 'turn_ended');

  // Through the real route: only an authorized active turn reaches the handler.
  const { POST } = await import('../app/api/cortex-tools/route');
  const { registerApprovalTurn } = await import('../lib/approval-registry');
  const { registerActiveTurn, unregisterActiveTurn } = await import('../lib/turn-control-registry');
  const { mintInternalBrowserCapability } = await import('../lib/internal-browser-capability');
  const origin = 'http://127.0.0.1:3999';
  registerApprovalTurn({ turnId: 'st-turn', sessionId: 'st-session', handoffWindow: true, send: () => {} });
  registerActiveTurn({ turnId: 'st-turn', provider: 'codex', slug: 'project', sessionId: 'st-session' });
  const call = (tool: string, args: Record<string, unknown>, cap: string) => POST(new Request(`${origin}/api/cortex-tools`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Cortex-Capability': cap, 'X-Cortex-Turn-Id': 'st-turn' },
    body: JSON.stringify({ tool, arguments: args }),
  }));
  assert.equal((await call('storage_models_list', {}, mintInternalBrowserCapability('other-session', origin))).status, 403, 'a capability for another session is refused');
  const viaRoute = await call('storage_models_list', {}, mintInternalBrowserCapability('st-session', origin));
  assert.equal(viaRoute.status, 200);
  assert.equal(((await viaRoute.json()) as any).ok, true);
  assert.equal((await call('storage_model_delete', { key: 'hf:nope/none' }, mintInternalBrowserCapability('st-session', origin))).status, 404);
  assert.equal((await call('storage_model_delete', { key: '/etc/passwd' }, mintInternalBrowserCapability('st-session', origin))).status, 400);
  unregisterActiveTurn('st-turn');

  fs.rmSync(root, { recursive: true, force: true });
  console.log('verify-storage-tools: all checks passed');
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
