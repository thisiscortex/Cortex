import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  normalizeCodexTranscriptLines,
  normalizeCodexTranscriptSource,
  type CodexParserMessage,
} from '../lib/session-transcripts/codex-parser';
import type { ChatMessage } from '../lib/types';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PARSER_PATH = path.join(ROOT, 'lib', 'session-transcripts', 'codex-parser.ts');

// The legacy reader can materialize MCP-UI HTML. Keep that real host write in
// a disposable state root before importing modules that capture STATE_DIR.
const HOST_STATE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-s05-a2-host-state-'));
const ORIGINAL_HOME = process.env.HOME;
const TEST_HOME = '/fixture/home/s05-a2';
process.env.CORTEX_PROJECT_DIR = HOST_STATE_DIR;
process.env.HOME = TEST_HOME;

const [{ createCodexRolloutReader, codexProjectForCwd }, { stripBrowserMemory }, { stripRealtimeDelegationWrapper }, { parseAttachments }, { attachChatChangeSummaries }, { chatMessageUsage }, { humanizeToolJsonText }, { parseUiResources }] = await Promise.all([
  import('../lib/engines/codex'),
  import('../lib/browser-memory'),
  import('../lib/injected-messages'),
  import('../lib/sessions'),
  import('../lib/chat-change-summary'),
  import('../lib/message-usage'),
  import('../lib/engines/codex-text'),
  import('../lib/mcp-ui'),
]);

