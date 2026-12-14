import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import {
  CORTEX_CONTEXT_QUESTION_TOOL_TIMEOUT_SEC,
  codexCortexContextMcpArgs,
  cortexContextGuideOnlyMcpSpawnSpec,
  cortexContextMcpSpawnSpec,
  hasCortexContextQuestionRouting,
  normalizeCortexCapabilityOrigin,
} from '../lib/cortex-context-mcp';

assert.equal(normalizeCortexCapabilityOrigin('https://127.0.0.1:3000'), null);
assert.equal(normalizeCortexCapabilityOrigin('http://example.com:3000'), null);
assert.equal(normalizeCortexCapabilityOrigin('http://user:secret@127.0.0.1:3000'), null);
assert.equal(normalizeCortexCapabilityOrigin('http://127.0.0.1:3000/path'), 'http://127.0.0.1:3000');

for (const [file, anchors] of Object.entries({
  'lib/engines/claude.ts': ['cortexContextMcpSpawnSpec', 'cortex_context'],
  'lib/codex-harness-capabilities.ts': ['cortexContextMcpSpawnSpec(lease ? { ...input.cortexContext, questionLease: lease.token } : input.cortexContext)'],
  'lib/engines/codex.ts': ["provider: 'codex'", 'codexHarnessCapabilities'],
  'lib/engines/meta.ts': ["provider: 'meta'", 'codexHarnessCapabilities', 'metaTurnUsesMuseCode'],
  'lib/engines/local.ts': ['cortexContextMcpSpawnSpec(cortexContext)'],
  'lib/antigravity-cli-runner.ts': ['CORTEX_CONTEXT_MCP_NAME', 'cortexContextSpec'],
  'lib/grok-cli-runner.ts': ['CORTEX_CONTEXT_TABLE', 'cortexContextSpec'],
  'lib/kimi-cli-runner.ts': ["stdioMcpServer('cortex_context'"],
  'lib/engines/codex-app-server.ts': ['cortexContext: options.cortexContext ?? null', 'codexCortexContextMcpArgs'],
  'lib/meta-model-api/muse-code-turn.ts': ['cortexContextGuideOnlyMcpSpawnSpec', '[CORTEX_CONTEXT_MCP_NAME]'],
  'lib/cortex-skills/registry.ts': ['MUSE_SUBSCRIPTION_EXCLUDED_GUIDES', 'CortexContextBackend'],
  'app/api/session/new/route.ts': ['cortexSkillContextForSurface', 'cortexContext:', 'origin: capabilityOrigin', 'metaTurnUsesMuseCode()', 'contextBackend'],
  'app/api/session/[slug]/[sessionId]/route.ts': ['cortexSkillContextForSurface', 'cortexContext:', 'origin: capabilityOrigin', 'metaTurnUsesMuseCode(sessionId)', 'contextBackend'],
  'lib/voice/codex-realtime-session.ts': ['systemPrompt: context.systemPrompt', 'cortexContext: {'],
  'app/api/voice/realtime/start/route.ts': ['renderCortexVoiceCapabilityBrief'],
  'electron/copy-assets.mjs': ['cortex-app-development', 'builder-source-sync', 'voice-audio-controls', 'scripts/cortex-context-mcp/server.mjs'],
  'cortex-skills/local-llm/SKILL.md': ['local_llm_plan_install', 'local_llm_confirm_install'],
})) {
  const source = fs.readFileSync(path.join(process.cwd(), file), 'utf8');
  for (const anchor of anchors) {
    assert.ok(source.includes(anchor), `${file} is missing capability-context wiring anchor: ${anchor}`);
  }
}

const contextMcpSource = fs.readFileSync(path.join(process.cwd(), 'scripts/cortex-context-mcp/server.mjs'), 'utf8');
assert.match(contextMcpSource, /import \{ request as httpRequest \} from 'node:http'/,
  'the blocking question bridge uses Node HTTP rather than fetch headers timeout defaults');
