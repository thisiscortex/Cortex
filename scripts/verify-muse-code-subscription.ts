import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const stateRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-muse-subscription-'));
process.env.CORTEX_PROJECT_DIR = stateRoot;
process.env.CORTEX_META_MODEL_API = '1';
process.env.MUSE_BIN = path.join(stateRoot, 'missing-muse');
delete process.env.CORTEX_META_MODEL_API_KEY;
delete process.env.MODEL_API_KEY;
delete process.env.META_API_KEY;

try {
  // The toggle exercises Muse host retirement. Never install a native driver
  // or wait for an unrelated installation on the developer's machine.
  // @ts-expect-error Bun provides this test-only module at runtime.
  const { mock } = await import('bun:test');
  const provisioning = await import('../lib/cua-driver/provision');
  let provisionCalls = 0;
  mock.module('../lib/cua-driver/provision', () => ({
    ...provisioning,
    ensureSharedCuaDriverProvisioned: async ({ trigger }: { trigger: string }) => {
      assert.equal(trigger, 'session-opt-in');
      provisionCalls++;
      return { status: 'ready', operationId: null };
    },
  }));
  const { metaAccessMode, saveMetaAccessMode } = await import('../lib/meta-model-api/access-mode');
  const { saveMetaApiKey, readMetaApiCredential } = await import('../lib/meta-model-api/config');
  const { museCodeStatus, closeMuseCodeHosts } = await import('../lib/meta-model-api/muse-code-host');
  const { probeMetaModelApi } = await import('../lib/meta-model-api/client');
  const { createMuseCodeProjection, appendMuseCodeProjection, isMuseCodeProjection } = await import('../lib/meta-model-api/muse-code-projection');
  const { metaEngine } = await import('../lib/engines/meta');
  const { cwdToSlug } = await import('../lib/sessions');
  const { withRuntimeMemory } = await import('../lib/browser-memory');
  const { readProviderCatalogProjects } = await import('../lib/session-catalog/adapters');
  const { readSessionTranscriptPage } = await import('../lib/session-transcripts/page-service');
  const { GET: readContextRoute } = await import('../app/api/session/[slug]/[sessionId]/context/route');
  const { PATCH: patchSessionRoute } = await import('../app/api/session/[slug]/[sessionId]/route');
  const sessionsAppSource = fs.readFileSync(path.join(process.cwd(), 'components', 'SessionsApp.tsx'), 'utf8');
  assert.doesNotMatch(sessionsAppSource, /!museSubscriptionControls\s*&&\s*<ComputerControlToggle/,
    'Muse subscription must expose the same explicit Computer toggle as other local sessions');

  assert.equal(metaAccessMode(), 'api_key', 'existing installs retain API-key mode');
  const { metaModelApiFeatureEnabled } = await import('../lib/meta-model-api/config');
  delete process.env.CORTEX_META_MODEL_API;
  assert.equal(metaModelApiFeatureEnabled(), false, 'Meta stays off without an opt-in');
  saveMetaAccessMode('subscription');
  assert.equal(metaModelApiFeatureEnabled(), true, 'a saved subscription choice keeps Meta on without the launch variable');
  saveMetaAccessMode('api_key');
  process.env.CORTEX_META_MODEL_API = '1';
  saveMetaApiKey('fixture-api-key');
  assert.equal(readMetaApiCredential()?.apiKey, 'fixture-api-key');
  assert.equal(saveMetaAccessMode('subscription'), 'subscription');
  assert.equal(readMetaApiCredential()?.apiKey, 'fixture-api-key', 'switching modes must preserve the key');
  assert.equal((await museCodeStatus()).reason, 'muse_not_installed');
  assert.equal(saveMetaAccessMode('api_key'), 'api_key');
  assert.equal(readMetaApiCredential()?.apiKey, 'fixture-api-key');
  assert.throws(() => saveMetaAccessMode('other'), /Choose API key/);

  const sessionId = '01a0e613-e308-7dd2-8d19-102259376758';
  const cwd = path.join(stateRoot, 'workspace');
  fs.mkdirSync(cwd);
  const projection = createMuseCodeProjection(sessionId, cwd);
  assert.equal(isMuseCodeProjection(projection), true);
  appendMuseCodeProjection(projection, 'event_msg', { type: 'task_started', turn_id: 'turn-1' });
  appendMuseCodeProjection(projection, 'response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'hello' }] });
  appendMuseCodeProjection(projection, 'response_item', { type: 'message', role: 'assistant', phase: 'final_answer', model: 'muse-spark-1.3', content: [{ type: 'output_text', text: 'hello back' }] });
  appendMuseCodeProjection(projection, 'event_msg', { type: 'task_complete', turn_id: 'turn-1' });
  const slug = cwdToSlug(cwd);
  const conversation = metaEngine.readSession(slug, sessionId);
  const initialContext = await readContextRoute(new Request('http://localhost/context?provider=meta'), { params: Promise.resolve({ slug, sessionId }) });
  assert.equal((await initialContext.json()).context.canCompact, false, 'Muse session provenance disables manual compaction before usage is available');
  assert.deepEqual(conversation.messages.map(({ role, text }) => ({ role, text })), [
    { role: 'user', text: 'hello' }, { role: 'assistant', text: 'hello back' },
  ]);
  assert.equal(conversation.activeTurn, false);
  assert(metaEngine.listProjects().some((project) => project.sessions.some((session) => session.sessionId === sessionId)));

  const fakeBin = path.join(stateRoot, 'fake-muse');
  const fakeLog = path.join(stateRoot, 'fake-muse.json');
  fs.writeFileSync(fakeBin, `#!/usr/bin/env node
const fs = require('node:fs');
const readline = require('node:readline');
let id = process.env.MUSE_FAKE_SESSION_ID || '01a0e613-e308-7dd2-8d19-102259376759';
const log = process.env.MUSE_FAKE_LOG;
fs.appendFileSync(log + '.spawns', 'x');
fs.writeFileSync(log, JSON.stringify({ apiKeyInherited: !!process.env.META_API_KEY || !!process.env.MODEL_API_KEY || !!process.env.CORTEX_META_MODEL_API_KEY, cwd: process.cwd() }));
const send = value => process.stdout.write(JSON.stringify(value) + '\\n');
let states = {};
try { states = JSON.parse(fs.readFileSync(log + '.sessions', 'utf8')); } catch {}
const saveStates = () => fs.writeFileSync(log + '.sessions', JSON.stringify(states));
const state = () => states[id] ||= { workspaceRoot: null, items: [], turnCount: 0, status: 'idle' };
const configuredSessions = new Set();
const notify = (method, params) => {
  const current = state();
  if (params.turnId === 'fixture-turn') params.turnId = 'fixture-turn-' + current.turnCount;
  if (params.item) params.item = { ...params.item, turnId: 'fixture-turn-' + current.turnCount };
  if (method === 'session/tokenUsage') (current.usageEvents ||= []).push({ method, params });
  if (params.item) {
    const key = current.turnCount + ':' + params.item.itemId;
    const index = current.items.findIndex(item => item.fixtureKey === key);
    const next = { ...params.item, fixtureKey: key, turnId: 'fixture-turn-' + current.turnCount };
    if (index < 0) current.items.push(next); else current.items[index] = next;
  }
  if (method === 'session/contextUsage') current.context = params;
  if (method === 'turn/completed') { current.status = 'idle'; current.terminal = params; }
  saveStates();
  send({ jsonrpc: '2.0', method, params });
};
let pendingPrompt = null;
let delayedStopTimer;
function finishTurn(withReminders) {
  notify('item/started', { sessionId: id, item: { itemId: 'answer', kind: 'agentMessage' } });
  notify('item/delta', { sessionId: id, itemId: 'answer', delta: 'Muse ' });
  notify('item/delta', { sessionId: id, itemId: 'answer', delta: 'reply' });
  notify('item/completed', { sessionId: id, item: { itemId: 'answer', kind: 'agentMessage', text: 'Muse reply' } });
  if (withReminders) {
    notify('item/started', { sessionId: id, item: { itemId: 'goal-review', kind: 'reminderChild', reminderAgentId: 'goal-reminder' } });
    notify('item/started', { sessionId: id, item: { itemId: 'verify-review', kind: 'reminderChild', reminderAgentId: 'verify-reminder' } });
  }
  notify('session/tokenUsage', { sessionId: id, turnId: 'fixture-turn', modelId: state().modelId });
  notify('turn/completed', { sessionId: id, turnId: 'fixture-turn', terminal: 'completed' });
}
function richTurn(lateTool = false, trailingTool = false) {
  notify('item/started', { sessionId: id, item: { itemId: 'note', kind: 'agentMessage' } });
  notify('item/completed', { sessionId: id, item: { itemId: 'note', kind: 'agentMessage', text: 'Checking the files first.' } });
  notify('item/started', { sessionId: id, item: { itemId: 'think', kind: 'reasoning' } });
  notify('item/delta', { sessionId: id, itemId: 'think', field: 'summary.0', delta: 'List the workspace.' });
  notify('item/completed', { sessionId: id, item: { itemId: 'think', kind: 'reasoning', summary: ['List the workspace.'] } });
  notify('item/started', { sessionId: id, item: { itemId: 'ls', kind: 'toolCall', tool: 'bash', args: '{"command":"ls"}' } });
  const finishTool = () => notify('item/completed', { sessionId: id, item: { itemId: 'ls', kind: 'toolCall', tool: 'bash', callId: 'call-ls', args: lateTool ? { command: 'ls' } : '{"command":"ls"}', visibleOutput: 'a.txt' } });
  if (!lateTool) finishTool();
  notify('session/contextUsage', { sessionId: id, usedTokens: 26000, windowTokens: 1048576, pressure: 'normal' });
  notify('item/started', { sessionId: id, item: { itemId: 'answer', kind: 'agentMessage' } });
  notify('item/completed', { sessionId: id, item: { itemId: 'answer', kind: 'agentMessage', text: '## Done\\n\\n| File |\\n|---|\\n| a.txt |' } });
  if (lateTool) finishTool();
  if (trailingTool) {
    const item = { itemId: 'trailing-tool', kind: 'toolCall', tool: 'read_file', args: { path: 'a.txt' } };
    notify('item/started', { sessionId: id, item });
    notify('item/completed', { sessionId: id, item });
  }
  notify('item/completed', { sessionId: id, item: { itemId: 'late-review', kind: 'reminderChild', status: 'cancelled' } });
  notify('turn/completed', { sessionId: id, turnId: 'fixture-turn', terminal: 'completed' });
}
function subagentTurn(native) {
  const agent = '01a0e613-e308-7dd2-8d19-102259376770';
  const child = '01a0e613-e308-7dd2-8d19-102259376771';
  const common = { itemId: 'agent', kind: 'subagent', subagentId: agent, childSessionId: child, agentPath: 'main/researcher/1', objective: 'Count lines.' };
  if (native) notify('item/started', { sessionId: id, item: { ...common, revision: 1, status: 'inProgress' } });
  for (const tool of ['subagent_spawn', 'subagent_wait', 'subagent_read_result']) {
    const output = tool === 'subagent_spawn'
      ? { status: 'accepted', subagent_id: agent, agent_path: 'main/researcher/1' }
      : { status: 'ready', subagent_id: agent, summary: 'Legacy result.', evidence_refs: ['/fixture/' + id + '/subagent/' + child + '/session.jsonl'] };
    const item = { itemId: tool, kind: 'toolCall', tool, args: JSON.stringify({ subagent_id: agent, objective: 'Count lines.' }) };
    notify('item/started', { sessionId: id, item });
    if (native && tool === 'subagent_read_result') notify('item/completed', { sessionId: id, item: { ...common, revision: 2, status: 'completed', controlStatus: 'resultReady', result: { summary: 'Native result.' } } });
    notify('item/completed', { sessionId: id, item: { ...item, status: 'completed', visibleOutput: JSON.stringify(output) } });
  }
  finishTurn(false);
}
readline.createInterface({ input: process.stdin }).on('line', line => {
  const request = JSON.parse(line);
  if (request.id === 1 && !request.method) {
    const data = JSON.parse(fs.readFileSync(log, 'utf8'));
    fs.writeFileSync(log, JSON.stringify({ ...data, presentationReceipt: request.result }));
    return;
  }
  if (!request.id) return;
  fs.appendFileSync(log + '.commands', request.method + '\\n');
  if (request.method === 'turn/start' && request.params.displayText === 'REJECT_FIXTURE') {
    send({ jsonrpc: '2.0', id: request.id, error: { code: -32030, message: 'fixture rejection', data: { kind: 'commandRejected' } } });
    return;
  }
  if (request.method === 'approval/decide' && pendingPrompt?.startsWith('APPROVAL_RACE_')) {
    const resolution = pendingPrompt === 'APPROVAL_RACE_UNKNOWN' ? {} : {
      decision: pendingPrompt === 'APPROVAL_RACE_DENIED' ? 'denied'
        : pendingPrompt === 'APPROVAL_RACE_WIDER' ? 'approvedForSession' : 'approved',
      resolvedBy: 'llmJudge',
      viewCursor: 'fixture-head',
    };
    send({ jsonrpc: '2.0', id: request.id, error: {
      code: -32051, message: 'approval already resolved', data: {
        kind: 'approvalAlreadyResolved',
        ...(pendingPrompt === 'APPROVAL_RACE_OTHER_SESSION' ? { sessionId: 'different-session' } : {}),
        approvalId: pendingPrompt === 'APPROVAL_RACE_OTHER_ID' ? 'different-approval' : 'fixture-approval',
        resolution,
      },
    } });
    if (pendingPrompt === 'APPROVAL_RACE_APPROVED' ||
        (pendingPrompt === 'APPROVAL_RACE_NARROWER' && request.params.choiceId === 'allow_session')) setTimeout(finishTurn, 0);
    return;
  }
  if (request.method === 'initialize' && !request.params.capabilities?.requestedCapabilities?.includes('sessionMcp')) process.exit(23);
  if (request.params?.config?.mcpServers) {
    if (request.method === 'session/resume' && configuredSessions.has(request.params.sessionId)) { send({ jsonrpc:'2.0', id:request.id, error:{code:-32030,message:'session MCP configuration conflicts with the loaded session runtime'} }); return; }
    const config = request.params.config.mcpServers;
    const keys = Object.keys(config).sort().join(',');
    if (keys !== 'cortex_context,cortex_mcp_management' && keys !== 'computer_control,cortex_context,cortex_mcp_management') process.exit(24);
    if (config.cortex_context.env.CORTEX_CONTEXT_GUIDE_ONLY !== '1') process.exit(25);
    if (request.method === 'session/start') id = request.params.sessionId;
    configuredSessions.add(request.params.sessionId);
    fs.appendFileSync(log + '.management', JSON.stringify({ method: request.method, sessionId: request.params.sessionId, config }) + '\\n');
  }
  if (request.method === 'session/start') { state().workspaceRoot = request.params.workspaceRoot; state().modelId = request.params.modelId || 'muse-spark-1.3'; saveStates(); }
  if (request.method === 'session/setModel') { state().modelId = request.params.model.modelId; saveStates(); }
  if (request.method === 'turn/start') { state().turnCount++; state().status = 'running'; saveStates(); }
  if (request.method === 'session/read') fs.appendFileSync(log + '.reads', 'x');
  const result = request.method === 'initialize'
    ? { serverInfo: { name: 'muse', version: 'fixture' }, schema: { fingerprint: 'fixture', version: 1 }, sessionDurability: 'durable', museHome: '/tmp/muse-fixture' }
    : request.method === 'usage/read'
      ? process.env.MUSE_FAKE_USAGE === '1'
        ? { usage: { tier: 'everyday', observedAtMs: Date.now(), window: { usedPercent: 5, resetsAtMs: Date.now() + 100000, windowDurationMins: 300 }, weekly: { usedPercent: 2, resetsAtMs: Date.now() + 1000000 } } }
        : {}
      : request.method === 'session/start'
        ? { session: { sessionId: id, workspaceRoot: request.params.workspaceRoot, modelId: request.params.modelId, status: 'idle', activeTurnId: null }, viewCursor: '' }
        : request.method === 'session/resume'
          ? { session: { sessionId: id, workspaceRoot: state().workspaceRoot, modelId: process.env.MUSE_FAKE_RESUME_BUSY ? 'previous-model' : state().modelId, status: process.env.MUSE_FAKE_RESUME_BUSY ? 'running' : 'idle', activeTurnId: process.env.MUSE_FAKE_RESUME_BUSY ? 'foreign-turn' : null }, viewCursor: '' }
        : request.method === 'session/read'
          ? { session: { sessionId: request.params.sessionId, workspaceRoot: state().workspaceRoot, modelId: state().modelId, status: state().status, activeTurnId: state().status === 'running' ? 'fixture-turn' : null }, history: { mode: 'inline', items: state().items }, viewCursor: 'fixture-head' }
        : request.method === 'view/page'
          ? { events: [...(state().usageEvents || []), ...(state().context ? [{ method: 'session/contextUsage', params: state().context }] : []), ...(state().terminal ? [{ method: 'turn/completed', params: state().terminal }] : [])], nextCursor: null }
        : request.method === 'model/list'
          ? { providerId: 'meta', profileId: 'fixture', source: 'fakeCatalog', models: [{ providerId: 'meta', profileId: 'fixture', modelId: 'muse-spark-1.3', displayLabel: 'Muse Spark 1.3', contextLimit: 1048576, isActive: false, isDefault: true }, ...(process.env.MUSE_FAKE_TWO_MODELS ? [{ providerId: 'meta', profileId: 'fixture', modelId: 'muse-spark-1.3-contributor', displayLabel: 'Muse Spark Contributor', contextLimit: 1048576, isActive: false, isDefault: false }] : [])] }
        : request.method === 'turn/start'
          ? { commandId: request.params.commandId, status: 'accepted', disposition: 'started', startedNewTurn: true, turnId: 'fixture-turn-' + state().turnCount }
          : {};
  send({ jsonrpc: '2.0', id: request.id, result });
  if (request.method === 'turn/start') setTimeout(() => {
    notify('turn/started', { sessionId: id, turnId: 'fixture-turn' });
    notify('item/completed', { sessionId: id, item: { itemId: 'user', kind: 'userMessage', text: request.params.input[0].text, displayText: request.params.displayText } });
    if (request.params.displayText === 'APPROVAL_FIXTURE' || request.params.displayText === 'DENY_FIXTURE' || request.params.displayText === 'WAIT_APPROVAL_FIXTURE' || request.params.displayText?.startsWith('APPROVAL_RACE_')) {
      pendingPrompt = request.params.displayText;
      const approval = {
        sessionId: id, turnId: 'fixture-turn', approvalId: 'fixture-approval',
        currentRequirementId: { approvalId: 'fixture-approval', sourceIndex: 0 },
        toolName: 'shell', subject: { kind: 'shell', command: 'echo test' },
        availableChoices: [
          { choiceId: 'allow_once', decision: 'approved', scope: 'once', label: 'Allow once' },
          { choiceId: 'allow_session', decision: 'approvedForSession', scope: 'session', label: 'Allow session' },
          { choiceId: 'deny', decision: 'abort', scope: 'once', label: 'Deny' },
        ],
      };
      notify('approval/requested', approval);
      if (pendingPrompt === 'APPROVAL_RACE_WITHDRAW') {
        const second = { ...approval, approvalId: 'second', currentRequirementId: { approvalId: 'second', sourceIndex: 0 } };
        notify('approval/requested', second);
        const resolution = { sessionId: id, turnId: approval.turnId, decision: 'approved', resolvedBy: 'llmJudge' };
        notify('approval/resolved', { ...resolution, approvalId: second.approvalId, turnId: 'unrelated' });
        notify('approval/resolved', { ...resolution, approvalId: approval.approvalId });
        notify('approval/updated', approval);
        notify('approval/resolved', { ...resolution, approvalId: second.approvalId });
        setTimeout(finishTurn, 10);
      }
      send({ jsonrpc: '2.0', id: 1, method: 'approval/request', params: { sessionId: id, approvalId: 'fixture-approval' } });
    } else if (request.params.displayText === 'STOP_FIXTURE' || request.params.displayText === 'DELAYED_STOP_FIXTURE') {
      pendingPrompt = request.params.displayText;
    } else if (request.params.displayText === 'CRASH_FIXTURE') {
      // The provider persisted the answer but its notification was lost.
      state().items.push({ turnId: 'fixture-turn-' + state().turnCount, kind: 'toolCall', itemId: 'recovered-tool', tool: 'read_file', args: '{"path":"a.txt"}' });
      state().items.push({ turnId: 'fixture-turn-' + state().turnCount, kind: 'reasoning', itemId: 'recovered-thinking', summary: ['Recovered reasoning.'] });
      state().items.push({ turnId: 'fixture-turn-' + state().turnCount, kind: 'agentMessage', itemId: 'recovered-answer', text: 'Recovered durable answer.' });
      state().status = 'idle';
      state().terminal = { sessionId: id, terminal: 'failed', turnId: 'fixture-turn' };
      saveStates();
      setTimeout(() => process.exit(2), 0);
    } else if (request.params.displayText === 'SUBAGENT_FIXTURE' || request.params.displayText === 'NATIVE_SUBAGENT_FIXTURE') subagentTurn(request.params.displayText === 'NATIVE_SUBAGENT_FIXTURE');
    else if (request.params.displayText === 'RICH_POST_ANSWER_TOOL_FIXTURE') richTurn(false, true);
    else if (request.params.displayText === 'RICH_FIXTURE' || request.params.displayText === 'RICH_LATE_TOOL_FIXTURE') richTurn(request.params.displayText === 'RICH_LATE_TOOL_FIXTURE');
    else finishTurn(request.params.displayText === 'REMINDER_FIXTURE');
  }, 0);
  if (request.method === 'approval/decide') {
    const data = JSON.parse(fs.readFileSync(log, 'utf8'));
    fs.writeFileSync(log, JSON.stringify({ ...data, approvalChoice: request.params.choiceId }));
    if (pendingPrompt === 'APPROVAL_FIXTURE' || pendingPrompt === 'DENY_FIXTURE') setTimeout(finishTurn, 0);
  }
  if (request.method === 'turn/interrupt' && (pendingPrompt === 'STOP_FIXTURE' || pendingPrompt === 'WAIT_APPROVAL_FIXTURE' || pendingPrompt?.startsWith('APPROVAL_RACE_'))) {
    setTimeout(() => notify('turn/completed', { sessionId: id, turnId: 'fixture-turn', terminal: 'cancelled' }), 0);
  }
  if (request.method === 'turn/interrupt' && pendingPrompt === 'DELAYED_STOP_FIXTURE') delayedStopTimer ||= setTimeout(() => notify('turn/completed', { sessionId: id, turnId: 'fixture-turn', terminal: 'cancelled' }), 18000);
});
`);
  fs.chmodSync(fakeBin, 0o755);
  process.env.MUSE_BIN = fakeBin;
  process.env.MUSE_FAKE_LOG = fakeLog;
  process.env.META_API_KEY = 'fixture-host-secret';
  saveMetaAccessMode('subscription');
  assert.equal((await museCodeStatus()).connected, true, 'a first-time subscriber can send before quota observation');
  assert.equal((await museCodeStatus()).subscription, null);
  const statusRoute = await import('../app/api/meta-model-api/status/route');
  const statusUrl = 'http://127.0.0.1:3000/api/meta-model-api/status';
  assert.equal((await statusRoute.GET(new Request(statusUrl))).status, 403);
  const trustedStatus = await statusRoute.GET(new Request(statusUrl, { headers: { 'x-cortex-meta-model-api': '1' } }));
  assert.equal(trustedStatus.status, 200);
  assert.equal((await trustedStatus.json()).mode, 'subscription');
  await closeMuseCodeHosts();
  process.env.MUSE_FAKE_USAGE = '1';
  assert.equal((await museCodeStatus()).subscription?.tier, 'everyday');
  const { readLiveUsageQuota } = await import('../lib/usage/quota');
  const liveQuota = await readLiveUsageQuota('meta');
  assert.deepEqual([liveQuota.quota?.primary?.usedPercent, liveQuota.quota?.primary?.windowMinutes,
    liveQuota.quota?.secondary?.usedPercent, liveQuota.quota?.secondary?.windowMinutes], [5, 300, 2, 10080]);
  saveMetaAccessMode('api_key');
  assert.equal((await readLiveUsageQuota('meta')).quota, null, 'API-key Meta reports no account windows');
  saveMetaAccessMode('subscription');
  await closeMuseCodeHosts();
  delete process.env.MUSE_FAKE_USAGE;
  assert.deepEqual((await probeMetaModelApi()).models.map((model) => model.id), ['muse-spark-1.3']);
  const streamed: string[] = [];
  const turn = await metaEngine.runTurn({
    prompt: withRuntimeMemory('Say hello', 'SECRET_RUNTIME_MARKER'),
    systemPrompt: 'SECRET_INSTRUCTION_MARKER', cwd, model: 'muse-spark-1.3', permissionMode: 'default',
    onDelta: (delta) => streamed.push(delta),
  });
  assert.equal(turn.reply, 'Muse reply');
  assert.equal(streamed.join(''), 'Muse reply');
  assert.equal(JSON.parse(fs.readFileSync(fakeLog, 'utf8')).apiKeyInherited, false);
  assert.equal(JSON.parse(fs.readFileSync(fakeLog, 'utf8')).cwd, fs.realpathSync(os.tmpdir()), 'shared host launches in neutral temp directory');
  const resumed = metaEngine.readSession(slug, turn.sessionId);
  const projectedFile = metaEngine.getSessionFilePath?.(slug, turn.sessionId);
  assert(projectedFile);
  assert(!fs.readFileSync(projectedFile, 'utf8').includes('SECRET_RUNTIME_MARKER'));
  assert(!fs.readFileSync(projectedFile, 'utf8').includes('SECRET_INSTRUCTION_MARKER'));
  assert.deepEqual(resumed.messages.map(({ role, text }) => ({ role, text })), [
    { role: 'user', text: 'Say hello' }, { role: 'assistant', text: 'Muse reply' },
  ]);
  assert(readProviderCatalogProjects('meta').projects.some((project) => project.sessions.some((session) => session.sessionId === turn.sessionId)));
  const page = await readSessionTranscriptPage({ provider: 'meta', slug, sessionId: turn.sessionId, cursor: null, limit: '50', direction: 'forward' });
  assert(page.items.length >= 2, 'the worker-backed Meta transcript pager must read the Muse projection');
  const spawnsBeforeSecond = fs.readFileSync(`${fakeLog}.spawns`, 'utf8').length;
  const second = await metaEngine.runTurn({ sessionId: turn.sessionId, cwd, prompt: 'Say it again', model: 'muse-spark-1.3' });
  assert.equal(second.sessionId, turn.sessionId);
  assert.equal(fs.readFileSync(`${fakeLog}.spawns`, 'utf8').length, spawnsBeforeSecond, 'a follow-up turn must reuse the warm Muse host');
  assert.deepEqual(metaEngine.readSession(slug, turn.sessionId).messages.map(({ role, text }) => ({ role, text })), [
    { role: 'user', text: 'Say hello' }, { role: 'assistant', text: 'Muse reply' },
    { role: 'user', text: 'Say it again' }, { role: 'assistant', text: 'Muse reply' },
  ]);
  const events: Array<{ type: string; name?: string }> = [];
  await metaEngine.runTurn({ sessionId: turn.sessionId, cwd, prompt: 'REMINDER_FIXTURE', model: 'muse-spark-1.3',
    onEvent: (event) => events.push(event) });
  assert.deepEqual(events.filter((event) => event.type === 'tool').map((event) => event.name), ['Muse Code is checking its work'],
    'post-reply reminders are announced once per turn');
  assert.equal(fs.readFileSync(`${fakeLog}.spawns`, 'utf8').length, spawnsBeforeSecond);

  await closeMuseCodeHosts();
  process.env.MUSE_FAKE_SESSION_ID = '01a0e613-e308-7dd2-8d19-102259376765';
  const richEvents: Array<{ type: string; name?: string; text?: string }> = [];
  const rich = await metaEngine.runTurn({ prompt: 'RICH_FIXTURE', cwd, model: 'muse-spark-1.3', onEvent: (event) => richEvents.push(event) });
  assert.equal(rich.reply, '## Done\n\n| File |\n|---|\n| a.txt |', 'the reply is the final answer, not every agent message');
  assert.deepEqual(richEvents.filter((event) => event.type === 'tool').map((event) => event.name), ['bash'], 'tools keep their Muse names');
  assert.deepEqual(richEvents.filter((event) => event.type === 'thinking').map((event) => event.text), ['List the workspace.']);
  const richTranscript = metaEngine.readSession(slug, rich.sessionId).messages;
  assert.deepEqual(richTranscript.map((message: any) => [message.role, message.phase || null, message.text, message.thinking || null, (message.toolUses || []).map((tool: any) => tool.name)]), [
    ['user', null, 'RICH_FIXTURE', null, []],
    ['assistant', 'commentary', 'Checking the files first.', null, []],
    ['assistant', 'commentary', '', 'List the workspace.', []],
    ['assistant', null, '', null, ['bash']],
    ['assistant', 'final_answer', '## Done\n\n| File |\n|---|\n| a.txt |', null, []],
  ], 'commentary, reasoning, tool and final answer read back in order with Muse tool names');
  const richProjection = fs.readFileSync(metaEngine.getSessionFilePath!(slug, rich.sessionId)!, 'utf8');
  assert(richProjection.includes('"type":"reasoning"'));
  const context = await metaEngine.getContextStatus!({ slug, sessionId: rich.sessionId } as any);
  assert.equal(context?.usedTokens, 26000);
  assert.equal(context?.limitTokens, 1048576);
  assert.equal(context?.canCompact, false, 'Cortex cannot compact a Muse-owned session');
  const richContext = await readContextRoute(new Request('http://localhost/context?provider=meta'), { params: Promise.resolve({ slug, sessionId: rich.sessionId }) });
  const richContextBody = await richContext.json();
  assert.equal(richContextBody.context.usedTokens, 26000);
  assert.equal(richContextBody.context.canCompact, false, 'The route must preserve Muse engine restrictions for the context button');

  await closeMuseCodeHosts();
  process.env.MUSE_FAKE_SESSION_ID = '01a0e613-e308-7dd2-8d19-102259376790';
  const late = await metaEngine.runTurn({ prompt: 'RICH_LATE_TOOL_FIXTURE', cwd, model: 'muse-spark-1.3' });
  const lateTranscript = metaEngine.readSession(slug, late.sessionId).messages;
  assert.equal(late.reply, rich.reply, 'late tool completion must not erase the final reply');
  assert.deepEqual(lateTranscript.slice(1).map((m: any) => [m.phase || null, m.text, m.thinking || null, m.toolUses || []]),
    richTranscript.slice(1).map((m: any) => [m.phase || null, m.text, m.thinking || null, m.toolUses || []]),
    'a call finishing after the answer stays before it, with complete object arguments');
  assert.equal(lateTranscript.at(-1)?.phase, 'final_answer');

  await closeMuseCodeHosts();
  process.env.MUSE_FAKE_SESSION_ID = '01a0e613-e308-7dd2-8d19-102259376791';
  const trailing = await metaEngine.runTurn({ prompt: 'RICH_POST_ANSWER_TOOL_FIXTURE', cwd, model: 'muse-spark-1.3' });
  assert.equal(trailing.reply, rich.reply, 'post-answer tool work must not clear the final reply');
  const trailingTranscript = metaEngine.readSession(slug, trailing.sessionId).messages;
  assert.equal(trailingTranscript.at(-2)?.phase, 'final_answer', 'the last answer remains final even with trailing work');
  assert.equal(trailingTranscript.at(-1)?.toolUses?.[0]?.name, 'read_file', 'trailing tool remains a tool, not answer prose');

  assert(!fs.existsSync(fakeLog + '.reads'), 'successful turns must not reread the full Muse log');

  const { rebuildMuseProjectionFile, claimMuseProjection } = await import('../lib/meta-model-api/muse-code-rebuild');
  await rebuildMuseProjectionFile(metaEngine.getSessionFilePath!(slug, trailing.sessionId)!);
  assert.deepEqual(metaEngine.readSession(slug, trailing.sessionId).messages.map((m: any) => [m.phase || null, m.text, m.toolUses || []]),
    trailingTranscript.map((m: any) => [m.phase || null, m.text, m.toolUses || []]), 'repair preserves the same late-tool ordering and final-answer classification');

  const richFile = metaEngine.getSessionFilePath!(slug, rich.sessionId)!;
  const originalMeta = fs.readFileSync(richFile, 'utf8').split('\n')[0];
  fs.writeFileSync(richFile, fs.readFileSync(richFile, 'utf8').replace('"name":"bash"', '"name":"muse_tool"'));
  const release = claimMuseProjection(richFile);
  await assert.rejects(rebuildMuseProjectionFile(richFile), (error: any) => error.code === 'muse_session_busy');
  release();
  await rebuildMuseProjectionFile(richFile);
  const repaired = fs.readFileSync(richFile, 'utf8');
  assert.equal(repaired.split('\n')[0], originalMeta, 'repair preserves the original session metadata');
  assert(repaired.includes('"name":"bash"') && !repaired.includes('"name":"muse_tool"'));
  assert(repaired.includes('List the workspace.') && repaired.includes('"model_context_window":1048576'));

  await closeMuseCodeHosts();
  process.env.MUSE_FAKE_SESSION_ID = '01a0e613-e308-7dd2-8d19-102259376760';
  const approval = await metaEngine.runTurn({
    prompt: 'APPROVAL_FIXTURE', cwd, model: 'muse-spark-1.3', permissionMode: 'default',
    onApproval: async (request) => {
      assert.equal(request.kind, 'command');
      assert.equal(request.command, 'echo test');
      return 'allow';
    },
  });
  assert.equal(approval.reply, 'Muse reply');
  assert.equal(JSON.parse(fs.readFileSync(fakeLog, 'utf8')).approvalChoice, 'allow_once');
  assert.deepEqual(JSON.parse(fs.readFileSync(fakeLog, 'utf8')).presentationReceipt, {});

  await closeMuseCodeHosts();
  process.env.MUSE_FAKE_SESSION_ID = '01a0e613-e308-7dd2-8d19-102259376809';
  const commands = () => fs.readFileSync(fakeLog + '.commands', 'utf8').split('\n');
  const start = commands().length - 1;
  const cards: string[] = [];
  const withdrawn = await metaEngine.runTurn({
    prompt: 'APPROVAL_RACE_WITHDRAW', cwd, model: 'muse-spark-1.3', permissionMode: 'default',
    onApproval: (request, options) => new Promise((resolve) => {
      cards.push('show ' + request.signature);
      options!.signal!.addEventListener('abort', () => {
        cards.push('close ' + request.signature);
        resolve('deny');
      }, { once: true });
    }),
  });
  assert.equal(withdrawn.reply, 'Muse reply');
  assert.deepEqual(cards, [
    'show muse-code:fixture-approval:0', 'show muse-code:second:0',
    'close muse-code:fixture-approval:0', 'close muse-code:second:0',
  ]);
  assert.deepEqual(commands().slice(start).filter(cmd => ['approval/decide', 'turn/interrupt'].includes(cmd)), []);

  for (const [index, outcome] of ['APPROVED', 'NARROWER', 'WIDER', 'DENIED', 'OTHER_ID', 'OTHER_SESSION', 'UNKNOWN', 'USER_DENY'].entries()) {
    await closeMuseCodeHosts();
    process.env.MUSE_FAKE_SESSION_ID = `01a0e613-e308-7dd2-8d19-102259376${810 + index}`;
    const countInterrupts = () => fs.readFileSync(fakeLog + '.commands', 'utf8').split('\n')
      .filter((command) => command === 'turn/interrupt').length;
    const before = countInterrupts();
    const turn = metaEngine.runTurn({
      prompt: `APPROVAL_RACE_${outcome}`, cwd, model: 'muse-spark-1.3', permissionMode: 'default',
      onApproval: async () => outcome === 'USER_DENY' ? 'deny' : outcome === 'NARROWER' ? 'allow_always' : 'allow',
    });
    if (outcome === 'APPROVED' || outcome === 'NARROWER') {
      assert.equal((await turn).reply, 'Muse reply');
      assert.equal(countInterrupts(), before, 'a matching Muse approval must not interrupt the turn');
    } else {
      await assert.rejects(turn, (error: any) => error.kind === 'approvalAlreadyResolved');
      assert.ok(countInterrupts() > before, `${outcome} must preserve the approval failure path`);
    }
  }

  await closeMuseCodeHosts();
  process.env.MUSE_FAKE_SESSION_ID = '01a0e613-e308-7dd2-8d19-102259376764';
  const denied = await metaEngine.runTurn({ prompt: 'DENY_FIXTURE', cwd, model: 'muse-spark-1.3', permissionMode: 'default',
    onApproval: async () => 'deny' });
  assert.equal(denied.reply, 'Muse reply', 'denying a tool is a completed agent turn');
  assert.equal(JSON.parse(fs.readFileSync(fakeLog, 'utf8')).approvalChoice, 'deny');

  await closeMuseCodeHosts();
  process.env.MUSE_FAKE_SESSION_ID = '01a0e613-e308-7dd2-8d19-102259376761';
  const abort = new AbortController();
  const stopped = metaEngine.runTurn({ prompt: 'STOP_FIXTURE', cwd, model: 'muse-spark-1.3', signal: abort.signal });
  setTimeout(() => abort.abort(), 70);
  await assert.rejects(stopped, (error: any) => error?.name === 'InterruptError');
  await closeMuseCodeHosts();
  process.env.MUSE_FAKE_SESSION_ID = '01a0e613-e308-7dd2-8d19-102259376762';
  await assert.rejects(
    metaEngine.runTurn({ prompt: 'CRASH_FIXTURE', cwd, model: 'muse-spark-1.3' }),
    (error: any) => error?.code === 'muse_host_exited',
  );
  const crashedFile = metaEngine.getSessionFilePath!(slug, process.env.MUSE_FAKE_SESSION_ID)!;
  assert(crashedFile);
  const recoveredBytes = fs.readFileSync(crashedFile, 'utf8');
  assert(recoveredBytes.includes('Recovered durable answer.') && recoveredBytes.includes('Recovered reasoning.'));
  assert(recoveredBytes.includes('"name":"read_file"'));
  const recoveredAnswer = recoveredBytes.trim().split('\n').map((line) => JSON.parse(line)).find((entry) => entry.payload?.content?.[0]?.text === 'Recovered durable answer.');
  assert.equal(recoveredAnswer?.payload.model, 'muse-spark-1.3', 'a missed answer retains its known model from task_started');
  assert(recoveredBytes.includes('"type":"turn_aborted"'), 'repair preserves failed terminal semantics');
  assert(!fs.existsSync(crashedFile + '.writer'), 'writer guard is released after crash recovery');
  await closeMuseCodeHosts();
  process.env.MUSE_FAKE_SESSION_ID = '01a0e613-e308-7dd2-8d19-102259376763';
  await assert.rejects(metaEngine.runTurn({ prompt: 'REJECT_FIXTURE', cwd, model: 'muse-spark-1.3' }));
  assert(!metaEngine.listProjects().some((project) => project.sessions.some((session) => session.sessionId === process.env.MUSE_FAKE_SESSION_ID)),
    'a rejected first turn must not leave an empty Cortex projection');
  for (const native of [false, true]) {
    await closeMuseCodeHosts();
    process.env.MUSE_FAKE_SESSION_ID = native ? '01a0e613-e308-7dd2-8d19-102259376773' : '01a0e613-e308-7dd2-8d19-102259376772';
    const subagentEvents: any[] = [];
    const result = await metaEngine.runTurn({ cwd, prompt: native ? 'NATIVE_SUBAGENT_FIXTURE' : 'SUBAGENT_FIXTURE', model: 'muse-spark-1.3', onEvent: (event) => subagentEvents.push(event) });
    const cards = subagentEvents.filter((event) => event.type === 'subagent');
    assert.deepEqual(cards.map((event) => event.agent.status), ['running', 'completed']);
    assert.equal(cards[1].agent.childSessionId, '01a0e613-e308-7dd2-8d19-102259376771');
    assert.equal(cards[1].agent.resultPreview, native ? 'Native result.' : 'Legacy result.');
    assert.deepEqual(subagentEvents.filter((event) => event.type === 'tool').map((event) => event.name), ['subagent_spawn', 'subagent_wait', 'subagent_read_result']);
    const readback = metaEngine.readSession(slug, result.sessionId);
    assert.deepEqual(readback.messages.filter((message) => message.subagentEvent).map((message) => message.subagentEvent!.kind), ['spawned', 'completed']);
  }
  const { museSubagentToolActivity, createMuseSubagentTracker } = await import('../lib/meta-model-api/muse-code-subagent-events');
  assert.equal(museSubagentToolActivity({ tool: 'subagent_spawn', visibleOutput: '{broken' }), null);
  assert.equal(museSubagentToolActivity({ tool: 'subagent_read_result', args: '{"subagent_id":"01a0e613-e308-7dd2-8d19-102259376770"}', visibleOutput: 'null' }), null, 'a null tool result is not a stream failure');
  assert.equal(museSubagentToolActivity({ tool: 'subagent_spawn', visibleOutput: '{"subagent_id":"../../other"}' }), null);
  assert.equal(museSubagentToolActivity({ tool: 'subagent_read_result', visibleOutput: '{"status":"pending","subagent_id":"01a0e613-e308-7dd2-8d19-102259376770"}' }), null);
  const tracker = createMuseSubagentTracker();
  const nativeItem = { kind: 'subagent', subagentId: '01a0e613-e308-7dd2-8d19-102259376770', revision: 2, status: 'completed', result: { summary: 'done' } };
  assert(tracker(nativeItem));
  assert.equal(tracker({ ...nativeItem, revision: 3, usage: { totalTokens: 12 } }), null, 'usage-only native revisions must not append duplicate cards');
  assert.equal(tracker({ ...nativeItem, revision: 1, status: 'inProgress' }), null, 'stale revisions cannot regress completed agents');
  await closeMuseCodeHosts();
  process.env.MUSE_FAKE_SESSION_ID = '01a0e613-e308-7dd2-8d19-102259376774';
  let decideLate!: (value: 'allow') => void;
  const waitingApproval = new Promise<'allow'>((resolve) => { decideLate = resolve; });
  const stopApproval = new AbortController();
  const approvalTurn = metaEngine.runTurn({ cwd, prompt: 'WAIT_APPROVAL_FIXTURE', signal: stopApproval.signal, onApproval: () => waitingApproval });
  setTimeout(() => stopApproval.abort(), 100);
  await assert.rejects(approvalTurn, (error: any) => error.name === 'InterruptError');
  decideLate('allow');
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(JSON.parse(fs.readFileSync(fakeLog, 'utf8')).approvalChoice, undefined, 'a late approval cannot authorize a stopped turn');

  await closeMuseCodeHosts();
  process.env.MUSE_FAKE_SESSION_ID = '01a0e613-e308-7dd2-8d19-102259376775';
  const lateStop = new AbortController();
  const lateTurn = metaEngine.runTurn({ cwd, prompt: 'DELAYED_STOP_FIXTURE', signal: lateStop.signal });
  setTimeout(() => lateStop.abort(), 100);
  await assert.rejects(lateTurn, (error: any) => error.code === 'muse_stop_unconfirmed' && error.name !== 'InterruptError' && error.projectionRecoveryPending === true);
  const delayedFile = metaEngine.getSessionFilePath!(slug, process.env.MUSE_FAKE_SESSION_ID)!;
  assert(fs.existsSync(delayedFile + '.writer'), 'interrupt admission does not release the writer guard');
  await assert.rejects(metaEngine.runTurn({ cwd, sessionId: process.env.MUSE_FAKE_SESSION_ID, prompt: 'must remain busy' }), (error: any) => error.code === 'muse_session_busy');
  const drainLimit = Date.now() + 6000;
  while (fs.existsSync(delayedFile + '.writer') && Date.now() < drainLimit) await new Promise((resolve) => setTimeout(resolve, 50));
  assert(!fs.existsSync(delayedFile + '.writer'), 'real terminal notification releases the deferred writer guard');
  const { readMuseSessionHistory } = await import('../lib/meta-model-api/muse-code-history');
  const { museItemsToConversation } = await import('../lib/meta-model-api/muse-code-items');
  const fixtureId = '01a0e613-e308-7dd2-8d19-102259376780';
  const event = (method: string, item: any) => ({ method, params: { sessionId: fixtureId, item } });
  const pages = [
    { events: [event('item/completed', { itemId: 'u', revision: 1, kind: 'userMessage', text: 'Hidden instruction', displayText: 'Visible task' }), event('item/started', { itemId: 't', revision: 1, kind: 'toolCall', tool: 'muse_tool' })], nextCursor: 'cursor-one' },
    { events: [event('item/completed', { itemId: 't', revision: 2, kind: 'toolCall', tool: 'bash', args: '{"command":"pwd"}' }), event('item/completed', { itemId: 'a', revision: 1, kind: 'agentMessage', text: 'Answer' })], nextCursor: null },
  ];
  for (const mode of ['anchoredSnapshot', 'snapshot']) {
    let calls = 0;
    const connection: any = { request: async (method: string, params: any) => {
      if (method === 'session/read') return { session: { sessionId: fixtureId }, history: { mode, snapshot: { schemaVersion: 99, state: { items: [{ kind: 'agentMessage', text: 'Incomplete suffix' }] } } } };
      assert.equal(params.cursor, calls === 0 ? undefined : 'cursor-one');
      return pages[calls++];
    } };
    const history = await readMuseSessionHistory(connection, fixtureId);
    assert.equal(calls, 2, 'anchored or unknown snapshots must page the complete history');
    const converted = museItemsToConversation(history.items);
    assert.equal(converted.messages[0].text, 'Visible task');
    assert.equal(converted.messages[1].toolUses?.[0].name, 'bash', 'paging replaces a tool in place with its latest revision');
    assert.equal(converted.messages[2].text, 'Answer');
    assert.equal(converted.messages[2].phase, 'final_answer');
  }
  await assert.rejects(readMuseSessionHistory({ request: async () => ({ session: { sessionId: 'different' } }) } as any, fixtureId), /different session/);
  await assert.rejects(readMuseSessionHistory({ request: async () => ({ session: { sessionId: fixtureId }, history: { mode: 'inline', items: [{ kind: 'agentMessage', text: 'partial', truncated: true }] } }) } as any, fixtureId), /truncated message/);
  await assert.rejects(readMuseSessionHistory({ request: async (method: string) => method === 'session/read' ? { session: { sessionId: fixtureId }, history: { mode: 'none' } } : { events: [], nextCursor: 'same-cursor' } } as any, fixtureId), /did not advance/);
  await assert.rejects(readMuseSessionHistory({ request: async (method: string) => method === 'session/read' ? { session: { sessionId: fixtureId }, history: { mode: 'none' } } : { events: [] } } as any, fixtureId), /incomplete history/);
  assert.throws(() => createMuseCodeProjection('../invalid-session', cwd), /Invalid Muse session identity/);
  await closeMuseCodeHosts();
  process.env.MUSE_FAKE_SESSION_ID = rich.sessionId;
  process.env.MUSE_FAKE_RESUME_BUSY = '1';
  const previousCommands = fs.readFileSync(fakeLog + '.commands', 'utf8').length;
  await assert.rejects(metaEngine.runTurn({ cwd, sessionId: rich.sessionId, prompt: 'must not touch native active turn', model: 'muse-spark-1.3' }), (error: any) => error.code === 'muse_session_busy');
  const resumeCommands = fs.readFileSync(fakeLog + '.commands', 'utf8').slice(previousCommands);
  assert(resumeCommands.includes('session/resume'));
  assert(!resumeCommands.includes('session/setModel') && !resumeCommands.includes('turn/start'), 'a resumed active turn must not be changed or queued onto');
  assert(!fs.existsSync(richFile + '.writer'), 'busy resume releases only its own projection guard');
  await closeMuseCodeHosts();
  delete process.env.MUSE_FAKE_RESUME_BUSY;
  process.env.MUSE_FAKE_SESSION_ID = '01a0e613-e308-7dd2-8d19-102259376781';
  process.env.MUSE_FAKE_TWO_MODELS = '1';
  const modelA = 'muse-spark-1.3';
  const modelB = 'muse-spark-1.3-contributor';
  const firstModelTurn = await metaEngine.runTurn({ cwd, prompt: 'Original model A', model: modelA });
  await metaEngine.runTurn({ cwd, sessionId: firstModelTurn.sessionId, prompt: 'Switched model B', model: modelB });
  const modelFile = metaEngine.getSessionFilePath!(slug, firstModelTurn.sessionId)!;
  const projectedModels = () => fs.readFileSync(modelFile, 'utf8').trim().split('\n').map((line) => JSON.parse(line)).filter((entry) => entry.payload?.role === 'assistant').map((entry) => entry.payload.model);
  assert.deepEqual(projectedModels(), [modelA, modelB]);
  // Simulate an older projection: no item/turn ids on messages, only started boundaries.
  const legacyRows = fs.readFileSync(modelFile, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  for (const row of legacyRows) if (row.type === 'response_item') { delete row.payload.turn_id; delete row.payload.item_id; }
  fs.writeFileSync(modelFile, legacyRows.map((row) => JSON.stringify(row)).join('\n') + '\n');
  await closeMuseCodeHosts();
  const legacyStore = JSON.parse(fs.readFileSync(fakeLog + '.sessions', 'utf8'));
  const originalUsage = legacyStore[firstModelTurn.sessionId].usageEvents;
  legacyStore[firstModelTurn.sessionId].usageEvents = [];
  fs.writeFileSync(fakeLog + '.sessions', JSON.stringify(legacyStore));
  await rebuildMuseProjectionFile(modelFile);
  assert.deepEqual(projectedModels(), [modelA, modelB], 'current session model B cannot relabel historical model A');
  await rebuildMuseProjectionFile(modelFile);
  assert.deepEqual(projectedModels(), [modelA, modelB], 'repeated repair preserves per-turn attribution');
  // The previous buggy repair guessed B for turn A; retained usage corrects it.
  await closeMuseCodeHosts();
  legacyStore[firstModelTurn.sessionId].usageEvents = originalUsage;
  fs.writeFileSync(fakeLog + '.sessions', JSON.stringify(legacyStore));
  fs.writeFileSync(modelFile, fs.readFileSync(modelFile, 'utf8').replaceAll('"model":"' + modelA + '"', '"model":"' + modelB + '"'));
  await rebuildMuseProjectionFile(modelFile);
  assert.deepEqual(projectedModels(), [modelA, modelB], 'per-turn usage corrects an earlier guessed model');
  await closeMuseCodeHosts();
  const retained = JSON.parse(fs.readFileSync(fakeLog + '.sessions', 'utf8'));
  retained[firstModelTurn.sessionId].items.push({ kind: 'userMessage', itemId: 'unknown-user', turnId: 'unknown-turn', text: 'Unknown earlier model' }, { kind: 'agentMessage', itemId: 'unknown-answer', turnId: 'unknown-turn', text: 'Unknown attribution' });
  retained[firstModelTurn.sessionId].usageEvents = [];
  fs.writeFileSync(fakeLog + '.sessions', JSON.stringify(retained));
  await rebuildMuseProjectionFile(modelFile);
  assert.deepEqual(projectedModels(), [modelA, modelB, undefined], 'unobserved historical model stays unknown rather than borrowing session model B');
  await rebuildMuseProjectionFile(modelFile);
  assert.deepEqual(projectedModels(), [modelA, modelB, undefined], 'known models survive repeated repair without usage and unknown stays unknown');
  const { normalizeCodexTranscriptLines } = await import('../lib/session-transcripts/codex-parser');
  const unknownModelReadback = normalizeCodexTranscriptLines(fs.readFileSync(modelFile, 'utf8').trim().split('\n'));
  assert.equal(unknownModelReadback.messages.find((message) => message.text === 'Unknown attribution')?.model, undefined);
  await closeMuseCodeHosts();
  delete process.env.MUSE_FAKE_TWO_MODELS;
  const managed = await metaEngine.runTurn({ cwd, prompt: 'Management fixture', model: modelA,
    approvalTurnId: 'muse-management-fixture-1', cortexContext: { surface: 'cortex', origin: 'http://127.0.0.1:32000' } });
  await metaEngine.runTurn({ cwd, sessionId: managed.sessionId, prompt: 'Management followup', model: modelA,
    approvalTurnId: 'muse-management-fixture-2', cortexContext: { surface: 'cortex', origin: 'http://127.0.0.1:32000' } });
  // A second warm turn must omit a changed construction override. A new host
  // still receives a fresh handoff when it reloads the same durable session.
  await closeMuseCodeHosts();
  process.env.MUSE_FAKE_SESSION_ID = managed.sessionId;
  await metaEngine.runTurn({ cwd, sessionId: managed.sessionId, prompt: 'New host management', model: modelA,
    approvalTurnId: 'muse-management-fixture-3', cortexContext: { surface: 'cortex', origin: 'http://127.0.0.1:32000' } });
  const management = fs.readFileSync(fakeLog + '.management', 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(management.map(row => row.method), ['session/start', 'session/resume']);
  assert(management.every(row => row.sessionId === managed.sessionId));
  for (const row of management) {
    const server = row.config.cortex_mcp_management;
    assert.equal(server.transport, 'stdio');
    const { CORTEX_CAPABILITY_ORIGIN, CORTEX_CAPABILITY_SURFACE, CORTEX_CAPABILITY_GUIDES, ...otherEnv } = row.config.cortex_context.env;
    assert.equal(CORTEX_CAPABILITY_ORIGIN, 'http://127.0.0.1:32000');
    assert.equal(CORTEX_CAPABILITY_SURFACE, 'cortex');
    assert.ok(Array.isArray(JSON.parse(CORTEX_CAPABILITY_GUIDES)));
    assert(!JSON.stringify([server, otherEnv]).includes('CORTEX_CAPABILITY'), 'only guide metadata may accompany the one-use handoff');
    const handoff = JSON.parse(fs.readFileSync(server.args.at(-1), 'utf8'));
    assert.equal(handoff.env.CORTEX_MCP_MANAGEMENT_ONLY, '1');
    assert.equal(handoff.env.CORTEX_CAPABILITY_SESSION_ID, managed.sessionId);
    fs.rmSync(path.dirname(server.args.at(-1)), { recursive: true, force: true });
  }
  await closeMuseCodeHosts();
  process.env.MUSE_FAKE_SESSION_ID = managed.sessionId;
  const computer = await metaEngine.runTurn({ cwd, sessionId: managed.sessionId, prompt: 'Computer fixture', model: modelA,
    computerControl: true,
    sessionIdentity: { provider: 'meta', slug, sessionId: managed.sessionId },
    approvalTurnId: 'muse-computer-fixture',
    cortexContext: { surface: 'cortex', origin: 'http://127.0.0.1:32000' } });
  const computerRows = fs.readFileSync(fakeLog + '.management', 'utf8').trim().split('\n').map(line => JSON.parse(line))
    .filter(row => row.sessionId === computer.sessionId && row.config.computer_control);
  assert.equal(computerRows.length, 1, 'a reloaded Muse Computer session gets one construction-time MCP override');
  const computerServer = computerRows[0].config.computer_control;
  assert.equal(computerServer.transport, 'stdio');
  assert.deepEqual(computerServer.env, { ELECTRON_RUN_AS_NODE: '1' }, 'Muse wire config must not persist CUA capabilities');
  const computerHandoff = JSON.parse(fs.readFileSync(computerServer.args.at(-1), 'utf8'));
  assert.equal(computerHandoff.worker, 'server');
  assert.equal(computerHandoff.env.CC_PROVIDER, 'meta');
  assert.equal(computerHandoff.env.CC_SESSION_ID, computer.sessionId);
  assert.equal(computerHandoff.env.CC_IMAGE_POLICY, 'ax-only');
  fs.rmSync(path.dirname(computerServer.args.at(-1)), { recursive: true, force: true });
  const spawnsBeforeToggle = fs.readFileSync(fakeLog + '.spawns', 'utf8').length;
  const toggle = await patchSessionRoute(new Request(
    `http://127.0.0.1:32000/api/session/${slug}/${computer.sessionId}?provider=meta`,
    { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ settings: { computerControl: true } }) },
  ), { params: Promise.resolve({ slug, sessionId: computer.sessionId }) });
  assert.equal(toggle.status, 200);
  assert.equal(provisionCalls, 1);
  await metaEngine.runTurn({ cwd, sessionId: computer.sessionId, prompt: 'Computer after toggle', model: modelA,
    computerControl: true,
    sessionIdentity: { provider: 'meta', slug, sessionId: computer.sessionId },
    approvalTurnId: 'muse-computer-fixture-followup',
    cortexContext: { surface: 'cortex', origin: 'http://127.0.0.1:32000' } });
  assert.equal(fs.readFileSync(fakeLog + '.spawns', 'utf8').length, spawnsBeforeToggle + 1,
    'changing Muse Computer state retires the warm host before the next turn');
  console.log('Muse Code subscription mode and transcript projection OK');
} finally {
  const { closeMuseCodeHosts } = await import('../lib/meta-model-api/muse-code-host');
  await closeMuseCodeHosts();
  fs.rmSync(stateRoot, { recursive: true, force: true });
}