function verifyImportBoundary(): void {
  const source = fs.readFileSync(PARSER_PATH, 'utf8');
  assert.doesNotMatch(source, /^\s*(?:import|export\s+.*\s+from)\b/m, 'the pure parser must not import runtime modules');
  assert.doesNotMatch(source, /\b(?:require|import)\s*\(/, 'the pure parser must not load modules dynamically');
  assert.doesNotMatch(source, /(?:from\s*|import\s*)['"][^'"]*(?:node:)?(?:fs|child_process|path|os|worker_threads)[^'"]*['"]/, 'the parser must not import process/file APIs');
  assert.doesNotMatch(source, /\b(?:fs|child_process|path|os|worker_threads)\s*\./, 'the parser must not call process/file APIs');
  assert.doesNotMatch(source, /lib\/paths|MCP_UI_CACHE_DIR|uiRefFromToolResult|claimCodexTurn|abandonTurn|settleUnfinishedTurn/, 'host/cache/lifecycle boundaries must stay outside the parser');
}

function event(type: string, payload: Record<string, unknown>, timestamp: string): string {
  return JSON.stringify({ type, timestamp, payload });
}

function verifyGolden(): void {
  const attachmentImage = { name: 'input.png', url: 'attachment://input.png' };
  const summary = {
    baselineId: 'baseline-1',
    scope: 'turn' as const,
    createdAt: '2026-09-15T00:00:00.000Z',
    repoRoot: '/repo',
    branch: 'main',
    head: 'abc123',
    summary: { files: 1, additions: 2, deletions: 1 },
    files: [{ path: 'src/app.ts', status: 'modified', additions: 2, deletions: 1 }],
  };
  const lines = [
    event('turn_context', { session_id: 'session-golden', cwd: '/repo', model: 'gpt-5-codex' }, '2026-09-15T00:00:00.001Z'),
    event('response_item', { role: 'user', content: '<environment_context>hidden</environment_context>' }, '2026-09-15T00:00:00.002Z'),
    event('response_item', {
      role: 'user',
      content: '# Files mentioned by the user:\n- input.png\n\n## My request:\nDescribe the attached image',
    }, '2026-09-15T00:00:00.003Z'),
    event('event_msg', { type: 'task_started', turn_id: 'turn-1' }, '2026-09-15T00:00:00.004Z'),
    event('event_msg', { type: 'agent_reasoning', turn_id: 'turn-1', text: 'Inspect the image' }, '2026-09-15T00:00:00.005Z'),
    event('response_item', {
      type: 'reasoning',
      turn_id: 'turn-1',
      summary: [{ text: 'Inspect the image' }],
    }, '2026-09-15T00:00:00.006Z'),
    event('response_item', {
      role: 'assistant',
      phase: 'commentary',
      model: 'gpt-5-codex',
      content: 'I am inspecting the image.',
    }, '2026-09-15T00:00:00.007Z'),
    event('response_item', {
      role: 'assistant',
      type: 'custom_tool_call',
      name: 'apply_patch',
      input: { path: 'src/app.ts', patch: '@@' },
      call_id: 'call-1',
    }, '2026-09-15T00:00:00.008Z'),
    event('event_msg', {
      type: 'token_count',
      info: {
        model_context_window: 128000,
        last_token_usage: { input_tokens: 100, cached_input_tokens: 20, output_tokens: 30, total_tokens: 130 },
        total_token_usage: { input_tokens: 100, cached_input_tokens: 20, output_tokens: 30, total_tokens: 130 },
      },
    }, '2026-09-15T00:00:00.009Z'),
    event('event_msg', {
      type: 'mcp_tool_call_end',
      result: { Ok: { content: [{ type: 'text', text: 'renderable' }] } },
    }, '2026-09-15T00:00:00.010Z'),
    event('response_item', {
      role: 'assistant',
      content: [{ type: 'output_image', url: 'https://example.test/result.png', name: 'result.png' }],
    }, '2026-09-15T00:00:00.011Z'),
    event('event_msg', { type: 'task_complete', turn_id: 'turn-1' }, '2026-09-15T00:00:00.012Z'),
    event('event_msg', { type: 'task_started', turn_id: 'turn-2' }, '2026-09-15T00:00:00.013Z'),
    event('event_msg', { type: 'agent_reasoning', turn_id: 'turn-2', text: 'Inspect the image' }, '2026-09-15T00:00:00.014Z'),
    event('event_msg', { type: 'task_complete', turn_id: 'turn-2' }, '2026-09-15T00:00:00.015Z'),
    '{not-json}',
  ];

  let titleCalls = 0;
  let attachmentCalls = 0;
  let mcpCalls = 0;
  const result = normalizeCodexTranscriptLines(lines, {
    now: () => '2026-09-15T00:00:00.000Z',
    titleResolver: (text) => {
      titleCalls += 1;
      assert.equal(text, 'Describe the attached image');
      return 'Golden attachment title';
    },
    parseAttachments: (text) => {
      attachmentCalls += 1;
      assert.equal(text, '# Files mentioned by the user:\n- input.png\n\n## My request:\nDescribe the attached image');
      return { text: 'Describe the attached image', images: [attachmentImage] };
    },
    projectResolver: (cwd) => ({ slug: `project:${cwd}`, label: 'Fixture project' }),
    defaultCwd: '/fallback-should-not-win',
    changeSummaryPolicy: (messages) => messages.map((message) => (
      message.role === 'assistant' && message.text === 'I am inspecting the image.'
        ? { ...message, changeSummary: summary }
        : message
    )),
    mcpUiResourceIntent: (entry) => {
      mcpCalls += 1;
      assert.equal((entry as { payload?: { type?: string } }).payload?.type, 'mcp_tool_call_end');
      return { handled: true, ui: { kind: 'html', uri: 'ui://fixture' } };
    },
    imageUrlResolver: (value) => value,
  });

  assert.equal(result.sessionId, 'session-golden');
  assert.equal(result.cwd, '/repo');
  assert.deepEqual(result.project, { slug: 'project:/repo', label: 'Fixture project' });
  assert.equal(result.derivedTitle, 'Golden attachment title');
  assert.equal(result.activeTurn, false);
  assert.deepEqual(result.openTurnIds, []);
  assert.deepEqual(result.contextUsage, { usedTokens: 130, limitTokens: 128000 });
  assert.equal(titleCalls, 1);
  assert.equal(attachmentCalls, 1);
  assert.equal(mcpCalls, 1);

  assert.equal(result.messages.length, 6, 'synthetic context and duplicate reasoning must be omitted');
  assert.deepEqual(result.messages.map((message) => [message.role, message.text, message.thinking]), [
    ['user', 'Describe the attached image', undefined],
    ['assistant', '', 'Inspect the image'],
    ['assistant', 'I am inspecting the image.', undefined],
    ['assistant', '', undefined],
    ['assistant', '', undefined],
    ['assistant', '', 'Inspect the image'],
  ]);

  const [user, reasoning, commentary, tool, finalImage, secondReasoning] = result.messages;
  assert.deepEqual(user.images, [attachmentImage]);
  assert.equal(reasoning.model, 'gpt-5-codex');
  assert.equal(commentary.phase, 'commentary');
  assert.deepEqual(commentary.changeSummary, summary);
  assert.deepEqual(tool.toolUses, [
    { name: 'apply_patch', input: { path: 'src/app.ts', patch: '@@' } },
    { name: 'apply_patch', input: { path: 'src/app.ts', patch: '@@' }, ui: { kind: 'html', uri: 'ui://fixture' } },
  ]);
  assert.equal(tool.usage?.tokens.input, 80);
  assert.equal(tool.usage?.tokens.cacheRead, 20);
  assert.equal(tool.usage?.tokens.output, 30);
  assert.deepEqual(finalImage.images, [{ name: 'result.png', url: 'https://example.test/result.png' }]);
  assert.equal(secondReasoning.thinking, 'Inspect the image');
}

function verifyDefaultResolversRemainPure(): void {
  const result = normalizeCodexTranscriptLines([
    JSON.stringify({ type: 'response_item', role: 'user', content: 'fallback cwd prompt' }),
  ], { defaultCwd: () => '/fallback', projectResolver: (cwd) => ({ slug: cwd, label: cwd }) });
  assert.equal(result.cwd, null, 'fallback cwd is for project resolution, not observed transcript cwd');
  assert.deepEqual(result.project, { slug: '/fallback', label: '/fallback' });
  assert.equal(result.derivedTitle, 'fallback cwd prompt');
}

function verifyNonGitToolChangeLineCounts(): void {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-non-git-change-summary-'));
  try {
    assert.equal(fs.existsSync(path.join(cwd, '.git')), false, 'fixture must not be a Git repository');
    const messages: ChatMessage[] = [
      { role: 'user', text: 'Edit files without Git' },
      {
        role: 'assistant',
        text: '',
        toolUses: [{
          name: 'apply_patch',
          input: `*** Begin Patch\n*** Add File: ${path.join(cwd, 'patch.ts')}\n+one\n+two\n*** End Patch`,
        }],
      },
      {
        role: 'assistant',
        text: '',
        toolUses: [{
          name: 'edit',
          input: {
            file_path: path.join(cwd, 'edit.ts'),
            old_string: 'old\nline\n',
            new_string: 'new\nlines\nhere\n',
          },
        }, {
          name: 'write',
          input: { file_path: path.join(cwd, 'write.ts'), content: 'a\nb\nc\n' },
        }],
      },
      { role: 'assistant', text: 'Done.' },
    ];

    const summarized = attachChatChangeSummaries(messages, { cwd });
    const summary = summarized.at(-1)?.changeSummary;
    assert.ok(summary, 'tool-derived changes must remain available without Git');
    assert.equal(summary.scope, 'chat');
    assert.deepEqual(summary.summary, { files: 3, additions: 8, deletions: 2 });
    assert.deepEqual(
      summary.files.map(({ path: filePath, status, additions, deletions }) => ({ filePath, status, additions, deletions })),
      [
        { filePath: 'edit.ts', status: 'M', additions: 3, deletions: 2 },
        { filePath: 'patch.ts', status: 'A', additions: 2, deletions: 0 },
        { filePath: 'write.ts', status: 'A', additions: 3, deletions: 0 },
      ],
    );
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
}

function verifyReiterableLineSource(): void {
  const lines = [
    event('turn_context', { session_id: 'streaming-fixture', cwd: '/streaming', model: 'fixture' }, '2026-09-15T00:03:00.001Z'),
    event('event_msg', { type: 'agent_reasoning', turn_id: 'stream-turn', text: 'event first' }, '2026-09-15T00:03:00.002Z'),
    event('response_item', { type: 'reasoning', turn_id: 'stream-turn', summary: [{ text: 'event first' }, { text: 'summary only' }] }, '2026-09-15T00:03:00.003Z'),
    event('response_item', { role: 'assistant', content: 'streaming parser reply' }, '2026-09-15T00:03:00.004Z'),
    '{partial',
  ];
  let passes = 0;
  const source = {
    lines: () => {
      passes += 1;
      return lines;
    },
  };
  assert.deepEqual(
    jsonVisible(normalizeCodexTranscriptSource(source)),
    jsonVisible(normalizeCodexTranscriptLines(lines)),
    'two-pass line source must preserve array API output',
  );
  assert.equal(passes, 2, 'line source must be read exactly once per parser pass');
}

function verifyHostHookCoverage(): void {
  const transformed: string[] = [];
  const lines = [
    event('response_item', { role: 'user', content: 'context raw' }, '2026-09-15T00:00:00.001Z'),
    event('response_item', { role: 'user', content: 'browser raw' }, '2026-09-15T00:00:00.002Z'),
    event('response_item', { role: 'user', content: 'whatsapp raw' }, '2026-09-15T00:00:00.003Z'),
    event('response_item', { role: 'user', content: 'delegation raw' }, '2026-09-15T00:00:00.004Z'),
    event('response_item', { role: 'assistant', content: 'assistant raw', model: 'hook-model' }, '2026-09-15T00:00:00.005Z'),
    event('event_msg', { type: 'token_count', info: { last_token_usage: { input_tokens: 4, output_tokens: 3, total_tokens: 7 } } }, '2026-09-15T00:00:00.006Z'),
    event('response_item', { role: 'assistant', content: [{ type: 'output_image', url: 'file:///tmp/hook.png', name: 'hook.png' }] }, '2026-09-15T00:00:00.007Z'),
  ];
  const result = normalizeCodexTranscriptLines(lines, {
    userTextTransform: (text) => {
      transformed.push(text);
      return text === 'context raw' ? null : text.replace(' raw', ' clean');
    },
    parseAttachments: (text) => ({ text, images: text === 'browser clean' ? [{ name: 'attached', url: 'attachment://hook' }] : undefined }),
    assistantTextTransform: (text) => text ? `human:${text}` : text,
    imageUrlResolver: (url) => `resolved:${url}`,
    usageResolver: (_usage, model) => ({
      model,
      tokens: { input: 4, output: 3, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheWrite: 0, total: 7 },
      costUsd: 0.01,
    }),
  });
  assert.deepEqual(transformed, ['context raw', 'browser raw', 'whatsapp raw', 'delegation raw']);
  assert.deepEqual(result.messages.slice(0, 3).map((message) => message.text), ['browser clean', 'whatsapp clean', 'delegation clean']);
  assert.deepEqual(result.messages[0]?.images, [{ name: 'attached', url: 'attachment://hook' }]);
  assert.equal(result.messages[3]?.text, 'human:assistant raw');
  assert.equal(result.messages[3]?.usage?.costUsd, 0.01);
  assert.equal(result.messages[3]?.usage?.model, 'hook-model');
  assert.deepEqual(result.messages[4]?.images, [{ name: 'hook.png', url: 'resolved:file:///tmp/hook.png' }]);
}

function verifyLegacyCoreParity(): void {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-parser-parity-'));
  const sessions = path.join(root, 'sessions');
  const sessionId = '11111111-1111-4111-8111-111111111111';
  const cwd = path.join(root, 'project');
  const lines = [
    event('turn_context', { session_id: sessionId, cwd, model: 'gpt-fixture-model' }, '2026-09-15T00:00:00.000Z'),
    event('response_item', { role: 'user', content: 'legacy parity prompt' }, '2026-09-15T00:00:01.000Z'),
    event('event_msg', { type: 'task_started', turn_id: 'turn-parity' }, '2026-09-15T00:00:02.000Z'),
    event('event_msg', { type: 'agent_reasoning', turn_id: 'turn-parity', text: 'reason once' }, '2026-09-15T00:00:03.000Z'),
    event('response_item', { type: 'reasoning', turn_id: 'turn-parity', summary: [{ text: 'reason once' }] }, '2026-09-15T00:00:04.000Z'),
    event('response_item', { role: 'assistant', phase: 'final_answer', content: 'legacy parity reply' }, '2026-09-15T00:00:05.000Z'),
    event('event_msg', { type: 'task_complete', turn_id: 'turn-parity' }, '2026-09-15T00:00:06.000Z'),
  ];
  try {
    fs.mkdirSync(sessions, { recursive: true });
    fs.writeFileSync(path.join(sessions, `rollout-2026-09-15-${sessionId}.jsonl`), `${lines.join('\n')}\n`);
    const legacy = createCodexRolloutReader(sessions).findRollout(sessionId);
    assert.ok(legacy, 'legacy rollout must parse the parity fixture');
    const pure = normalizeCodexTranscriptLines(lines);
    assert.equal(pure.sessionId, legacy.sessionId);
    assert.equal(pure.cwd, legacy.cwd);
    assert.equal(pure.derivedTitle, legacy.title);
    assert.equal(pure.activeTurn, legacy.activeTurn);
    assert.deepEqual(pure.openTurnIds, legacy.openTurnIds);
    assert.deepEqual(
      pure.messages.map(({ role, text, model, thinking, phase, timestamp }) => ({ role, text, model, thinking, phase, timestamp })),
      legacy.messages.map(({ role, text, model, thinking, phase, timestamp }) => ({ role, text, model, thinking, phase, timestamp })),
      'pure parser must match legacy order and core message facts before cutover',
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

interface FrozenLegacyProjection {
  sessionId: string;
  cwd: string | null;
  derivedTitle: string | null;
  messages: readonly unknown[];
  contextUsage: unknown;
  activeTurn: boolean;
  openTurnIds: readonly string[];
  project: { slug: string; label: string };
}

interface FrozenLegacyFixture {
  schemaVersion: number;
  fixture: string;
  fixtureSha256: string;
  legacyProjection: FrozenLegacyProjection;
}

const S05_A0_FIXTURE_NAME = 's05-a0-comprehensive.jsonl';
const S05_A0_EXPECTED_NAME = 's05-a0-comprehensive.expected.json';
const S05_A0_SESSION_ID = '22222222-2222-4222-8222-222222222222';
const S05_A0_EXPECTED_SHA256 = '6ac0a1d3e3c54aaee2c36206525aeb6b0ba25f0e57b67add4391e6b6085f6673';
const WHATSAPP_PROMPT_PREFIX =
  /^You are a friendly and helpful support assistant[\s\S]*?\n\nUser message:\n/;
const CODEX_CONTEXT_BLOCK =
  /^(?:<(environment_context|recommended_plugins|turn_aborted|jarvis_live_record)>[\s\S]*?<\/\1>|# AGENTS\.md instructions(?: for[^\r\n]*)?(?:\r?\n)+\s*<INSTRUCTIONS>[\s\S]*?<\/INSTRUCTIONS>)\s*/;

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function jsonVisible<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function legacyIsCodexInjectedContextMessage(text: string): boolean {
  let rest = text.trim();
  if (!CODEX_CONTEXT_BLOCK.test(rest)) return false;
  while (CODEX_CONTEXT_BLOCK.test(rest)) rest = rest.replace(CODEX_CONTEXT_BLOCK, '');
  return rest.trim() === '';
}

function stripWhatsappPreamble(text: string): string {
  return text.replace(WHATSAPP_PROMPT_PREFIX, '');
}

function legacyUserTextHook(text: string): string | null {
  // This is the same order as codex.ts: synthetic-context rejection first,
  // then the three host presentation strippers.
  if (legacyIsCodexInjectedContextMessage(text)) return null;
  return stripRealtimeDelegationWrapper(
    stripWhatsappPreamble(stripBrowserMemory(text)),
  );
}

function firstLine(text: string, max: number): string {
  const line = text.split('\n').find(Boolean) || text;
  return line.length > max ? `${line.slice(0, max)}...` : line;
}

function legacyTitleResolver(text: string, max: number): string {
  const trimmed = text.trimStart();
  if (/^#[ \t]*Files mentioned by the user:/.test(trimmed)) {
    const heading = /^##[ \t]*My request(?:[ \t]+for[^\n:]{1,40})?:[ \t]*$/m.exec(trimmed);
    if (heading) return firstLine(trimmed.slice(heading.index + heading[0].length).trim(), max);
  }
  return firstLine(text, max);
}

function legacyProxyLocalImageUrl(value: string): string {
  if (/^(?:https?:|data:|\/api\/)/i.test(value)) return value;
  let filePath = value;
  if (filePath.startsWith('file://')) filePath = decodeURIComponent(filePath.slice('file://'.length));
  if (/^(?:[A-Za-z]:[\\/]|\/)/.test(filePath)) {
    return `/api/local-file?path=${encodeURIComponent(filePath)}`;
  }
  return value;
}

function safeNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function legacyCodexUsageTokens(usage: Record<string, unknown>): {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
} | null {
  const inputTokens = safeNumber(usage.input_tokens);
  const outputTokens = safeNumber(usage.output_tokens);
  const totalTokens = safeNumber(usage.total_tokens);
  const cachedInputTokens = Math.min(inputTokens, safeNumber(usage.cached_input_tokens));
  if (inputTokens + outputTokens === 0 && totalTokens > 0) return null;
  return {
    input: inputTokens - cachedInputTokens,
    output: outputTokens,
    cacheRead: cachedInputTokens,
    cacheWrite5m: 0,
    cacheWrite1h: 0,
  };
}

function materializeMcpUiInMemory(content: unknown): { id: string; uri: string } | null {
  const resource = parseUiResources(content)[0];
  if (!resource) return null;
  return {
    id: sha256(Buffer.from(`${resource.uri}\n${resource.html}`, 'utf8')).slice(0, 32),
    uri: resource.uri,
  };
}

function legacyMcpUiIntent(entry: unknown): { handled: true; ui?: { id: string; uri: string } } {
  const record = entry && typeof entry === 'object' ? entry as Record<string, unknown> : {};
  const payload = record.payload && typeof record.payload === 'object'
    ? record.payload as Record<string, unknown>
    : record;
  const result = payload.result && typeof payload.result === 'object'
    ? payload.result as Record<string, unknown>
    : null;
  const ok = result?.Ok && typeof result.Ok === 'object' ? result.Ok as Record<string, unknown> : null;
  const ui = materializeMcpUiInMemory(ok?.content);
  return ui ? { handled: true, ui } : { handled: true };
}

function attachLegacyChangeSummaries(
  messages: readonly CodexParserMessage[],
  cwd: string | null,
): readonly CodexParserMessage[] {
  // attachChatChangeSummaries only inspects name/input/timestamps, so pass a
  // typed host-shaped copy and merge only the host-owned summary back. This
  // preserves the parser's id-free/UI-bearing presentation fields exactly.
  const hostMessages: ChatMessage[] = messages.map((message) => ({
    role: message.role,
    text: message.text,
    model: message.model,
    toolUses: message.toolUses?.map((tool) => ({ name: tool.name, input: tool.input })),
    images: message.images,
    changeSummary: message.changeSummary,
    usage: message.usage,
    thinking: message.thinking,
    phase: message.phase,
    timestamp: message.timestamp,
  }));
  const summarized = attachChatChangeSummaries(hostMessages, { cwd });
  return summarized.map((message, index) => ({
    ...messages[index],
    changeSummary: message.changeSummary,
  }));
}

function actualLegacyParserHooks() {
  return {
    userTextTransform: legacyUserTextHook,
    parseAttachments: (text: string) => parseAttachments(text),
    assistantTextTransform: (text: string) => humanizeToolJsonText(text),
    imageUrlResolver: (value: string) => legacyProxyLocalImageUrl(value),
    usageResolver: (usage: unknown, model: string) => {
      if (!usage || typeof usage !== 'object') return null;
      const tokens = legacyCodexUsageTokens(usage as Record<string, unknown>);
      return tokens ? chatMessageUsage(model, tokens) : null;
    },
    titleResolver: (text: string, max: number) => legacyTitleResolver(text, max),
    projectResolver: (cwd: string) => codexProjectForCwd(cwd),
    defaultCwd: () => os.homedir(),
    changeSummaryPolicy: (messages: readonly CodexParserMessage[], context: { effectiveCwd: string | null }) => (
      attachLegacyChangeSummaries(messages, context.effectiveCwd)
    ),
    mcpUiResourceIntent: legacyMcpUiIntent,
  };
}

function stableLegacyProjection(rollout: {
  sessionId: string;
  cwd: string | null;
  title: string | null;
  messages: readonly unknown[];
  contextUsage: unknown;
  activeTurn: boolean;
  openTurnIds: readonly string[];
  slug: string;
  label: string;
}): FrozenLegacyProjection {
  return jsonVisible({
    sessionId: rollout.sessionId,
    cwd: rollout.cwd,
    derivedTitle: rollout.title,
    messages: rollout.messages,
    contextUsage: rollout.contextUsage,
    activeTurn: rollout.activeTurn,
    openTurnIds: rollout.openTurnIds,
    project: { slug: rollout.slug, label: rollout.label },
  });
}

function readFrozenLegacyFixture(): {
  fixturePath: string;
  fixtureBytes: Buffer;
  expected: FrozenLegacyFixture;
} {
  const fixturePath = path.join(ROOT, 'scripts', 'fixtures', 'session-transcripts', S05_A0_FIXTURE_NAME);
  const expectedPath = path.join(ROOT, 'scripts', 'fixtures', 'session-transcripts', S05_A0_EXPECTED_NAME);
  const fixtureBytes = fs.readFileSync(fixturePath);
  const expectedBytes = fs.readFileSync(expectedPath);

  assert.equal(
    sha256(expectedBytes),
    S05_A0_EXPECTED_SHA256,
    'S05.A0 frozen legacy expected output changed; update the oracle intentionally and re-freeze its digest',
  );

  const expected = JSON.parse(expectedBytes.toString('utf8')) as FrozenLegacyFixture;
  assert.equal(expected.schemaVersion, 1, 'S05.A0 expected output schema must be version 1');
  assert.equal(expected.fixture, S05_A0_FIXTURE_NAME, 'S05.A0 expected output must name its fixture');
  assert.equal(sha256(fixtureBytes), expected.fixtureSha256, 'S05.A0 fixture bytes changed after the legacy output was frozen');
  return { fixturePath, fixtureBytes, expected };
}

function verifyFrozenLegacyFixture(): void {
  const { fixturePath, fixtureBytes, expected } = readFrozenLegacyFixture();
  const lines = fixtureBytes.toString('utf8').split(/\r?\n/);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-s05-a0-frozen-'));
  const sessions = path.join(root, 'sessions');
  const rolloutPath = path.join(sessions, `rollout-2026-09-15-${S05_A0_SESSION_ID}.jsonl`);

  try {
    fs.mkdirSync(sessions, { recursive: true });
    fs.copyFileSync(fixturePath, rolloutPath);

    // The legacy reader is an independent validation oracle. Its projection is
    // checked against the frozen JSON before the pure parser is compared.
    const legacy = createCodexRolloutReader(sessions, 'codex').findRollout(S05_A0_SESSION_ID);
    assert.ok(legacy, 'S05.A0 legacy reader must find the comprehensive fixture');
    assert.deepEqual(
      stableLegacyProjection(legacy),
      expected.legacyProjection,
      'the current legacy reader no longer reproduces the frozen S05.A0 output',
    );

    const mcpIntents: string[] = [];
    const parsed = normalizeCodexTranscriptLines(lines, {
      userTextTransform: legacyUserTextHook,
      parseAttachments: (text) => parseAttachments(text),
      projectResolver: (cwd) => {
        assert.equal(cwd, expected.legacyProjection.cwd, 'parser observed an unexpected fixture cwd');
        return expected.legacyProjection.project;
      },
      mcpUiResourceIntent: (entry) => {
        const payload = (entry as { payload?: { result?: { Ok?: unknown; Err?: unknown } } }).payload;
        if (payload?.result?.Ok !== undefined) mcpIntents.push('ok');
        else if (payload?.result?.Err !== undefined) mcpIntents.push('err');
        return { handled: true };
      },
    });

    assert.deepEqual(mcpIntents, ['ok', 'err'], 'parser must emit intent for successful and failed MCP lifecycle rows');
    assert.deepEqual(
      jsonVisible(parsed),
      expected.legacyProjection,
      'pure parser output differs from the frozen legacy output; do not update the oracle to hide a parity regression',
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

interface FrozenLegacyA1Case {
  fixtureName: string;
  expectedName: string;
  sessionId: string;
  expectedSha256: string;
  kind: 'tool' | 'hook';
}

const S05_A1_CASES: readonly FrozenLegacyA1Case[] = [
  {
    fixtureName: 's05-a1-tool-compat.jsonl',
    expectedName: 's05-a1-tool-compat.expected.json',
    sessionId: '33333333-3333-4333-8333-333333333333',
    expectedSha256: '83214a76cf5a36a6991bb91edb1e6bd44202aa04463927e2649716e20ce1906c',
    kind: 'tool',
  },
  {
    fixtureName: 's05-a1-hook-null.jsonl',
    expectedName: 's05-a1-hook-null.expected.json',
    sessionId: '44444444-4444-4444-8444-444444444444',
    expectedSha256: 'f69ea0a1158cec88c50b3d5ab2eb6bfa1d1c0859c2bcf80da0fb02b81095e132',
    kind: 'hook',
  },
];

function verifyFrozenLegacyA1Fixtures(): void {
  for (const fixtureCase of S05_A1_CASES) {
    const fixturePath = path.join(ROOT, 'scripts', 'fixtures', 'session-transcripts', fixtureCase.fixtureName);
    const expectedPath = path.join(ROOT, 'scripts', 'fixtures', 'session-transcripts', fixtureCase.expectedName);
    const fixtureBytes = fs.readFileSync(fixturePath);
    const expectedBytes = fs.readFileSync(expectedPath);
    assert.equal(
      sha256(expectedBytes),
      fixtureCase.expectedSha256,
      `${fixtureCase.fixtureName} frozen legacy expected output changed; update its oracle intentionally and re-freeze its digest`,
    );
    const expected = JSON.parse(expectedBytes.toString('utf8')) as FrozenLegacyFixture;
    // Only a missing cwd uses host-owned HOME fallback. Its frozen transcript
    // remains fixed; the expected fallback project must match this machine.
    if (fixtureCase.fixtureName === 's05-a2-missing-cwd.jsonl') expected.legacyProjection.project = codexProjectForCwd(os.homedir());
    assert.equal(expected.schemaVersion, 1, `${fixtureCase.fixtureName} expected output schema must be version 1`);
    assert.equal(expected.fixture, fixtureCase.fixtureName, `${fixtureCase.fixtureName} expected output must name its fixture`);
    assert.equal(sha256(fixtureBytes), expected.fixtureSha256, `${fixtureCase.fixtureName} bytes changed after the legacy output was frozen`);
    const lines = fixtureBytes.toString('utf8').split(/\r?\n/);
    const root = fs.mkdtempSync(path.join(os.tmpdir(), `cortex-s05-a1-${fixtureCase.kind}-`));
    const sessions = path.join(root, 'sessions');
    const rolloutPath = path.join(sessions, `rollout-2026-09-15-${fixtureCase.sessionId}.jsonl`);

    try {
      fs.mkdirSync(sessions, { recursive: true });
      fs.copyFileSync(fixturePath, rolloutPath);

      // Freeze-check the independent legacy reader before invoking the pure
      // parser, so a shared implementation cannot make the oracle self-fulfilling.
      const legacy = createCodexRolloutReader(sessions, 'codex').findRollout(fixtureCase.sessionId);
      assert.ok(legacy, `${fixtureCase.fixtureName} legacy reader must find the fixture`);
      assert.deepEqual(
        stableLegacyProjection(legacy),
        expected.legacyProjection,
        `${fixtureCase.fixtureName} current legacy reader no longer reproduces its frozen output`,
      );

      const projectResolver = (cwd: string) => {
        assert.equal(cwd, expected.legacyProjection.cwd, `${fixtureCase.fixtureName} parser observed an unexpected cwd`);
        return expected.legacyProjection.project;
      };
      const parsed = normalizeCodexTranscriptLines(lines, { projectResolver });
      assert.deepEqual(
        jsonVisible(parsed),
        expected.legacyProjection,
        `${fixtureCase.fixtureName} pure parser differs from the frozen legacy output`,
      );

      if (fixtureCase.kind === 'tool') {
        const toolMessages = parsed.messages.filter((message) => message.toolUses?.length);
        assert.equal(toolMessages.length, 2, 'B01 should retain both legacy tool message rows');
        assert.equal(toolMessages[0]?.toolUses?.length, 2, 'B01 should preserve item===payload duplicate extraction');
        assert.equal(toolMessages[1]?.toolUses?.length, 1, 'B01 should dedupe same timestamp/name/input despite differing call IDs');
        assert.ok(toolMessages.every((message) => message.toolUses?.every((tool) => !('id' in tool))), 'legacy-compatible tools must not expose call IDs');
      } else {
        let titleCalls = 0;
        let usageCalls = 0;
        const nullHookParsed = normalizeCodexTranscriptLines(lines, {
          projectResolver,
          titleResolver: () => {
            titleCalls += 1;
            return null;
          },
          usageResolver: () => {
            usageCalls += 1;
            return null;
          },
        });
        assert.equal(titleCalls, 1, 'B02 title hook must be called once');
        assert.equal(usageCalls, 1, 'B02 usage hook must be called once');
        assert.equal(nullHookParsed.derivedTitle, null, 'B02 explicit null title must not fall back');
        assert.equal(nullHookParsed.messages[1]?.usage, undefined, 'B02 explicit null usage must not fall back');
      }
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
}

interface FrozenLegacyA2Case {
  fixtureName: string;
  expectedName: string;
  sessionId: string;
  expectedSha256: string;
}

const S05_A2_CASES: readonly FrozenLegacyA2Case[] = [
  {
    fixtureName: 's05-a2-host-policies.jsonl',
    expectedName: 's05-a2-host-policies.expected.json',
    sessionId: '55555555-5555-4555-8555-555555555555',
    expectedSha256: '10ff8085fce23d9de4b207ceedf71ca16ed905442afaf265270d7a7758bfbc42',
  },
  {
    fixtureName: 's05-a2-missing-cwd.jsonl',
    expectedName: 's05-a2-missing-cwd.expected.json',
    sessionId: '66666666-6666-4666-8666-666666666666',
    expectedSha256: 'e719886cb5a3a23940afa1ca104c49ed2f1a45e7c29167e8da2496d36c2233bb',
  },
];

function verifyFrozenLegacyA2Fixtures(): void {
  for (const fixtureCase of S05_A2_CASES) {
    const fixturePath = path.join(ROOT, 'scripts', 'fixtures', 'session-transcripts', fixtureCase.fixtureName);
    const expectedPath = path.join(ROOT, 'scripts', 'fixtures', 'session-transcripts', fixtureCase.expectedName);
    const fixtureBytes = fs.readFileSync(fixturePath);
    const expectedBytes = fs.readFileSync(expectedPath);
    assert.notEqual(fixtureCase.expectedSha256, 'TO_BE_FILLED_AFTER_FREEZE', `${fixtureCase.fixtureName} must have a frozen expected-output digest`);
    assert.equal(
      sha256(expectedBytes),
      fixtureCase.expectedSha256,
      `${fixtureCase.fixtureName} frozen legacy expected output changed; update its oracle intentionally and re-freeze its digest`,
    );
    const expected = JSON.parse(expectedBytes.toString('utf8')) as FrozenLegacyFixture;
    // Only a missing cwd uses host-owned HOME fallback. Its frozen transcript
    // remains fixed; the expected fallback project must match this machine.
    if (fixtureCase.fixtureName === 's05-a2-missing-cwd.jsonl') expected.legacyProjection.project = codexProjectForCwd(os.homedir());
    assert.equal(expected.schemaVersion, 1, `${fixtureCase.fixtureName} expected output schema must be version 1`);
    assert.equal(expected.fixture, fixtureCase.fixtureName, `${fixtureCase.fixtureName} expected output must name its fixture`);
    assert.equal(sha256(fixtureBytes), expected.fixtureSha256, `${fixtureCase.fixtureName} bytes changed after the legacy output was frozen`);
    const lines = fixtureBytes.toString('utf8').split(/\r?\n/);
    const root = fs.mkdtempSync(path.join(os.tmpdir(), `cortex-s05-a2-${fixtureCase.sessionId.slice(0, 4)}-`));
    const sessions = path.join(root, 'sessions');
    const rolloutPath = path.join(sessions, `rollout-2026-09-15-${fixtureCase.sessionId}.jsonl`);

    try {
      fs.mkdirSync(sessions, { recursive: true });
      fs.copyFileSync(fixturePath, rolloutPath);

      // The real legacy reader is the oracle. It runs first and its complete
      // projection must match the frozen file before the pure parser runs.
      const legacy = createCodexRolloutReader(sessions, 'codex').findRollout(fixtureCase.sessionId);
      assert.ok(legacy, `${fixtureCase.fixtureName} legacy reader must find the fixture`);
      const legacyProjection = stableLegacyProjection(legacy);
      assert.deepEqual(
        legacyProjection,
        expected.legacyProjection,
        `${fixtureCase.fixtureName} current legacy reader no longer reproduces its frozen output`,
      );

      const parsed = normalizeCodexTranscriptLines(lines, actualLegacyParserHooks());
      assert.deepEqual(
        jsonVisible(parsed),
        expected.legacyProjection,
        `${fixtureCase.fixtureName} pure parser differs from the frozen legacy output`,
      );
      assert.deepEqual(
        jsonVisible(parsed),
        legacyProjection,
        `${fixtureCase.fixtureName} pure parser differs from the current legacy reader`,
      );

      if (fixtureCase.fixtureName === 's05-a2-host-policies.jsonl') {
        const user = parsed.messages.find((message) => message.role === 'user');
        assert.equal(user?.text, '# Files mentioned by the user:\n- original-fixture.png\n\n## My request for Codex:\nUse the attached fixture to verify host policies');
        assert.equal(parsed.derivedTitle, 'Use the attached fixture to verify host policies');
        assert.ok(parsed.messages.some((message) => message.text === 'Humanized fixture reply'));
        assert.ok(parsed.messages.some((message) => message.text.includes('instead of using the tool protocol')));
        assert.ok(parsed.messages.some((message) => message.changeSummary?.files.some((file) => file.path === 'src/fixture.ts')));
        const uiTools = parsed.messages.flatMap((message) => message.toolUses || []).filter((tool) => tool.ui);
        assert.equal(uiTools.length, 1, 'MCP-UI first-resource semantics must attach one materialized ref');
        assert.equal((uiTools[0]?.ui as { uri?: string } | undefined)?.uri, 'ui://s05-a2/first');
        assert.equal(parsed.messages.filter((message) => message.usage).length, 1);
        assert.equal(parsed.messages.find((message) => message.usage)?.usage?.costUsd, 0.000496875);
      } else {
        assert.equal(parsed.cwd, null, 'missing-cwd fixture must keep observed cwd null');
        assert.deepEqual(parsed.project, codexProjectForCwd(os.homedir()), 'missing-cwd project fallback must use the host home');
      }
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
}


function verifyExplicitUnknownModelBoundary(): void {
  const stamp = '2026-09-28T00:00:00.000Z';
  const parsed = normalizeCodexTranscriptLines([
    event('response_item', { role: 'assistant', model: 'known-model-a', content: 'Known A' }, stamp),
    event('response_item', { role: 'user', cortex_model_unknown: true, content: 'Unattributed turn' }, stamp),
    event('response_item', { type: 'reasoning', cortex_model_unknown: true, summary: [{ text: 'Unknown reasoning model' }] }, stamp),
    event('response_item', { role: 'assistant', cortex_model_unknown: true, content: 'Unknown answer model' }, stamp),
    event('event_msg', { type: 'token_count', info: { last_token_usage: { input_tokens: 2, output_tokens: 1, total_tokens: 3 } } }, stamp),
    event('response_item', { role: 'assistant', model: 'known-model-b', content: 'Known B' }, stamp),
    event('response_item', { role: 'assistant', content: 'Ordinary inherited model' }, stamp),
  ]);
  assert.equal(parsed.messages.find((message) => message.text === 'Known A')?.model, 'known-model-a');
  assert.equal(parsed.messages.find((message) => message.thinking === 'Unknown reasoning model')?.model, undefined);
  const unknown = parsed.messages.find((message) => message.text === 'Unknown answer model');
  assert.equal(unknown?.model, undefined, 'explicit unknown clears prior model before usage backfill');
  assert.notEqual(unknown?.usage?.model, 'known-model-a');
  assert.equal(parsed.messages.find((message) => message.text === 'Known B')?.model, 'known-model-b');
  assert.equal(parsed.messages.find((message) => message.text === 'Ordinary inherited model')?.model, 'known-model-b', 'unmarked Codex records retain their existing inheritance');
}

verifyImportBoundary();
verifyGolden();
verifyExplicitUnknownModelBoundary();
verifyDefaultResolversRemainPure();
verifyNonGitToolChangeLineCounts();
verifyReiterableLineSource();
verifyHostHookCoverage();
verifyLegacyCoreParity();
verifyFrozenLegacyFixture();
verifyFrozenLegacyA1Fixtures();
verifyFrozenLegacyA2Fixtures();
fs.rmSync(HOST_STATE_DIR, { recursive: true, force: true });
if (ORIGINAL_HOME === undefined) delete process.env.HOME;
else process.env.HOME = ORIGINAL_HOME;
console.log('Codex transcript parser golden/import-boundary verification passed.');