assert.match(contextMcpSource, /postQuestionRequest\(/,
  'the question tool routes its wait through the dedicated native HTTP client');
assert.doesNotMatch(contextMcpSource, /await fetch\(`\$\{questionEndpoint\}\/api\/questions\/request/,
  'the blocking question bridge must not use global fetch');

const requestedPaths: string[] = [];
let questionRequest: unknown = null;
const fakeCortex = http.createServer((req, res) => {
  requestedPaths.push(req.url || '');
  if (req.method === 'POST' && req.url === '/api/questions/request') {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      questionRequest = JSON.parse(raw || '{}');
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ answers: { Color: ['Blue'] } }));
    });
    return;
  }
  if (req.url === '/api/cortex-skills/builder-browser?surface=builder') {
    res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8' });
    res.end('Builder browser guide from the trusted host.');
    return;
  }
  if (req.url === '/api/cortex-skills/builder-source-sync?surface=builder') {
    setTimeout(() => {
      res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8' });
      res.end('Slow guide from a busy host.');
    }, 5_000);
    return;
  }
  if (req.url === '/api/cortex-skills/builder-release?surface=builder') {
    res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8' });
    res.end('x'.repeat(70 * 1024));
    return;
  }
  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'not found' }));
});
await new Promise<void>((resolve) => fakeCortex.listen(0, '127.0.0.1', resolve));
const address = fakeCortex.address() as AddressInfo;
const origin = `http://127.0.0.1:${address.port}`;
const serverPath = path.join(process.cwd(), 'scripts', 'cortex-context-mcp', 'server.mjs');
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [serverPath],
  env: {
    ...process.env,
    CORTEX_CAPABILITY_ORIGIN: origin,
    CORTEX_CAPABILITY_SURFACE: 'builder',
    CORTEX_CAPABILITY_GUIDES: JSON.stringify([
      { name: 'builder-browser', description: 'Use the private Builder browser.' },
      { name: 'builder-release', description: 'Publish through Builder confirmation.' },
      { name: 'builder-source-sync', description: 'Sync Builder source.' },
    ]),
  } as Record<string, string>,
});
const client = new Client({ name: 'cortex-capability-context-verifier', version: '1.0.0' });

try {
  await client.connect(transport);
  const listedTools = await client.listTools();
  // The two read-only capability readers, plus the long-term memory tools that
  // now ride on the same server (see lib/memory).
  assert.deepEqual(
    listedTools.tools.map((tool) => tool.name).sort(),
    ['list_capabilities', 'memory_forget', 'memory_search', 'memory_write', 'read_capability'],
    'capability MCP must expose the two guide readers and the three memory tools',
  );
  for (const toolName of ['list_capabilities', 'read_capability']) {
    const tool = listedTools.tools.find((candidate) => candidate.name === toolName);
    assert.deepEqual(tool?.annotations, {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    }, `${toolName} must advertise its host-allowlisted read-only contract`);
  }

  const listResult = await client.callTool({ name: 'list_capabilities', arguments: {} });
  const listText = textOf(listResult.content);
  const listed = JSON.parse(listText) as { surface: string; capabilities: Array<{ name: string }> };
  assert.equal(listed.surface, 'builder');
  assert.deepEqual(listed.capabilities.map((guide) => guide.name), ['builder-browser', 'builder-release', 'builder-source-sync']);

  const guideResult = await client.callTool({
    name: 'read_capability',
    arguments: { name: 'builder-browser' },
  });
  assert.equal(textOf(guideResult.content), 'Builder browser guide from the trusted host.');
  assert.deepEqual(requestedPaths, ['/api/cortex-skills/builder-browser?surface=builder']);

  const oversizedResult = await client.callTool({
    name: 'read_capability',
    arguments: { name: 'builder-release' },
  });
  assert.equal(oversizedResult.isError, true);
  assert.match(textOf(oversizedResult.content), /exceeds the 65536-byte limit/);
  assert.deepEqual(requestedPaths, [
    '/api/cortex-skills/builder-browser?surface=builder',
    '/api/cortex-skills/builder-release?surface=builder',
  ]);

  // A real Codex turn refused to act because the host took over 4 s to serve a
  // guide while it was busy starting the turn. A slow host still answers.
  const slowResult = await client.callTool({ name: 'read_capability', arguments: { name: 'builder-source-sync' } });
  assert.equal(slowResult.isError, undefined, textOf(slowResult.content));
  assert.equal(textOf(slowResult.content), 'Slow guide from a busy host.');
  requestedPaths.pop();

  await assert.rejects(
    client.callTool({ name: 'read_capability', arguments: { name: '../../secret' } }),
    /Unknown or unavailable capability guide|Invalid arguments/i,
    'the reader must reject arbitrary paths and non-allowlisted guide names',
  );

  const spec = cortexContextMcpSpawnSpec({ origin, surface: 'builder' });
  assert.ok(spec, 'a loopback Builder context should produce a spawn spec');
  assert.equal(path.basename(spec.serverPath), 'launcher.mjs', 'cortex_context must use the restartable worker supervisor');
  assert.ok(fs.existsSync(path.join(process.cwd(), 'scripts', 'mcp-worker-supervisor.mjs')));
  assert.equal(JSON.parse(spec.env.CORTEX_CAPABILITY_GUIDES).some((guide: { name: string }) => guide.name === 'internal-browser'), false);
  const codexArgs = codexCortexContextMcpArgs(spec);
  assert.ok(codexArgs.some((arg) => arg.includes('mcp_servers.cortex_context.command')));
  assert.ok(codexArgs.some((arg) => arg.includes('CORTEX_CAPABILITY_SURFACE')));
  assert.equal(spec.env.CORTEX_QUESTION_TURN_ID, undefined, 'generic capability readers must not receive question routing');
  assert.equal(hasCortexContextQuestionRouting(spec), false, 'generic context specs cannot authorize a question bridge');
  assert.ok(!codexArgs.some((arg) => arg.includes('tool_timeout_sec')), 'generic capability readers keep the default MCP timeout');

  const cortexSpec = cortexContextMcpSpawnSpec({ origin, surface: 'cortex' });
  assert.ok(cortexSpec, 'a loopback Cortex context should produce a spawn spec');
  const cortexGuides = JSON.parse(cortexSpec.env.CORTEX_CAPABILITY_GUIDES) as Array<{ name: string }>;
  assert.ok(
    cortexGuides.some((guide) => guide.name === 'cortex-app-development'),
    'ordinary Cortex turns must advertise the compact App Store development guide',
  );
  assert.ok(
    cortexGuides.some((guide) => guide.name === 'voice-audio-controls'),
    'ordinary Cortex turns must advertise the compact realtime audio safety guide',
  );
  assert.ok(
    cortexGuides.some((guide) => guide.name === 'computer-use'),
    'ordinary Cortex turns must advertise the computer-use guide (Stage E R3a)',
  );

  const builderSpec = cortexContextMcpSpawnSpec({ origin, surface: 'builder' });
  assert.ok(builderSpec, 'a loopback Builder context should produce a spawn spec');
  const builderContextGuides = JSON.parse(builderSpec.env.CORTEX_CAPABILITY_GUIDES) as Array<{ name: string }>;
  assert.ok(
    builderContextGuides.some((guide) => guide.name === 'computer-use'),
    'Builder turns must also advertise the computer-use guide -- it is unconditional on both surfaces (Stage E R3a)',
  );

  // Assert the real registry's index line is present on both surfaces
  // without any other guide having been dropped by the new registration.
  const { listCortexSkillsForSurface, renderCortexSkillIndex } = await import('../lib/cortex-skills/registry');
  const knownCortexGuides = ['internal-browser', 'accountant', 'cortex-app-development', 'voice-audio-controls', 'memory', 'local-llm'];
  const knownBuilderGuides = ['accountant', 'action-macros', 'builder-release', 'builder-source-sync', 'cortex-builder', 'memory'];
  const realCortexNames = listCortexSkillsForSurface('cortex').map((skill) => skill.name);
  const realBuilderNames = listCortexSkillsForSurface('builder').map((skill) => skill.name);
  for (const name of [...knownCortexGuides, 'computer-use']) {
    assert.ok(realCortexNames.includes(name), `cortex surface must still list ${name}`);
  }
  assert.match(renderCortexSkillIndex(origin, 'cortex'), /^- local-llm —/m, 'cortex skill index must include the Local LLM guide');
  for (const name of [...knownBuilderGuides, 'computer-use']) {
    assert.ok(realBuilderNames.includes(name), `builder surface must still list ${name}`);
  }
  assert.match(renderCortexSkillIndex(origin, 'cortex'), /^- computer-use —/m, 'cortex skill index must include the computer-use line');
  assert.match(renderCortexSkillIndex(origin, 'builder'), /^- computer-use —/m, 'builder skill index must include the computer-use line');

  const questionSpec = cortexContextMcpSpawnSpec({ origin, surface: 'cortex', approvalTurnId: 'question-turn-1' });
  assert.ok(questionSpec, 'a typed Cortex turn should receive question routing');
  assert.equal(questionSpec.env.CORTEX_QUESTION_TURN_ID, 'question-turn-1');
  assert.equal(questionSpec.env.CORTEX_QUESTION_BASE_URL, origin);
  assert.equal(hasCortexContextQuestionRouting(questionSpec), true, 'only the matching route-scoped spec authorizes the question bridge');
  assert.ok(
    codexCortexContextMcpArgs(questionSpec).some((arg) => arg.includes(`tool_timeout_sec=${CORTEX_CONTEXT_QUESTION_TOOL_TIMEOUT_SEC}`)),
    'Codex must keep a blocking question tool alive beyond its default timeout',
  );

  const questionTransport = new StdioClientTransport({
    command: process.execPath,
    args: [serverPath],
    env: {
      ...process.env,
      CORTEX_CAPABILITY_ORIGIN: origin,
      CORTEX_CAPABILITY_SURFACE: 'cortex',
      CORTEX_CAPABILITY_GUIDES: '[]',
      CORTEX_QUESTION_TURN_ID: 'question-turn-1',
      CORTEX_QUESTION_BASE_URL: origin,
    } as Record<string, string>,
  });
  const questionClient = new Client({ name: 'cortex-question-context-verifier', version: '1.0.0' });
  try {
    await questionClient.connect(questionTransport);
    const questionTools = await questionClient.listTools();
    assert.ok(questionTools.tools.some((tool) => tool.name === 'ask_user_question'), 'question tool requires and receives turn-scoped routing');
    const questionResult = await questionClient.callTool({
      name: 'ask_user_question',
      arguments: {
        questions: [{
          header: 'Color',
          question: 'Choose a color',
          options: [{ label: 'Blue' }, { label: 'Green' }],
        }],
      },
    });
    assert.equal(textOf(questionResult.content), 'User answered: {"Color":["Blue"]}');
    assert.deepEqual(questionRequest, {
      turnId: 'question-turn-1',
      questions: [{
        header: 'Color',
        question: 'Choose a color',
        options: [{ label: 'Blue' }, { label: 'Green' }],
      }],
    });
  } finally {
    await questionClient.close().catch(() => {});
  }

  // A leased Codex session process routes by the thread/turn in each call's `_meta`.
  const lease = 'a'.repeat(64);
  const leasedSpec = cortexContextMcpSpawnSpec({ origin, surface: 'cortex', approvalTurnId: 'question-turn-2', questionLease: lease });
  assert.ok(leasedSpec);
  assert.equal(leasedSpec.env.CORTEX_QUESTION_LEASE, lease);
  assert.equal(leasedSpec.env.CORTEX_QUESTION_TURN_ID, undefined, 'a leased spec carries no turn id, so it is the same for every turn');
  assert.equal(hasCortexContextQuestionRouting(leasedSpec), true);
  const leasedTransport = new StdioClientTransport({
    command: process.execPath,
    args: [serverPath],
    env: { ...process.env, ...leasedSpec.env, CORTEX_CAPABILITY_GUIDES: '[]' } as Record<string, string>,
  });
  const leasedClient = new Client({ name: 'cortex-leased-question-verifier', version: '1.0.0' });
  try {
    await leasedClient.connect(leasedTransport);
    const question = { header: 'Color', question: 'Choose a color', options: [{ label: 'Blue' }, { label: 'Green' }] };
    questionRequest = null;
    const noMeta = await leasedClient.callTool({ name: 'ask_user_question', arguments: { questions: [question] } });
    // A Claude CLI's `_meta` names no turn: the lease goes alone and the host decides
    // (verify-claude-session-leases refuses a Codex lease sent this way).
    assert.equal(textOf(noMeta.content), 'User answered: {"Color":["Blue"]}');
    assert.deepEqual(questionRequest, { lease, questions: [question] });
    const leasedResult = await leasedClient.callTool({
      name: 'ask_user_question',
      arguments: { questions: [question] },
      _meta: { threadId: 'thread-1', 'x-codex-turn-metadata': { turn_id: 'provider-turn-1' } },
    });
    assert.equal(textOf(leasedResult.content), 'User answered: {"Color":["Blue"]}');
    assert.deepEqual(questionRequest, { lease, threadId: 'thread-1', providerTurnId: 'provider-turn-1', questions: [question] });
  } finally {
    await leasedClient.close().catch(() => {});
  }

  // Muse subscription backend: the guide-only profile exposes the two guide
  // readers and nothing else, even when question routing env is present.
  const guideOnlyTransport = new StdioClientTransport({
    command: process.execPath,
    args: [serverPath],
    env: {
      ...process.env,
      CORTEX_CAPABILITY_ORIGIN: origin,
      CORTEX_CAPABILITY_SURFACE: 'cortex',
      CORTEX_CAPABILITY_GUIDES: JSON.stringify([
        { name: 'builder-browser', description: 'Use the private Builder browser.' },
      ]),
      CORTEX_CONTEXT_GUIDE_ONLY: '1',
      CORTEX_QUESTION_TURN_ID: 'question-turn-9',
      CORTEX_QUESTION_BASE_URL: origin,
    } as Record<string, string>,
  });
  const guideOnlyClient = new Client({ name: 'cortex-guide-only-context-verifier', version: '1.0.0' });
  try {
    await guideOnlyClient.connect(guideOnlyTransport);
    const guideOnlyTools = await guideOnlyClient.listTools();
    assert.deepEqual(
      guideOnlyTools.tools.map((tool) => tool.name).sort(),
      ['list_capabilities', 'read_capability'],
      'guide-only cortex_context must expose the two guide readers and nothing else',
    );
    const guideOnlyList = await guideOnlyClient.callTool({ name: 'list_capabilities', arguments: {} });
    assert.match(textOf(guideOnlyList.content), /builder-browser/);
    await assert.rejects(
      guideOnlyClient.callTool({ name: 'memory_search', arguments: { query: 'x' } }),
      /guide-only|Unknown tool/i,
      'guide-only cortex_context must not serve memory tools',
    );
    await assert.rejects(
      guideOnlyClient.callTool({ name: 'ask_user_question', arguments: { questions: [] } }),
      /guide-only|Unknown tool/i,
      'guide-only cortex_context must not serve question routing',
    );
  } finally {
    await guideOnlyClient.close().catch(() => {});
  }

  // The guide-only spawn spec never carries question routing and drops guides
  // whose bodies instruct absent tools.
  const guideOnlySpec = cortexContextGuideOnlyMcpSpawnSpec({ origin, surface: 'cortex', approvalTurnId: 'question-turn-9' });
  assert.ok(guideOnlySpec, 'a loopback Muse context should produce a guide-only spawn spec');
  assert.equal(guideOnlySpec.env.CORTEX_CONTEXT_GUIDE_ONLY, '1');
  assert.equal(guideOnlySpec.env.CORTEX_QUESTION_TURN_ID, undefined, 'guide-only specs must not receive question routing');
  assert.equal(hasCortexContextQuestionRouting(guideOnlySpec), false);
  const guideOnlyGuides = JSON.parse(guideOnlySpec.env.CORTEX_CAPABILITY_GUIDES) as Array<{ name: string }>;
  assert.ok(guideOnlyGuides.length > 0, 'guide-only specs must still advertise guides');
  assert.ok(
    !guideOnlyGuides.some((guide) => guide.name === 'memory'),
    'guide-only specs must not advertise the memory guide (its body instructs absent memory tools)',
  );
  assert.ok(
    guideOnlyGuides.some((guide) => guide.name === 'internal-browser'),
    'guide-only specs must still advertise ordinary guides',
  );

  // The Muse capability core and index name only tools the backend has.
  const {
    cortexSkillContextForSurface,
    cortexSkillInlineForMessage,
    renderCortexSurfaceCore,
  } = await import('../lib/cortex-skills/registry');
  const museCore = renderCortexSurfaceCore('cortex', 'muse-subscription');
  assert.match(museCore, /has no capability_snapshot/, 'Muse core must disclose the absent capability_snapshot');
  assert.equal(
    (museCore.match(/capability_snapshot/g) || []).length, 1,
    'Muse core must name capability_snapshot only in its absent-inventory disclosure',
  );
  assert.doesNotMatch(museCore, /functions\.exec|store\/load/, 'Muse core must not name absent action-MCP tools');
  assert.match(museCore, /cortex_context guide reader/, 'Muse core must state the real inventory');
  const museBuilderCore = renderCortexSurfaceCore('builder', 'muse-subscription');
  assert.doesNotMatch(museBuilderCore, /open_builder/, 'Muse Builder core must not name the absent open_builder');
  const museIndex = renderCortexSkillIndex(origin, 'cortex', 'muse-subscription');
  assert.match(museIndex, /cortex_context\.read_capability/, 'Muse index still points at the attached reader');
  assert.doesNotMatch(museIndex, /^- memory —/m, 'Muse index must not advertise the memory guide');
  assert.doesNotMatch(museIndex, /From installed apps/, 'Muse index must not advertise unattached App MCP guides');
  assert.match(museIndex, /^- internal-browser —/m, 'Muse index must keep ordinary guides');
  const museTurnContext = cortexSkillContextForSurface('meta', origin, 'cortex', 'muse-subscription');
  assert.match(museTurnContext, /cortex_context guide reader/);
  const defaultTurnContext = cortexSkillContextForSurface('meta', origin, 'cortex');
  assert.match(defaultTurnContext, /capability_snapshot/, 'the default core keeps its action-MCP claims');
  assert.match(renderCortexSkillIndex(origin, 'cortex'), /^- memory —/m, 'the default index keeps the memory guide');
  assert.equal(
    cortexSkillInlineForMessage('/memory', origin, 'cortex', 'muse-subscription'),
    '',
    'Muse turns must not inline the excluded memory guide body',
  );
  assert.match(
    cortexSkillInlineForMessage('/memory', origin, 'cortex'),
    /memory_search/,
    'default turns still inline the invoked memory guide',
  );
  assert.equal(
    cortexSkillInlineForMessage('ask the council about this', origin, 'cortex', 'muse-subscription'),
    '',
    'Muse turns must not receive the council hint (its tools are absent)',
  );
  assert.match(
    cortexSkillInlineForMessage('ask the council about this', origin, 'cortex'),
    /council_run/,
    'default turns still receive the council hint',
  );
} finally {
  await client.close().catch(() => {});
  await new Promise<void>((resolve) => fakeCortex.close(() => resolve()));
}

console.log('cortex capability-context verification passed');

function textOf(content: unknown): string {
  if (!Array.isArray(content)) return '';
  return content.find((item) => item && typeof item === 'object' && item.type === 'text')?.text || '';
}
