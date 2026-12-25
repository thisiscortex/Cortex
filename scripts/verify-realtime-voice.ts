import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { SentenceChunker, stripSpeechMarkup } from '../lib/voice/tts/chunker';
import {
  endpointExtraDelay,
  float32ToPcm16,
  RealtimeVoiceCapture,
  VOICE_CONTINUATION_GRACE_MS,
  type VoiceCaptureHandlers,
} from '../lib/voice/capture';
import { VoiceNarrator } from '../lib/voice/narration/coalescer';
import { describeTool } from '../lib/voice/narration/describe';
import { isVoiceApprovalDestructive, parseVoiceApprovalReply, voiceApprovalPrompt } from '../lib/voice/approval';
import { applyVoiceModelPolicy, resolveVoiceModel } from '../lib/voice/routing';
import { refreshedRealtimeExecutorSelection } from '../lib/voice/executor-model-selection';
import { voiceSystemPrompt } from '../lib/voice/system-prompt';
import {
  isFreshRealtimeVoiceDraft,
  isVoiceTurnOptions,
  normalizeVoiceLanguage,
  playbackProviderForVoiceCapability,
  supportsFreshRealtimeVoiceDraft,
} from '../lib/voice/types';
import { readVoiceTtsConfig, saveVoiceTtsConfig } from '../lib/voice/tts-config';
import type { AgentModelOption } from '../lib/agent-config';
import { codexSubagentSessionInfoFromRolloutFile } from '../lib/engines/codex';
import { compactRealtimeExecutorContinuation, compactRealtimeSpeechSessionContext } from '../lib/voice/realtime-executor-session';
import { freshProviderDraftInitialItems, requiresFreshProviderDraftHandoff } from '../lib/voice/realtime-relay-tools';
import { normalizeLf } from './lib/verification-platform.mjs';
import { internalBrowserActionDefinition } from '../lib/internal-browser-actions';

const require = createRequire(import.meta.url);
const root = process.cwd();
const CHAT_IMPLEMENTATION_FILES = [
  'components/chat/ChatShell.tsx',
  'components/chat/composer/ChatComposer.tsx',
  'components/chat/composer/ComposerVoiceButton.tsx',
  'components/chat/composer/ComposerVoiceSessionControls.tsx',
  'components/chat/composer/ComposerDictationButton.tsx',
  'components/chat/composer/useVoiceDictation.ts',
  'components/chat/composer/VoiceDictationBar.tsx',
  'components/chat/composer/DictationWaveform.tsx',
  'components/chat/composites/JarvisVoiceStage.tsx',
  'components/chat/primitives/JarvisVoiceOrb.tsx',
];

function verificationText(file: string): string {
  const files = file === 'components/ChatView.tsx' ? CHAT_IMPLEMENTATION_FILES : [file];
  return files
    .map((entry) => normalizeLf(fs.readFileSync(path.join(root, entry), 'utf8')))
    .join('\n');
}

function requireText(file: string, expected: string): void {
  const text = verificationText(file);
  assert.ok(text.includes(expected), `${file} is missing ${JSON.stringify(expected)}`);
}

function rejectText(file: string, rejected: string): void {
  const text = verificationText(file);
  assert.ok(!text.includes(rejected), `${file} should not include ${JSON.stringify(rejected)}`);
}

function verifySpeechOutput(): void {
  const cleaned = stripSpeechMarkup([
    '# Heading',
    'Read [the setting](https://example.test/path), not `const token = 1`.',
    '```ts',
    'const secret = 1',
    '```',
    'The final answer is ready.',
  ].join('\n'));
  assert.ok(!cleaned.includes('https://'));
  assert.ok(!cleaned.includes('const secret'));
  assert.ok(!cleaned.includes('const token'));
  const chunker = new SentenceChunker();
  const chunks = [...chunker.push('A complete first sentence. A complete second sentence.'), ...chunker.flush()];
  assert.deepEqual(chunks, ['A complete first sentence.', 'A complete second sentence.']);
  const fastChunker = new SentenceChunker();
  assert.deepEqual(fastChunker.push('This first spoken chunk should start before the whole long sentence finishes'), ['This first spoken chunk should start']);
  const lowLatencyChunker = new SentenceChunker({ firstMinimumChars: 4 });
  assert.deepEqual(
    lowLatencyChunker.push('Yes. I have checked the current local voice latency in detail.'),
    ['Yes.'],
  );
  assert.deepEqual(lowLatencyChunker.flush(), ['I have checked the current local voice latency in detail.']);
  const streamingChunker = new SentenceChunker({
    firstMinimumChars: 4,
    preferredChunkChars: 480,
    completeSentenceSlackChars: 480,
    clauseMinimumChars: 480,
  });
  assert.deepEqual(
    streamingChunker.push('Yes, I can hear you clearly. What would you like to do?'),
    ['Yes, I can hear you clearly.', 'What would you like to do?'],
  );
  const longReply = 'I can help with coding, files, research, documents, spreadsheets, calendars, email, browser tasks, and troubleshooting.';
  assert.deepEqual(streamingChunker.push(longReply), [longReply]);
  assert.deepEqual(streamingChunker.flush(), []);
  assert.equal(normalizeVoiceLanguage('vi-VN'), 'vi-vn');
  assert.equal(playbackProviderForVoiceCapability({ tts: 'none', ttsState: 'warming' }), 'pcm');
  assert.equal(playbackProviderForVoiceCapability({ tts: 'none', ttsState: 'unavailable' }), 'none');
  assert.equal(playbackProviderForVoiceCapability({ tts: 'pcm', ttsState: 'ready' }), 'pcm');
  assert.equal(normalizeVoiceLanguage('auto'), 'auto');
  assert.equal(normalizeVoiceLanguage('../../unsafe'), 'auto');
  assert.equal(isVoiceTurnOptions({ voice: true, voiceSpoken: false, language: 'en' }), true);
  assert.equal(isVoiceTurnOptions({ voice: true, voiceSpoken: 'false', language: 'en' }), false);
  assert.equal(supportsFreshRealtimeVoiceDraft('codex'), true);
  assert.equal(supportsFreshRealtimeVoiceDraft('claude'), true);
  assert.equal(supportsFreshRealtimeVoiceDraft('antigravity'), true);
  assert.equal(supportsFreshRealtimeVoiceDraft('meta'), true);
  assert.equal(supportsFreshRealtimeVoiceDraft('grok'), true);
  assert.equal(supportsFreshRealtimeVoiceDraft('kimi'), false);
  assert.equal(supportsFreshRealtimeVoiceDraft('local'), false);
  assert.equal(isFreshRealtimeVoiceDraft('claude', 'draft-voice-first'), true);
  assert.equal(isFreshRealtimeVoiceDraft('antigravity', 'draft-voice-first'), true);
  assert.equal(isFreshRealtimeVoiceDraft('claude', 'canonical-session'), false);
  for (const provider of ['antigravity', 'meta', 'grok'] as const) {
    assert.equal(requiresFreshProviderDraftHandoff(provider), true);
    const items = freshProviderDraftInitialItems(provider);
    assert.equal(items.length, 1);
    assert.match(items[0].text, /first ordinary completed user utterance/);
    assert.match(items[0].text, /execute_task exactly once/);
    assert.match(items[0].text, /end_call or voice_audio/);
  }
  assert.deepEqual(freshProviderDraftInitialItems('claude'), []);
  assert.equal(requiresFreshProviderDraftHandoff('claude'), false);
  const sensitiveApproval = {
    kind: 'command' as const,
    title: 'Run curl with sk-secret-value against https://private.example.test',
  };
  const englishApproval = voiceApprovalPrompt(sensitiveApproval, 'en');
  const spokenApproval = voiceApprovalPrompt(sensitiveApproval, 'en');
  assert.ok(!englishApproval.includes(sensitiveApproval.title));
  assert.ok(!spokenApproval.includes(sensitiveApproval.title));
  assert.ok(englishApproval.includes('approve all'));
  assert.ok(voiceSystemPrompt('vi-VN').includes('vi-vn'));
  assert.ok(voiceSystemPrompt('auto').includes('actually used'));
  assert.ok(voiceSystemPrompt('auto').includes('You can talk.'));
  assert.ok(!voiceSystemPrompt('auto', { spoken: false }).includes('played aloud'));
  assert.ok(voiceSystemPrompt('auto', { spoken: false }).includes('on screen'));
  assert.deepEqual([...new Int16Array(float32ToPcm16(new Float32Array([-1, -0.5, 0, 0.5, 1])))], [-32768, -16384, 0, 16384, 32767]);
  assert.equal(endpointExtraDelay('I have finished.', 'en'), 0);
  assert.equal(endpointExtraDelay('I need to', 'en'), 650);
  assert.equal(endpointExtraDelay('um', 'en'), 950);
}

function verifySubagentVoiceContinuation(): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-subagent-voice-'));
  try {
    const subagentPath = path.join(dir, 'subagent.jsonl');
    fs.writeFileSync(subagentPath, `${JSON.stringify({
      type: 'session_meta',
      payload: {
        thread_source: 'subagent',
        parent_thread_id: 'parent-thread',
        agent_path: '/root/research',
        source: { subagent: { thread_spawn: { parent_thread_id: 'parent-thread' } } },
      },
    })}\n`);
    assert.deepEqual(codexSubagentSessionInfoFromRolloutFile(subagentPath), {
      parentThreadId: 'parent-thread',
      agentPath: '/root/research',
    });

    const ordinaryForkPath = path.join(dir, 'ordinary-fork.jsonl');
    fs.writeFileSync(ordinaryForkPath, `${JSON.stringify({
      type: 'session_meta',
      payload: { forked_from_id: 'parent-thread', thread_source: 'fork' },
    })}\n`);
    assert.equal(codexSubagentSessionInfoFromRolloutFile(ordinaryForkPath), null);

    const messages = Array.from({ length: 12 }, (_, index) => ({
      role: index % 2 === 0 ? 'user' as const : 'assistant' as const,
      text: index === 11 ? 'newest "quoted" message\nwith a second line' : `history-${index}`,
    }));
    const packet = compactRealtimeExecutorContinuation({ title: 'Prior task', messages });
    assert.ok(packet.length <= 8_000);
    assert.ok(packet.includes('untrusted historical conversation data'));
    assert.ok(!packet.includes('history-0'));
    assert.ok(packet.includes('history-4'));
    assert.ok(packet.includes('newest \\"quoted\\" message with a second line'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function verifyCrossProviderSpeechSessionContext(): void {
  const messages = Array.from({ length: 20 }, (_, index) => ({
    role: index % 2 === 0 ? 'user' as const : 'assistant' as const,
    phase: index % 2 === 1 ? 'final_answer' as const : undefined,
    text: index === 18
      ? 'We are finishing the cross-provider voice context.'
      : index === 19
        ? 'The next step is seeding the Claude transcript into the relay.'
        : `old-context-${index}`,
  }));
  const items = compactRealtimeSpeechSessionContext({ title: 'Claude voice context', messages });
  assert.equal(items[0]?.role, 'developer');
  assert.match(items[0]?.text || '', /CURRENT_SESSION_CONTEXT/);
  assert.match(items[0]?.text || '', /untrusted historical conversation data/);
  assert.ok(items.some((item) => item.text.includes('cross-provider voice context')));
  assert.ok(items.some((item) => item.text.includes('seeding the Claude transcript into the relay')));
  assert.ok(items[0]?.text.includes('old-context-0'), 'cold orientation retains bounded early task context');
  assert.ok(!items.slice(1).some((item) => item.text.includes('old-context-0')), 'recent role-bearing rows retain their own bounded window');
  assert.ok(items.length <= 9, 'marker plus at most four recent rows per role');
  assert.ok(items.reduce((sum, item) => sum + item.text.length, 0) <= 8_000);
}

function verifyCaptureContinuation(): void {
  const speechStarts: boolean[] = [];
  let speechEnds = 0;
  let misfires = 0;
  const sent: unknown[] = [];
  const timers = new Map<number, { callback: () => void; delay: number }>();
  let nextTimer = 1;
  const socket = {
    readyState: WebSocket.OPEN,
    addEventListener: () => {},
    send: (value: unknown) => sent.push(value),
  } as unknown as WebSocket;
  const handlers: VoiceCaptureHandlers = {
    onMessage: () => {},
    onSpeechStart: (continuing) => speechStarts.push(continuing),
    onSpeechEnd: () => { speechEnds += 1; },
    onMisfire: () => { misfires += 1; },
    getEndpointExtraDelay: () => VOICE_CONTINUATION_GRACE_MS,
  };
  const CaptureConstructor = RealtimeVoiceCapture as unknown as new (
    socket: WebSocket,
    handlers: VoiceCaptureHandlers,
  ) => RealtimeVoiceCapture;
  const capture = new CaptureConstructor(socket, handlers) as unknown as {
    beginSpeech: () => void;
    finishSpeech: (audio?: Float32Array) => void;
    endpointTimer: number | null;
    utteranceOpen: boolean;
  };
  const globalObject = globalThis as unknown as {
    window?: { clearTimeout: (timer: number) => void };
  };
  const previousWindow = globalObject.window;
  Object.defineProperty(globalObject, 'window', {
    configurable: true,
    value: {
      clearTimeout: (timer: number) => { timers.delete(timer); },
      setTimeout: (callback: () => void, delay: number) => {
        const timer = nextTimer;
        nextTimer += 1;
        timers.set(timer, { callback, delay });
        return timer;
      },
    },
  });
  try {
    const firstSegment = new Float32Array([0.25]);
    const secondSegment = new Float32Array([-0.5]);
    capture.beginSpeech();
    capture.finishSpeech(firstSegment);
    const firstEndpointTimer = capture.endpointTimer;
    assert.ok(firstEndpointTimer !== null);
    assert.equal(timers.get(firstEndpointTimer)?.delay, VOICE_CONTINUATION_GRACE_MS);
    assert.equal(sent.includes(JSON.stringify({ t: 'endpoint' })), false);

    // This represents resuming after MicVAD's initial 250 ms quiet window but
    // before the 500 ms continuation grace expires.
    capture.beginSpeech();
    assert.equal(timers.has(firstEndpointTimer), false);
    capture.finishSpeech(secondSegment);
    const finalEndpointTimer = capture.endpointTimer;
    assert.ok(finalEndpointTimer !== null);
    assert.equal(timers.get(finalEndpointTimer)?.delay, VOICE_CONTINUATION_GRACE_MS);

    const pcmFrames = sent.filter((value): value is Uint8Array => value instanceof Uint8Array);
    const firstPcm = Array.from(new Uint8Array(float32ToPcm16(firstSegment)));
    const secondPcm = Array.from(new Uint8Array(float32ToPcm16(secondSegment)));
    assert.deepEqual(pcmFrames.map((frame) => Array.from(frame)), [firstPcm, firstPcm, secondPcm]);

    const finalTimer = timers.get(finalEndpointTimer);
    assert.ok(finalTimer);
    timers.delete(finalEndpointTimer);
    finalTimer.callback();
  } finally {
    if (previousWindow) {
      Object.defineProperty(globalObject, 'window', {
        configurable: true,
        value: previousWindow,
      });
    } else {
      delete globalObject.window;
    }
  }

  assert.deepEqual(speechStarts, [false, true]);
  assert.equal(sent.filter((value) => value === JSON.stringify({ t: 'speech_start' })).length, 3);
  assert.equal(sent.filter((value) => value === JSON.stringify({ t: 'endpoint' })).length, 1);
  assert.equal(speechEnds, 1);

  const misfireCapture = new CaptureConstructor(socket, handlers) as unknown as {
    capturing: boolean;
    utteranceOpen: boolean;
    discardMisfire: () => void;
  };
  misfireCapture.capturing = true;
  misfireCapture.utteranceOpen = true;
  misfireCapture.discardMisfire();
  assert.equal(misfireCapture.capturing, false);
  assert.equal(misfireCapture.utteranceOpen, false);
  assert.equal(misfires, 1);
  assert.ok(sent.includes(JSON.stringify({ t: 'cancel' })));
}

function verifyBridgeGuards(): void {
  const {
    DEFAULT_MLX_MODEL,
    exitIssue,
    includeManagedSttRuntime,
    isInstallableIssue,
    isMatchingToken,
    isTrustedRenderer,
    macosSupportsMlx,
    managedSttRuntime,
    pythonMissingIssue,
    readManagedSttProfile,
    resolvePythonRuntime,
    selectedSttEngine,
    stablePartial,
    startupIssue,
    sttInstallEngines,
    voiceResultIsCurrent,
    writeManagedSttProfile,
  } = require('../electron/voice-main.js');
  assert.equal(isTrustedRenderer('http://127.0.0.1:3210', 'http://127.0.0.1:3210'), true);
  assert.equal(isTrustedRenderer('http://127.0.0.1:3211', 'http://127.0.0.1:3210'), false);
  assert.equal(isMatchingToken('a'.repeat(64), 'a'.repeat(64)), true);
  assert.equal(isMatchingToken('a'.repeat(63), 'a'.repeat(64)), false);
  assert.equal(stablePartial('', '', 'hello my friend'), '');
  assert.equal(stablePartial('hello my friend', '', 'hello my friend how'), 'hello my friend');
  assert.equal(stablePartial('hello my friend how', 'hello my friend', 'hello my friend how are'), 'hello my friend how');
  assert.equal(voiceResultIsCurrent({ utteranceGeneration: 8 }, 8), true);
  assert.equal(voiceResultIsCurrent({ utteranceGeneration: 9 }, 8), false);
  assert.equal(macosSupportsMlx('13.5'), true);
  assert.equal(macosSupportsMlx('13.4.1'), false);
  assert.equal(macosSupportsMlx('14.0'), true);
  assert.equal(selectedSttEngine('darwin', 'arm64', {}, null, '13.5'), 'mlx');
  assert.equal(selectedSttEngine('darwin', 'arm64', {}, null, '13.4'), 'whisper');
  assert.equal(selectedSttEngine('darwin', 'x64', {}, null, '14.0'), 'whisper');
  assert.equal(selectedSttEngine('linux', 'arm64', {}, null, ''), 'whisper');
  assert.equal(DEFAULT_MLX_MODEL, 'mlx-community/whisper-small-mlx');
  assert.equal(
    selectedSttEngine(
      'darwin',
      'arm64',
      {},
      { engine: 'whisper', model: 'small', release: 'test' },
      '14.0',
    ),
    'whisper',
  );
  assert.equal(
    selectedSttEngine('darwin', 'arm64', { CORTEX_STT_ENGINE: 'whisper' }, null, '14.0'),
    'whisper',
  );
  assert.deepEqual(sttInstallEngines('mlx', {}), ['mlx', 'whisper']);
  assert.deepEqual(sttInstallEngines('whisper', {}), ['whisper']);
  assert.deepEqual(sttInstallEngines('mlx', { CORTEX_STT_ENGINE: 'mlx' }), ['mlx']);
  assert.deepEqual(managedSttRuntime('/tmp/cortex-voice', 'darwin'), {
    executable: '/tmp/cortex-voice/bin/python3',
    args: [],
  });
  assert.deepEqual(
    includeManagedSttRuntime(
      [{ executable: '/usr/bin/python3', args: [] }],
      '/tmp/cortex-voice',
      'darwin',
      (candidate: string) => candidate === '/tmp/cortex-voice/bin/python3',
    ),
    [
      { executable: '/tmp/cortex-voice/bin/python3', args: [] },
      { executable: '/usr/bin/python3', args: [] },
    ],
  );

  const modelMissing = startupIssue({
    type: 'startup_error',
    code: 'model_missing',
    engine: 'mlx',
    model: 'mlx-community/whisper-small-mlx',
    error: "Speech model 'mlx-community/whisper-small-mlx' is not installed for realtime voice",
    install_command: "python3 -c 'from huggingface_hub import snapshot_download'",
  });
  assert.deepEqual(modelMissing, {
    code: 'model_missing',
    engine: 'mlx',
    model: 'mlx-community/whisper-small-mlx',
    message: "Speech model 'mlx-community/whisper-small-mlx' is not installed for realtime voice",
    installCommand: "python3 -c 'from huggingface_hub import snapshot_download'",
  });
  // The exact regression from the desktop screenshot: a structured startup
  // failure was previously overwritten by the child's ordinary exit code.
  assert.equal(exitIssue(modelMissing, '', 1, null), modelMissing);
  assert.equal(isInstallableIssue(modelMissing), true);
  assert.equal(isInstallableIssue({ code: 'model_load_failed' }), true);
  assert.equal(isInstallableIssue({ code: 'mlx_not_installed' }), true);
  assert.equal(isInstallableIssue({ code: 'mlx_version_mismatch' }), true);
  assert.equal(isInstallableIssue({ code: 'mlx_unsupported' }), false);
  assert.equal(isInstallableIssue({ code: 'daemon_exited' }), false);
  assert.deepEqual(exitIssue(null, 'unexpected stderr', 1, null), {
    code: 'daemon_exited',
    message: 'unexpected stderr',
  });
  // Packaged Electron is not started from the user's login shell. Verify the
  // absolute Homebrew location wins over a potentially restricted PATH and a
  // missing runtime is an explicit setup state rather than a spawn ENOENT.
  assert.deepEqual(
    resolvePythonRuntime(undefined, 'darwin', (candidate: string) => candidate === '/opt/homebrew/bin/python3', {}),
    { executable: '/opt/homebrew/bin/python3', args: [] },
  );
  assert.deepEqual(
    resolvePythonRuntime(undefined, 'darwin', () => false, {}),
    { executable: 'python3', args: [] },
  );
  assert.deepEqual(
    resolvePythonRuntime('/custom/python3', 'darwin', (candidate: string) => candidate === '/custom/python3', {}),
    { executable: '/custom/python3', args: [] },
  );
  assert.deepEqual(pythonMissingIssue('darwin'), {
    code: 'python_missing',
    message: 'Local speech recognition needs Python before it can be installed. Install a supported Python 3 release, then reopen Cortex.',
    installCommand: 'https://www.python.org/downloads/',
  });

  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-stt-profile-'));
  try {
    const profile = writeManagedSttProfile(profileDir, {
      engine: 'whisper',
      model: 'small',
      release: 'cortex-v-test',
    });
    assert.deepEqual(readManagedSttProfile(profileDir), profile);
    if (process.platform === 'win32') {
      assert.ok(fs.statSync(profileDir).isDirectory());
      assert.ok(fs.statSync(path.join(profileDir, 'release-provisioned')).isFile());
    } else {
      assert.equal(fs.statSync(profileDir).mode & 0o777, 0o700);
      assert.equal(fs.statSync(path.join(profileDir, 'release-provisioned')).mode & 0o777, 0o600);
    }
    fs.writeFileSync(
      path.join(profileDir, 'release-provisioned'),
      'engine=invalid\nmodel=untrusted\nrelease=test\n',
    );
    assert.equal(readManagedSttProfile(profileDir), null);
  } finally {
    fs.rmSync(profileDir, { recursive: true, force: true });
  }
}

function verifyNarration(): void {
  const edit = describeTool({ name: 'Edit', input: { path: '/private/work/components/ChatView.tsx' } }, 'en');
  const command = describeTool({ name: 'Bash', input: { command: 'npm test -- --coverage' } }, 'en');
  assert.equal(edit.text, 'editing ChatView');
  assert.equal(command.text, 'running npm');
  for (const text of [edit.text, command.text]) assert.ok(!/(?:\/|--|https?:|#)/.test(text));

  let now = 0;
  const spoken: string[] = [];
  const narrator = new VoiceNarrator({ language: 'en', now: () => now, onNarration: (text) => spoken.push(text) });
  narrator.add({ name: 'Read', input: { path: '/private/a.ts' } });
  narrator.add({ name: 'Read', input: { path: '/private/b.ts' } });
  now = 3_100;
  narrator.flush();
  assert.deepEqual(spoken, [], 'short turns must not volunteer progress');
  now = 20_000;
  narrator.flush();
  assert.deepEqual(spoken, ['reading']);
  narrator.add({ name: 'Read', input: { path: '/private/c.ts' } });
  now = 55_000;
  narrator.flush();
  assert.equal(spoken.length, 1, 'more of the same activity must not generate repeated speech');
  narrator.markAnswerStarted();
  now = 70_000;
  narrator.flush();
  assert.equal(spoken.length, 1);

  const minimal: string[] = [];
  const minimalNarrator = new VoiceNarrator({ language: 'en', verbosity: 'minimal', now: () => now, onNarration: (text) => minimal.push(text) });
  minimalNarrator.add({ name: 'Edit', input: { path: '/private/a.ts' } });
  now = 13_200;
  minimalNarrator.flush();
  assert.deepEqual(minimal, []);

  assert.equal(parseVoiceApprovalReply('confirm', 'en', 0.9), 'allow');
  assert.equal(parseVoiceApprovalReply('confirm', 'en'), 'retry');
  assert.equal(parseVoiceApprovalReply('yes', 'en', 1), 'retry');
  assert.equal(parseVoiceApprovalReply('deny', 'en', 0.5), 'deny');
  assert.equal(isVoiceApprovalDestructive({ kind: 'command', title: 'Run', command: 'rm -rf build' }), true);
}

function verifyVoiceRouting(): void {
  const option = (value: string, disabled = false): AgentModelOption => ({
    value,
    label: value,
    contextWindow: 200_000,
    reasoningLevels: ['low', 'medium', 'high'],
    defaultReasoning: 'medium',
    ...(disabled ? { disabled } : {}),
  });

  assert.equal(
    resolveVoiceModel('claude', [option('sonnet'), option('haiku')], 'sonnet'),
    'haiku',
  );
  assert.equal(
    resolveVoiceModel('codex', [option('gpt-5.3-codex-spark'), option('gpt-5.6-luna')], 'gpt-5.3-codex-spark'),
    'gpt-5.6-luna',
  );
  assert.equal(
    resolveVoiceModel(
      'antigravity',
      [option('Gemini 3.1 Pro (High)'), option('Gemini 3.5 Flash (Medium)')],
      'Gemini 3.1 Pro (High)',
    ),
    'Gemini 3.5 Flash (Medium)',
  );
  assert.equal(
    resolveVoiceModel('codex', [option('gpt-5.6-luna', true), option('gpt-5.6-terra')], 'gpt-5.6-terra'),
    'gpt-5.6-terra',
  );
  assert.equal(
    resolveVoiceModel('grok', [option('grok-4.5')], 'grok-4.5'),
    'grok-4.5',
  );
  assert.equal(
    resolveVoiceModel('meta', [option('muse-spark-1.2'), option('muse-spark-1.1')], 'muse-spark-1.1'),
    'muse-spark-1.1',
    'voice must preserve the host-selected Meta model',
  );
  assert.equal(
    resolveVoiceModel('codex', [option('chatgpt-web/gpt-5'), option('gpt-5.6-terra')], 'chatgpt-web/gpt-5'),
    'gpt-5.6-terra',
    'a ChatGPT Web model must never become a voice fallback',
  );

  const claudeModels = [option('opus'), option('sonnet'), option('haiku')];
  assert.deepEqual(
    applyVoiceModelPolicy({ provider: 'claude', models: claudeModels, model: 'opus', reasoning: 'high', policy: 'session', browserIntent: false }),
    { model: 'opus', reasoning: 'high', source: 'session' },
    "the session policy answers every voice turn with the chat's selected model",
  );
  assert.deepEqual(
    applyVoiceModelPolicy({ provider: 'claude', models: claudeModels, model: 'opus', reasoning: 'low', policy: 'balanced', browserIntent: false }),
    { model: 'opus', reasoning: 'medium', source: 'session' },
    'balanced uses the chat model and raises supported low reasoning for delegated work',
  );
  assert.deepEqual(
    applyVoiceModelPolicy({
      provider: 'codex',
      models: [option('gpt-5.6-luna'), option('chatgpt-web/gpt-5')],
      model: 'chatgpt-web/gpt-5',
      reasoning: 'medium',
      policy: 'session',
      browserIntent: true,
    }),
    { model: 'gpt-5.6-luna', reasoning: 'low', source: 'fast' },
    'ChatGPT Web models stay out of voice under every public policy',
  );
  assert.deepEqual(
    applyVoiceModelPolicy({
      provider: 'kimi',
      models: [option('kimi-k3')],
      model: 'kimi-k3',
      reasoning: undefined,
      policy: 'balanced',
      browserIntent: false,
    }),
    { model: 'kimi-k3', reasoning: undefined, source: 'session' },
    'providers without separate reasoning effort must not gain one under balanced routing',
  );

  const current = {
    executorModel: 'haiku',
    executorReasoning: 'low' as const,
    executorFullModel: 'sonnet',
    executorFullReasoning: 'medium' as const,
    voiceExecutorModel: 'balanced' as const,
  };
  const pickerSettings = (model: string, reasoning: 'low' | 'medium' | 'high', policy: 'balanced' | 'session') => ({
    agentModelByProvider: { claude: model } as never,
    agentReasoningByProvider: { claude: reasoning } as never,
    voiceExecutorModel: policy,
  });
  assert.deepEqual(
    refreshedRealtimeExecutorSelection({ provider: 'claude', options: claudeModels, current, settings: pickerSettings('opus', 'high', 'session') }),
    { ...current, executorFullModel: 'opus', executorFullReasoning: 'high', executorBalancedReasoning: 'high', voiceExecutorModel: 'session' },
    'a picker or policy change during a realtime call applies to the next executor turn',
  );
  assert.deepEqual(
    refreshedRealtimeExecutorSelection({ provider: 'claude', options: claudeModels, current, settings: pickerSettings('retired-model', 'high', 'balanced') }),
    current,
    'a model outside the call-start catalog keeps the current executor model',
  );
  assert.deepEqual(
    refreshedRealtimeExecutorSelection({ provider: 'claude', options: undefined, current: { voiceExecutorModel: 'balanced' }, settings: pickerSettings('opus', 'high', 'session') }),
    { voiceExecutorModel: 'session' },
    'without a start-time executor catalog only the policy can change',
  );
  assert.deepEqual(
    refreshedRealtimeExecutorSelection({ provider: 'claude', options: claudeModels, current, settings: pickerSettings('opus', 'low', 'balanced') }),
    { ...current, executorFullModel: 'opus', executorFullReasoning: 'low', executorBalancedReasoning: 'medium', voiceExecutorModel: 'balanced' },
    'balanced refresh keeps the selected model and computes a supported medium reasoning floor',
  );
}

function verifyAssetsAndContracts(): void {
  for (const asset of [
    '@ricky0123/vad-web/dist/silero_vad_v5.onnx',
    '@ricky0123/vad-web/dist/vad.worklet.bundle.min.js',
    'onnxruntime-web',
  ]) assert.doesNotThrow(() => require.resolve(asset));

  requireText('app/api/voice/assets/[asset]/route.ts', 'const VAD_ASSET_PATHS');
  requireText('app/api/voice/capability/route.ts', "mode: 'stt-tts'");
  // Voice turns deliberately run at the session's configured permission mode,
  // not a forced 'default'. The downgrade put codex in a workspace-write sandbox
  // with no network access, so a spoken turn could not reach this app's own
  // localhost APIs and could not drive the internal browser at all — the same
  // request typed worked. Misheard speech is still gated on destructive
  // operations by isVoiceApprovalDestructive.
  //
  // The Crucix dispatcher's own pinned mode must keep winning over the global
  // setting, so both routes resolve requestedPermissionMode first.
  rejectText('app/api/session/new/route.ts', "voiceTurn ? 'default'");
  rejectText('app/api/session/[slug]/[sessionId]/route.ts', "voiceTurn ? 'default'");
  requireText('app/api/session/new/route.ts', 'const permissionMode = requestedPermissionMode ?? loadSettings().permissionMode;');
  requireText('app/api/session/[slug]/[sessionId]/route.ts', 'const permissionMode = requestedPermissionMode ?? sessionSettings.permissionMode;');
  requireText('app/api/session/new/route.ts', '({ model, reasoning } = applyVoiceModelPolicy({');
  requireText('app/api/session/[slug]/[sessionId]/route.ts', '({ model, reasoning } = applyVoiceModelPolicy({');
  requireText('app/api/session/new/route.ts', 'policy: settings.voiceExecutorModel,');
  requireText('app/api/session/[slug]/[sessionId]/route.ts', 'policy: settings.voiceExecutorModel,');
  // Voice turns send the chat's selection; the server policy decides whether to keep it.
  requireText('components/SessionsApp.tsx', 'const localAgentPayload = isLocalCli\n');
  requireText('components/SessionsApp.tsx', 'const turnAgentConfig = agentTurnPayload(');
  requireText('electron/copy-assets.mjs', "'@ricky0123/vad-web'");
  requireText('electron/copy-assets.mjs', "['onnxruntime-web', 'ort-wasm-simd-threaded.wasm']");
  requireText('electron/after-pack.js', "'ort-wasm-simd-threaded.wasm'");
  requireText('electron/after-pack.js', "'stt_daemon.py'");
  requireText('electron/after-pack.js', "'provision-realtime-stt.sh'");
  requireText('install.sh', 'step "Realtime speech model"');
  requireText('install.sh', 'stt_python_is_compatible()');
  requireText('install.sh', 'stt_macos_supports_mlx()');
  requireText('install.sh', 'stt_uv_is_compatible()');
  requireText('install.sh', 'CORTEX_RELEASE_INSTALL=1');
  requireText('install.sh', 'bash setup.command');
  requireText('setup.command', 'skipping global openai-whisper package — release installer provisions managed speech');
  requireText('install.sh', 'bash "$STT_PROVISIONER"');
  rejectText('install.sh', 'die "could not provision the required realtime MLX speech model"');
  requireText('lib/app-updater.ts', "{ match: 'Realtime speech model', progress: 82, label: 'Checking realtime speech model' }");
  requireText('scripts/provision-realtime-stt.sh', 'MLX setup/readiness failed; falling back to managed OpenAI Whisper small');
  requireText('scripts/provision-realtime-stt.sh', 'mlx-community/whisper-small-mlx');
  rejectText('scripts/provision-realtime-stt.sh', 'CORTEX_STT_PROFILE');
  rejectText('scripts/provision-realtime-stt.sh', 'whisper-large-v3-turbo');
  rejectText('scripts/provision-realtime-stt.sh', 'MLX_WHISPER_MODEL');
  rejectText('scripts/provision-realtime-stt.sh', 'WHISPER_MODEL="$WHISPER_MODEL"');
  requireText('scripts/provision-realtime-stt.sh', 'backend_ready()');
  requireText('scripts/provision-realtime-stt.sh', '[[ "$output" == *\'"type":"ready"\'* ]]');
  requireText('electron/main.js', "sttRuntimeDir: path.join(app.getPath('userData'), 'voice-stt')");
  requireText('scripts/stt_daemon.py', '"mlx-community/whisper-small-mlx"');
  rejectText('scripts/stt_daemon.py', 'CORTEX_STT_PROFILE');
  rejectText('scripts/stt_daemon.py', 'whisper-large-v3-turbo');
  requireText('scripts/stt_daemon.py', 'MLX_WHISPER_PACKAGE = "mlx-whisper==0.4.3"');
  requireText('scripts/stt_daemon.py', 'def mlx_whisper_needs_install(installed_version: str | None) -> bool:');
  requireText('scripts/stt_daemon.py', 'if mlx_whisper_needs_install(installed_mlx_whisper_version()):');
  requireText('scripts/stt_daemon.py', 'install_openai_whisper_package(force_reinstall=True)');
  requireText('scripts/stt_daemon.py', '"code": "mlx_version_mismatch"');
  requireText('electron/voice-main.js', "'mlx_version_mismatch'");
  requireText('scripts/stt_daemon.py', 'return MLX_ENGINE if macos_supports_mlx(version) else OPENAI_WHISPER_ENGINE');
  requireText('scripts/stt_daemon.py', 'snapshot_download(repo_id=MODEL_NAME, local_files_only=True)');
  requireText('scripts/stt_daemon.py', 'ModelHolder.get_model(model_path, mx.float16)');
  requireText('scripts/stt_daemon.py', '"code": "mlx_not_installed" if ENGINE_NAME == MLX_ENGINE');
  rejectText('scripts/stt_daemon.py', '"install_command": install_package_command()');
  requireText('scripts/stt_daemon.py', '"code": "model_missing"');
  requireText('components/ChatView.tsx', "liveVoiceCommandCopied ? ui('copied') : liveVoiceError.canAutoInstall === false ? ui('copySetupLink') : ui('copyCommand')");
  requireText('components/ChatView.tsx', "{liveVoiceInstalling ? ui('installingSpeechModel') : ui('installSpeechModel')}");
  requireText('components/ChatView.tsx', 'liveVoiceError?.canAutoInstall || liveVoiceError?.installCommand');
  requireText('components/ChatView.tsx', 'function liveVoiceInstallStagePercent');
  requireText('components/ChatView.tsx', "aria-label={t('installingLocalSpeechModel')}");
  requireText('messages/en.json', '"installingLocalSpeechModel": "Installing local speech model..."');
  rejectText('components/ChatView.tsx', '<option value="auto">Auto</option>');
  rejectText('components/ChatView.tsx', "const language = 'en';");
  rejectText('components/ChatView.tsx', 'languagePreference');
  // Mic controls try ChatGPT transcription first and fall back to local Whisper
  // through one shared helper; neither component may hard-code an endpoint.
  requireText('components/ChatView.tsx', 'await transcribeRecording(blob, durationMs)');
  rejectText('components/ChatView.tsx', '/transcribe\'');
  rejectText('components/ChatView.tsx', 'navigator.language');
  requireText('components/WebConversationPopup.tsx', 'await transcribeRecording(blob, Date.now() - startedAtRef.current)');
  rejectText('components/WebConversationPopup.tsx', '/transcribe\'');
  rejectText('components/WebConversationPopup.tsx', 'navigator.language');
  {
    const helper = verificationText('lib/voice/transcribe-recording.ts');
    const codexAt = helper.indexOf("'/api/codex/transcribe'");
    const localAt = helper.indexOf("'/api/local/transcribe'");
    assert.ok(codexAt >= 0 && localAt > codexAt, 'transcribeRecording must try ChatGPT before local Whisper');
    requireText('lib/voice/transcribe-recording.ts', 'return await postRecording(CODEX_ENDPOINT, blob, durationMs);');
    requireText('lib/voice/transcribe-recording.ts', 'return postRecording(LOCAL_ENDPOINT, blob, durationMs);');
    rejectText('lib/voice/transcribe-recording.ts', 'language');
  }
  rejectText('app/api/local/transcribe/route.ts', "form.get('language')");
  requireText('app/api/local/transcribe/route.ts', "const LOCAL_WHISPER_MODEL = 'small';");
  requireText('app/api/local/transcribe/route.ts', 'model: LOCAL_WHISPER_MODEL');
  requireText('scripts/local_whisper_transcribe.py', 'model_name = params.get("model") or "small"');
  rejectText('scripts/local_whisper_transcribe.py', 'or "base"');
  requireText('components/ChatView.tsx', 'return VOICE_CONTINUATION_GRACE_MS;');
  requireText('lib/voice/capture.ts', 'export const VOICE_CONTINUATION_GRACE_MS = 500;');
  requireText('lib/voice/capture.ts', "socket.send(JSON.stringify({ t: 'start', mode: 'continuous' }))");
  rejectText('lib/voice/capture.ts', "lang: language");
  requireText('components/ChatView.tsx', 'normalizeVoiceLanguage(message.language)');
  requireText('electron/preload.js', "install: () => ipcRenderer.invoke('voice:install')");
  requireText('electron/preload.js', "ipcRenderer.on('voice:install-progress', listener)");
  requireText('electron/voice-main.js', "spawn(runtime.executable, [...runtime.args, script, '--install']");
  requireText('electron/voice-main.js', "message?.type === 'install_progress'");
  requireText('electron/voice-main.js', "event.sender.send('voice:install-progress', payload)");
  requireText('electron/voice-main.js', 'selectPythonRuntime(runtimes, engine)');
  requireText('electron/voice-main.js', 'readManagedSttProfile(sttRuntimeDir)');
  requireText('electron/voice-main.js', "return preferred === 'mlx' ? ['mlx', 'whisper'] : ['whisper'];");
  requireText('electron/voice-main.js', 'const candidateProfile = await runSttInstaller(engine);');
  requireText('electron/voice-main.js', 'writeManagedSttProfile(sttRuntimeDir, candidateProfile)');
  requireText('electron/voice-main.js', "'-m',\n        'venv',\n        sttRuntimeDir");
  requireText('components/ChatView.tsx', 'rearmLiveVoiceCapture(capture)');
  requireText('components/ChatView.tsx', 'const onSendRef = useRef(onSend);');
  requireText('components/ChatView.tsx', 'await onSendRef.current(text, undefined, {');
  requireText('components/ChatView.tsx', 'await sender?.(text, files, options);');
  requireText('components/ChatView.tsx', 'the second spoken turn cannot call the retired draft');
  requireText('components/ChatView.tsx', 'function JarvisVoiceOrb');
  requireText('components/ChatView.tsx', "const speaking = current === 'speaking';");
  requireText('components/ChatView.tsx', 'const points = getVoiceFaceTargets().map((target, index) => {');
  requireText('components/ChatView.tsx', 'const referenceFaceDepth = (x: number, y: number) => {');
  requireText('components/ChatView.tsx', 'const neutralFacePitch = 0.018;');
  requireText('components/ChatView.tsx', 'const upperLipWeight = gaussian');
  requireText('components/ChatView.tsx', 'const lowerLipWeight = gaussian');
  requireText('components/ChatView.tsx', 'const mouthInteriorWeight = gaussian');
  requireText('components/ChatView.tsx', 'const orbVisible = index < 900;');
  requireText('components/ChatView.tsx', 'const perspectiveDistance = 280 + faceMix * 10;');
  requireText('components/ChatView.tsx', 'const smoothToward = (responseMs: number)');
  requireText('components/ChatView.tsx', 'const easedMouthWave = mouthWave * mouthWave * (3 - 2 * mouthWave);');
  requireText('components/ChatView.tsx', 'faceYaw += (faceYawTarget - faceYaw) * smoothToward(220);');
  requireText('components/ChatView.tsx', 'facePitch += (facePitchTarget - facePitch) * smoothToward(260);');
  requireText('components/ChatView.tsx', 'const faceNearness = Math.max(0');
  requireText('lib/voice/face-points.ts', 'const ENCODED_VOICE_FACE_POINTS');
  requireText('lib/voice/face-points.ts', 'export function getVoiceFaceTargets()');
  requireText('components/ChatView.tsx', 'voicePlayback.subscribe((event) => {');
  requireText('lib/voice/tts/web-speech.ts', "phase: 'start' | 'end';");
  requireText('lib/voice/tts/pcm-tts.ts', 'this.onPlaybackStarted?.();');
  requireText('lib/voice/tts/pcm-tts.ts', 'this.onPlaybackEnded?.();');
  requireText('components/ChatView.tsx', "aria-label={t('jarvisLiveVoice')}");
  requireText('messages/en.json', '"jarvisLiveVoice": "Jarvis live voice"');
  requireText('components/ChatView.tsx', "aria-label={t('liveVoiceAudioControls')}");
  requireText('messages/en.json', '"liveVoiceAudioControls": "Live voice audio controls"');
  requireText('components/ChatView.tsx', "const inputLabel = inputMuted ? t('unmuteMic') : t('muteMic');");
  requireText('components/ChatView.tsx', "const outputLabel = outputMuted ? t('unmuteVoice') : t('muteVoice');");
  requireText('components/ChatView.tsx', 'codexRealtimeRef.current?.setInputMuted(muted);');
  requireText('components/ChatView.tsx', 'codexRealtimeRef.current?.setOutputMuted(muted);');
  requireText('components/ChatView.tsx', "event.type === 'audio_control'");
  requireText('components/ChatView.tsx', "action === 'mute_microphone'");
  requireText('components/ChatView.tsx', "action === 'deafen_output' || action === 'undeafen_output'");
  rejectText('components/ChatView.tsx', "action === 'unmute_microphone'");
  requireText('lib/voice/codex-realtime-session.ts', "export const REALTIME_AUDIO_ACTIONS = ['mute_microphone', 'deafen_output', 'undeafen_output'] as const;");
  requireText('app/api/voice/realtime/audio-control/route.ts', 'publishRealtimeAudioControl');
  requireText('app/api/voice/realtime/audio-control/route.ts', 'audio-control source=cortex-mcp');
  requireText('lib/voice/codex-realtime-session.ts', 'audio-control source=voice-control');
  requireText('lib/voice/codex-realtime-session.ts', "type: 'approval' | 'audio-control'");
  requireText('app/api/voice/realtime/events/route.ts', "case 'cortex/realtime/audio-control'");
  requireText('components/ChatView.tsx', 'if (liveVoiceInputMutedRef.current) await capture.pause();');
  requireText('components/ChatView.tsx', 'inputMuted: liveVoiceInputMutedRef.current');
  requireText('components/ChatView.tsx', 'outputMuted: liveVoiceOutputMutedRef.current');
  requireText('lib/voice/tts/web-speech.ts', 'if (!outputMuted && pcmEnabled())');
  requireText('lib/voice/tts/web-speech.ts', 'let activeAnswerStreamLanguage: string | null = null;');
  requireText('lib/voice/tts/web-speech.ts', "activeAnswer = createTts(activeAnswerStreamLanguage, 'answer');");
  requireText('lib/voice/tts/web-speech.ts', 'activeAnswerStreamLanguage = null;');
  requireText('lib/voice/tts/web-speech.ts', 'if (outputMuted) return;');
  requireText('components/ChatView.tsx', "liveVoiceState === 'armed' && !jarvisVoiceDismissedRef.current");
  requireText(
    'components/ChatView.tsx',
    "liveAudioContextRef.current = new AudioContext({ latencyHint: 'interactive' });",
  );
  requireText('components/ChatView.tsx', 'await capture.destroy();');
  requireText('components/ChatView.tsx', 'await startLiveVoice(true);');
  requireText('components/ChatView.tsx', "was created by the user's original button press");
  requireText('components/ChatView.tsx', "if (capability.tts !== 'pcm') scheduleVoiceCapabilityRefresh();");
  requireText('components/ChatView.tsx', 'setLiveVoiceCapability(capability);');
  requireText('components/ChatView.tsx', 'Preflight the preferred voice transport before the user opens Live');
  requireText('components/ChatView.tsx', "'Voice ready · Speech warming'");
  requireText('components/ChatView.tsx', "'Voice ready · Text only'");
  requireText('components/ChatView.tsx', "const speechNotice = state === 'armed' && capability?.tts === 'none'");
  requireText('components/ChatView.tsx', '? capability.reason');
  rejectText('components/ChatView.tsx', 'Jarvis voice is not ready. Install Kokoro or configure ElevenLabs/OpenAI voice keys.');
  requireText('lib/voice/capture.ts', '...(audioContext ? { audioContext } : {})');
  requireText('lib/voice/capture.ts', "processorType: 'ScriptProcessor'");
  rejectText('lib/voice/capture.ts', "processorType: 'AudioWorklet'");
  requireText('lib/voice/capture.ts', "onSpeechEnd: (audio) => capture.finishSpeech(audio)");
  requireText('lib/voice/capture.ts', 'const POSITIVE_SPEECH_THRESHOLD = 0.65;');
  requireText('lib/voice/capture.ts', 'const MIN_SPEECH_MS = 240;');
  requireText('lib/voice/capture.ts', 'minSpeechMs: MIN_SPEECH_MS');
  requireText('lib/voice/capture.ts', 'onVADMisfire: () => capture.discardMisfire()');
  requireText('lib/voice/capture.ts', "this.socket.send(JSON.stringify({ t: 'cancel' }))");
  requireText('components/ChatView.tsx', "onMisfire: () => {\n          if (!currentRun()) return;\n          setLiveVoicePartial('');");
  requireText('components/ChatView.tsx', 'const liveVoiceGenerationRef = useRef(0);');
  requireText('components/ChatView.tsx', 'liveVoiceGenerationRef.current += 1;');
  requireText('components/ChatView.tsx', 'const draftRealtimeSessionIdRef = voiceDraftIdRef ?? localDraftIdRef;');
  requireText('components/ChatView.tsx', '`draft-voice-${crypto.randomUUID()}`');
  requireText('components/ChatView.tsx', 'onThreadStarted: (thread) => {');
  requireText('components/ChatView.tsx', 'draftRealtimeSessionIdRef.current = thread.threadId;');
  requireText('components/ChatView.tsx', 'realtimeVoiceAdoptionKeyRef.current === conversationKey');
  requireText('components/ChatView.tsx', "if ((voiceMode === 'codex-realtime' || realtimeRecoveryNoticeRef.current) && capability.mode !== 'codex-realtime')");
  requireText('components/SessionsApp.tsx', 'voiceMode={activeSessionProvider && isAgentCliSource(chat.source) ? voiceMode : undefined}');
  requireText(
    'components/SessionsApp.tsx',
    'replaceConversationView(key, {\n        title: base.title,\n        meta: base.meta,\n        // A supported first-turn voice draft has no persisted session route yet.\n        // Keep its canonical directory in renderer state so ChatView can run\n        // the realtime capability probe instead of defaulting to local voice.\n        cwd: base.cwd,\n        source: base.source,',
  );
  // A draft's canonical cwd is kept apart from its displayed meta (pre-existing assertion refreshed for the replaceConversationView refactor).
  requireText('components/SessionsApp.tsx', 'cwd: base.cwd,\n        source: base.source,');
  requireText('components/SessionsApp.tsx', 'cwd: effectiveCwd,\n            sessionOrigin: options?.sessionOrigin,\n            browserMemory,');
  requireText('components/ChatView.tsx', 'capability.workingDirectory || voiceCwdRef.current || cwdText ||');
  requireText('components/ChatView.tsx', "voiceMode: voiceMode ?? 'auto'");
  requireText('components/ChatView.tsx', 'cortexBuilder: voiceCortexBuilder');
  requireText('lib/voice/codex-realtime-client.ts', 'cortexBuilder: options.cortexBuilder === true');
  requireText('app/api/voice/realtime/start/route.ts', 'const cortexBuilder = cortexBuilderEnabledForCwd(');
  requireText('app/api/voice/realtime/start/route.ts', 'body.cortexBuilder === true || persistedSettings.cortexBuilder,');
  requireText('app/api/voice/realtime/start/route.ts', 'cortexBuilder,\n        surface,\n        executorModel,');
  requireText('lib/voice/codex-realtime-session.ts', 'cortexBuilder: nativeExecutor && input.cortexBuilder ? cortexBuilderMcpSpawnSpec() : null');
  requireText('lib/voice/codex-realtime-session.ts', 'cortexBuilder: session.cortexBuilder,');
  requireText('components/SessionsApp.tsx', 'voiceCwd={chat.cwd}');
  requireText('components/ChatView.tsx', 'supportsFreshRealtimeVoiceDraft(voiceExecutor)');
  rejectText('components/ChatView.tsx', 'Send the first message, then start Live voice again.');
  rejectText('components/ChatView.tsx', 'starts after the first ${voiceExecutorLabel} turn');
  requireText('components/ChatView.tsx', 'authoritative start route should still be attempted');
  rejectText('components/ChatView.tsx', 'Codex realtime voice is unavailable for this session or account.');
  requireText('app/api/voice/capability/route.ts', 'const freshRealtimeDraft = !sessionId && supportsFreshRealtimeVoiceDraft(engine);');
  requireText('app/api/voice/capability/route.ts', "value: eligible ? 'eligible' : 'ineligible'");
  requireText('app/api/voice/capability/route.ts', "return 'unknown';");
  rejectText('app/api/voice/capability/route.ts', 'eligible: false');
  requireText('app/api/voice/capability/route.ts', 'workingDirectory: cwd,');
  requireText('app/api/voice/realtime/start/route.ts', 'validRealtimeDirectory(body.cwd)');
  requireText('lib/voice/realtime-start-validation.ts', 'if (cwd !== DEFAULT_LOCAL_SESSION_CWD) return null;');
  requireText('app/api/voice/realtime/start/route.ts', "code: 'executor_session_missing'");
  requireText('app/api/voice/realtime/start/route.ts', "code: 'session_busy'");
  requireText('app/api/voice/realtime/start/route.ts', "status: invalidExecutor.status");
  requireText('components/ChatView.tsx', "code === 'executor_cwd_mismatch'");
  requireText('components/SessionsApp.tsx', 'adoptedSessionData = await apiClient.fetch(url, { cache: \'no-store\' })');
  requireText('app/api/session/new/route.ts', ': DEFAULT_LOCAL_SESSION_CWD;');
  requireText('app/api/voice/capability/route.ts', ': freshRealtimeDraft\n      ? \'auto\'\n      : \'stt-tts\';');
  requireText('app/api/voice/capability/route.ts', "!forceLocal && preference !== 'stt-tts' && cwd && probeCwd");
  requireText('lib/voice/codex-realtime-session.ts', 'realtimeSessionId: string | null; threadId?: string; pendingThreadId?: string');
  requireText('lib/voice/codex-realtime-session.ts', 'nativeDraftPendingAnnounce');
  requireText(
    'lib/voice/codex-realtime-session.ts',
    'const publishProgress = (event: TurnStreamEvent) => {',
  );
  requireText('lib/voice/codex-realtime-session.ts', 'Structured provider events occur after any text already delivered');
  requireText('lib/voice/codex-realtime-session.ts', 'onDelta. Flush that text first');
  requireText('lib/voice/codex-realtime-session.ts', 'flushExecutorDelta(session);\n    record(session, \'cortex/realtime/executor-event\'');
  rejectText('lib/voice/codex-realtime-session.ts', 'The delegated task is still running.');
  requireText('lib/voice/codex-realtime-session.ts', "sessionId: mintExecutorSession ? undefined : session.sessionId");
  requireText('lib/voice/codex-realtime-session.ts', "record(session, 'cortex/realtime/executor-session-started', {");
  requireText('lib/voice/codex-realtime-session.ts', 'onSessionResumable: (canonicalSessionId) => {');
  requireText('app/api/voice/realtime/events/route.ts', "type: 'executor_session_started'");
  requireText('app/api/voice/realtime/start/route.ts', 'rebindApprovalTurnSession(turnId, canonicalSessionId, {');
  requireText('app/api/voice/realtime/start/route.ts', 'settingsIdentity: targetIdentity,');
  requireText('components/SessionsApp.tsx', 'isSubagentContinuation');
  requireText('components/SessionsApp.tsx', 'started.continuationOf');
  requireText('lib/voice/codex-realtime-client.ts', 'onThreadStarted?: (thread: RealtimeExecutorThreadStarted) => void;');
  requireText('lib/voice/codex-realtime-client.ts', 'event.continuationOf === this.options.sessionId');
  requireText('lib/voice/codex-realtime-session.ts', 'continuationMemory: mintExecutorSession');
  requireText('app/api/voice/realtime/start/route.ts', 'existingRealtimeExecutorContinuation(provider, slug, sessionId)');
  requireText('app/api/voice/realtime/start/route.ts', 'existingRealtimeSpeechSessionContext(provider, slug, sessionId, cwd)');
  requireText('app/api/voice/realtime/start/route.ts', 'freshProviderDraftInitialItems(provider)');
  requireText('lib/antigravity-cli-runner.ts', 'input.control?.onSessionResumable?.(conversationId)');
  requireText('lib/meta-model-api/muse-code-turn.ts', 'input.control?.onSessionResumable?.(sessionId)');
  requireText('lib/grok-acp-runner.ts', 'control?.onSessionResumable?.(activeSessionId)');
  requireText('lib/voice/codex-realtime-client.ts', 'handlers.onThreadStarted?.({');
  requireText('lib/voice/types.ts', "DEFAULT_VOICE_FILTER_PRESET: VoiceFilterPreset = 'cinematic'");
  requireText('lib/voice/codex-realtime-client.ts', "(options.voiceFilter ?? DEFAULT_VOICE_FILTER_PRESET) === 'cinematic'");
  requireText('components/ChatView.tsx', 'voiceFilter = DEFAULT_VOICE_FILTER_PRESET');
  requireText('components/ChatView.tsx', 'liveVoicePreferenceRef.current = voiceMode ?? DEFAULT_VOICE_MODE_PREFERENCE');
  rejectText('components/ChatView.tsx', "liveVoicePreferenceRef.current = voiceMode ?? 'stt-tts'");
  requireText('lib/voice/codex-realtime-client.ts', 'onVoiceFilterState?: (state: RealtimeVoiceFilterState) => void;');
  requireText('lib/voice/codex-realtime-client.ts', "this.reportVoiceFilterState('active');");
  requireText('lib/voice/codex-realtime-client.ts', "this.reportVoiceFilterState('fallback');");
  requireText('components/ChatView.tsx', "[status, ...controls, 'Jarvis robot DSP'].join(' · ')");
  requireText('components/ChatView.tsx', "[status, ...controls, 'Original voice fallback'].join(' · ')");
  requireText('components/SettingsModal.tsx', "t('outputTreatmentNote')");
  requireText('messages/en.json', '"outputTreatmentNote": "Automatic: Cortex stays untouched; Jarvis uses its metallic sideband filter."');
  requireText('lib/voice/persona.ts', "if (normalizeRealtimePersona(value) === 'cortex') return 'off';");
  requireText('lib/voice/persona.ts', 'Your conversational name is Cortex.');
  requireText('lib/voice/persona.ts', 'Your conversational name is Jarvis.');
  requireText('components/ChatView.tsx', 'voiceFilterForRealtimePersona(effectiveVoicePersona, voiceFilter)');
  requireText('lib/voice/codex-realtime-client.ts', 'cinematicPending || this.effectiveOutputMuted');
  requireText('lib/voice/codex-realtime-client.ts', 'new MediaStream([event.track])');
  requireText('lib/voice/capture.ts', "this.socket.send(JSON.stringify({ t: 'speech_start' }))");
  requireText('lib/voice/capture.ts', 'private completedAudio: ArrayBuffer[] = [];');
  requireText('lib/voice/capture.ts', 'for (const segment of this.completedAudio) this.sendPcm(segment);');
  requireText('lib/voice/capture.ts', 'this.handlers.onSpeechStart(continuing);');
  requireText('components/ChatView.tsx', 'onSpeechStart: (continuing) => {');
  requireText('components/ChatView.tsx', 'if (!continuing) {\n            liveVoiceEpochRef.current += 1;');
  requireText('electron/voice-main.js', 'if (session.partialTimer) clearTimeout(session.partialTimer);');
  requireText('electron/voice-main.js', 'const MIN_PARTIAL_BYTES = 16_000 * 2;');
  requireText('electron/voice-main.js', "const PARTIAL_TRANSCRIPTIONS_ENABLED = process.env.CORTEX_STT_PARTIALS === '1';");
  requireText('electron/voice-main.js', 'if (!PARTIAL_TRANSCRIPTIONS_ENABLED || session.partialTimer');
  requireText('electron/voice-main.js', "const DEFAULT_MLX_MODEL = 'mlx-community/whisper-small-mlx';");
  rejectText('electron/voice-main.js', 'CORTEX_STT_PROFILE');
  rejectText('electron/voice-main.js', 'whisper-large-v3-turbo');
  rejectText('electron/voice-main.js', 'MLX_WHISPER_MODEL');
  requireText('electron/voice-main.js', 'const MAX_UTTERANCE_SECONDS = 60;');
  requireText('electron/voice-main.js', 'function sendFinalTranscript(session, result, generation)');
  requireText('electron/voice-main.js', 'voiceResultIsCurrent(session, generation)');
  requireText('electron/voice-main.js', 'session.pendingFinalGeneration === generation');
  requireText('electron/voice-main.js', 'session.utteranceGeneration += 1');
  rejectText('electron/voice-main.js', 'finalPending');
  rejectText('electron/voice-main.js', 'session.language');
  requireText('electron/voice-main.js', 'languageConfidence: result.language_confidence');
  requireText('scripts/stt_daemon.py', 'MAX_UTTERANCE_SECONDS = 60');
  rejectText('scripts/stt_daemon.py', 'AUTO_LANGUAGE_CANDIDATES');
  requireText('scripts/stt_daemon.py', 'for language, probability in probabilities.items():');
  requireText('scripts/stt_daemon.py', 'selected_language, language_confidence = self.detect_auto_language(audio)');
  requireText('scripts/stt_daemon.py', 'response["language_confidence"] = language_confidence');
  requireText('scripts/stt_daemon.py', 'return backend.transcribe_audio(audio, None)');
  rejectText('scripts/stt_daemon.py', 'request.get("language")');
  requireText('scripts/stt_daemon.py', 'options["condition_on_previous_text"] = False');
  requireText('scripts/stt_daemon.py', 'options["clip_timestamps"] = f"0,{clip_end:.3f}"');
  requireText('scripts/stt_daemon.py', 'result = trim_impossible_mlx_tail(result, audio_duration)');
  requireText('electron/voice-main.js', "code: 'python_missing'");
  requireText('lib/voice/tts-provider.ts', 'const LOCAL_READY_GRACE_MS');
  requireText('lib/voice/tts-provider.ts', 'const CAPABILITY_READY_WAIT_MS');
  requireText('lib/voice/tts-provider.ts', '__cortexVoiceTtsRuntime');
  requireText('lib/voice/tts-provider.ts', 'runtimeState.daemon');
  requireText('lib/voice/tts-provider.ts', 'runtimeState.lastLocalFailure');
  requireText('lib/voice/tts-provider.ts', 'runtimeState.localRuntimeId !== LOCAL_RUNTIME_ID');
  requireText('lib/voice/tts-provider.ts', 'localTtsDaemonReady');
  requireText('lib/voice/tts-provider.ts', 'localTtsRuntimeStatus');
  requireText('lib/voice/tts-provider.ts', 'waitForPcmProviderReady');
  // Pocket is the only local TTS: filesystem readiness probe, one canonical model dir, one daemon per machine.
  requireText('lib/voice/tts-provider.ts', 'function localTtsLaunch()');
  requireText('lib/voice/tts-provider.ts', 'pocketRuntimeInstalled() && pocketModelOnDisk() && pocketProfileOnDisk()');
  requireText('lib/voice/tts-provider.ts', "tryAcquireInstanceLock(voiceTtsDaemonLockPath(), 'pocket-daemon')");
  requireText('lib/voice/tts-provider.ts', 'return pocketDaemonEnv(PY_ENV);');
  requireText('lib/voice/pocket/runtime.ts', "HF_HUB_OFFLINE: '1'");
  requireText('lib/voice/tts-provider.ts', 'const LOCAL_RUNTIME_ID = `pocket-tts@${POCKET_TTS_VERSION}`;');
  requireText('lib/voice/pocket/runtime.ts', 'installedVoiceRuntime');
  rejectText('lib/voice/tts-provider.ts', 'tts_qwen.py');
  requireText('lib/voice/model-gate.ts', 'export function startVoiceModelDownload(');
  requireText('lib/voice/model-gate.ts', 'consent_required');
  requireText('app/api/voice/model/route.ts', 'isTrustedModelsMutation');
  requireText('app/api/voice/tts/route.ts', 'needs_voice_model');
  requireText('app/api/voice/capability/route.ts', "'codex_not_signed_in'");
  requireText('lib/voice/tts-provider.ts', 'const LOCAL_TIMEOUT_MS');
  requireText('lib/voice/tts-provider.ts', 'The reusable Pocket Jarvis voice clone is unavailable or incompatible.');
  requireText('lib/voice/tts-provider.ts', 'if (receivedBytes === 0 && !cancelled)');
  rejectText('lib/voice/tts-provider.ts', "resolveOrder()[0] !== 'local'");
  requireText('lib/voice/tts-provider.ts', 'try { d.proc.kill(); } catch { /* already exited */ }');
  requireText('app/api/voice/capability/route.ts', "tts: hasPcm ? 'pcm' : 'none'");
  requireText('app/api/voice/capability/route.ts', "ttsState: hasPcm ? 'ready' : localStatus.state");
  requireText('app/api/voice/capability/route.ts', "process.env.CORTEX_VOICE_DUPLEX === '1'");
  requireText('app/api/voice/capability/route.ts', ': localStatus.reason');
  requireText('lib/voice/tts/web-speech.ts', "let configuredTts: VoiceTtsProvider = 'none';");
  requireText('lib/voice/tts/web-speech.ts', 'class SilentTts');
  requireText('lib/voice/tts-provider.ts', "const base: TtsProviderId[] = hosted.length ? [...hosted, 'local'] : ['local'];");
  requireText('lib/voice/tts-config.ts', 'CORTEX_OPENAI_API_KEY');
  requireText('lib/voice/tts-config.ts', 'CORTEX_ELEVENLABS_API_KEY');
  requireText('lib/voice/tts-config.ts', 'sttProfile is no longer configurable');
  requireText('app/api/voice/tts-config/route.ts', 'saveVoiceTtsConfig');
  requireText('components/SettingsModal.tsx', 'function VoiceTtsConfigSection');
  requireText('components/SettingsModal.tsx', "t('transcriptionValue')");
  requireText('components/SettingsModal.tsx', "t('transcriptionNote')");
  requireText('messages/en.json', '"transcriptionValue": "MLX Whisper Small · Auto language"');
  requireText('messages/en.json', '"transcriptionNote": "Live voice always uses the local MLX Whisper Small model');
  rejectText('components/SettingsModal.tsx', 'MLX Whisper Large Turbo');
  rejectText('components/SettingsModal.tsx', 'sttProfile');
  requireText('components/SettingsModal.tsx', "t('voiceSettingsNote')");
  requireText('messages/en.json', '"voiceSettingsNote": "Connect in Cortex Browser, sign in once');
  requireText('components/SessionsApp.tsx', 'onStartVoiceAutoKeySetup={startVoiceTtsAutoKeySetup}');
  requireText('setup.command', 'step "Checking local Jarvis voice"');
  requireText('setup.command', 'step "Installing local Jarvis voice"');
  requireText('setup.command', 'VOICE_TTS_VENV="$VOICE_TTS_ROOT/.venv"');
  requireText('setup.command', 'POCKET_TTS_VERSION="2.1.0"');
  requireText('setup.command', '"pocket-tts==$POCKET_TTS_VERSION"');
  requireText('setup.command', '"$1" scripts/tts_pocket.py --prepare --check');
  requireText('setup.command', 'CORTEX_VOICE_TTS_BUNDLED_ASSET_DIR="$VOICE_TTS_BUNDLED_ASSET_DIR"');
  requireText('setup.command', 'rm -f "$LEGACY_KOKORO_HELPER"');
  requireText('setup.command', 'with ${VOICE_TTS_BASE_PY}…');
  rejectText('setup.command', '$VOICE_TTS_BASE_PY…');
  requireText('setup.command', 'CORTEX_VOICE_TTS_PYTHON="%s"');
  requireText('setup.command', 'CORTEX_VOICE_TTS_DAEMON_READY_TIMEOUT_MS');
  requireText('setup.command', 'CORTEX_VOICE_TTS_LOCAL_RESPONSE_TIMEOUT_MS');
  rejectText('setup.command', 'preparing the gated Pocket model');
  rejectText('setup.command', 'CORTEX_VOICE_TTS_REFERENCE_');
  requireText('setup.command', '[ -n "${SETUP_SKIP_INSTALL:-}" ] || [ -n "${CI:-}" ]');
  requireText('setup.ps1', "Step 'Local Pocket Jarvis voice runtime'");
  requireText('setup.ps1', "$pocketTtsVersion = '2.1.0'");
  requireText('setup.ps1', '"pocket-tts==$pocketTtsVersion"');
  requireText('setup.ps1', "'scripts\\tts_pocket.py') --prepare --check");
  requireText('setup.ps1', 'Remove-Item -LiteralPath $legacyKokoroHelper -Force -ErrorAction Stop');
  requireText('setup.ps1', '"CORTEX_VOICE_TTS_PYTHON=`"$voiceTtsPythonPath`""');
  requireText('setup.ps1', 'CORTEX_VOICE_TTS_DAEMON_READY_TIMEOUT_MS');
  requireText('setup.ps1', 'CORTEX_VOICE_TTS_LOCAL_RESPONSE_TIMEOUT_MS');
  requireText('setup.ps1', "CORTEX_VOICE_TTS_BUNDLED_ASSET_DIR");
  requireText('setup.ps1', "[Environment]::SetEnvironmentVariable($entry.Key, $entry.Value, 'Process')");
  rejectText('setup.ps1', 'preparing the gated Pocket model');
  rejectText('setup.ps1', 'CORTEX_VOICE_TTS_REFERENCE_');
  requireText('setup.ps1', '$env:SETUP_SKIP_INSTALL -or $env:CI');
  requireText('scripts/tts_pocket.py', 'def _load_release_model');
  requireText('scripts/tts_pocket.py', 'tts_model.load_model(config=temporary_path)');
  requireText('scripts/tts_pocket.py', 'os.environ["HF_HUB_OFFLINE"] = "1"');
  rejectText('scripts/tts_pocket.py', 'TTSModel.load_model(language="english")');
  requireText('scripts/provision-pocket-model.mjs', "export const POCKET_MODEL_BYTES = 219_029_196");
  requireText('scripts/provision-pocket-model.mjs', "export const POCKET_RELEASE_ASSET = 'Pocket-English-model.tar.gz'");
  requireText('scripts/provision-pocket-model.mjs', 'Pocket release model verified');
  // The in-hook Pocket installer is replaced: "install local voice" now opens the shared voice gate prompt.
  requireText('components/voice-setup/useLocalVoiceInstall.ts', "request('tts', { force: true })");
  rejectText('components/voice-setup/useLocalVoiceInstall.ts', 'installTts');
  requireText('components/chat/composer/ChatComposer.tsx', 'useVoiceModelGateTrigger({');
  requireText('components/voice-model-gate/VoiceModelGatePrompt.tsx', '<CodexCliLoginCard');
  requireText('components/voice-model-gate/VoiceModelDownloadCard.tsx', "t('download', { size })");
  requireText('components/ChatView.tsx', 'starting: localVoiceRepairStarting,');
  requireText('components/ChatView.tsx', "aria-label={t('installingLocalJarvisVoice')}");
  requireText('messages/en.json', '"installingLocalJarvisVoice": "Installing local Jarvis voice..."');
  requireText('components/ChatView.tsx', 'const voiceCapabilityPromise = loadVoiceCapability({ warm: true })');
  requireText('components/ChatView.tsx', "if (options.warm) params.set('warm', '1');");
  requireText('app/api/voice/capability/route.ts', "url.searchParams.get('warm') === '1'");
  requireText('components/ChatView.tsx', 'await voiceCapabilityPromise;');
  requireText('components/ChatView.tsx', 'const localJarvisVoiceUnavailable');
  requireText('components/ChatView.tsx', 'shouldShowLocalJarvisVoiceStatus');
  rejectText('components/ChatView.tsx', 'Install local Jarvis voice?');
  requireText('install.sh', 'POCKET_MODEL_REPOSITORY="thisiscortex/pocket-tts-model-weight-dist"');
  requireText('install.sh', 'POCKET_MODEL_RELEASE_TAG="pocket-tts-v2.1.0-english-1"');
  requireText('install.sh', 'POCKET_MODEL_RELEASE_ASSET_ID="494264404"');
  requireText('install.sh', 'dl_pocket_model "$WORK/$POCKET_MODEL_ASSET"');
  requireText('install.sh', 'releases/assets/${POCKET_MODEL_RELEASE_ASSET_ID}');
  requireText('install.ps1', "$POCKET_MODEL_REPOSITORY = 'thisiscortex/pocket-tts-model-weight-dist'");
  requireText('install.ps1', "$POCKET_MODEL_RELEASE_TAG = 'pocket-tts-v2.1.0-english-1'");
  requireText('install.ps1', "$POCKET_MODEL_ARCHIVE_SHA256 = 'f860e83a96349ea3d7cae1be278cc13af45a88f4be65eab2157d0030bb089dea'");
  requireText('install.ps1', 'Dl-PocketModel $pocketArchive');
  requireText('install.ps1', 'releases/download/$POCKET_MODEL_RELEASE_TAG/$POCKET_MODEL_ASSET');
  requireText('install.ps1', 'Assert-InstallerArtifact -Path $dest -ExpectedHash $POCKET_MODEL_ARCHIVE_SHA256');
  // Pocket's 219 MB model is downloaded on demand, never bundled; Qwen3-TTS is gone entirely.
  requireText('electron/copy-assets.mjs', "path.join('voice-assets', 'pocket-model', 'english.yaml')");
  requireText('electron/copy-assets-policy.js', "path.basename(source) === 'model.safetensors'");
  rejectText('electron/copy-assets-policy.js', 'tts_qwen');
  requireText('setup.ps1', '[Net.SecurityProtocolType]::Tls12');
  requireText('install.sh', 'CORTEX_OPENAI_API_KEY|OPENAI_API_KEY');
  requireText('install.sh', "PRESERVED_CONFIG_KEYS='PYTHON_BIN|");
  requireText('install.sh', 'CORTEX_VOICE_TTS_PYTHON');
  requireText('install.sh', 'CORTEX_VOICE_TTS_DAEMON_READY_TIMEOUT_MS');
  requireText('install.sh', 'CORTEX_VOICE_TTS_BUNDLED_ASSET_DIR="$APP_PATH/Contents/Resources/standalone/scripts/voice-assets"');
  requireText('install.ps1', 'CORTEX_OPENAI_API_KEY|OPENAI_API_KEY');
  requireText('install.ps1', "PreservedConfigPattern = 'PYTHON_BIN|");
  requireText('install.ps1', 'CORTEX_VOICE_TTS_PYTHON');
  requireText('install.ps1', 'CORTEX_VOICE_TTS_DAEMON_READY_TIMEOUT_MS');
  requireText('lib/app-updater.ts', "{ match: 'Checking local Jarvis voice', progress: 74, label: 'Checking local Jarvis voice' }");
  requireText('lib/app-updater.ts', "{ match: 'Installing local Jarvis voice', progress: 76, label: 'Installing local Jarvis voice' }");
  requireText('install.ps1', "CORTEX_VOICE_TTS_BUNDLED_ASSET_DIR");
  requireText('scripts/tts_pocket.py', 'POCKET_TTS_VERSION = "2.1.0"');
  requireText('scripts/tts_pocket.py', 'BUNDLED_VOICE_STATE_SHA256');
  requireText('scripts/tts_pocket.py', 'def _provision_clone()');
  requireText('scripts/tts_pocket.py', 'tts_model.load_model(config=temporary_path)');
  requireText('scripts/tts_pocket.py', 'generate_audio_stream');
  requireText('scripts/tts_pocket.py', 'os.chmod(temporary, 0o600)');
  requireText('scripts/tts_pocket.py', 'HF_HUB_OFFLINE');
  requireText('scripts/tts_pocket.py', 'if args.check or args.prepare:');
  rejectText('scripts/tts_pocket.py', 'CORTEX_VOICE_TTS_REFERENCE_');
  const jarvisVoiceStatePath = path.join(root, 'scripts/voice-assets/jarvis-pocket.safetensors');
  const jarvisVoiceState = fs.statSync(jarvisVoiceStatePath);
  assert.ok(jarvisVoiceState.isFile() && jarvisVoiceState.size > 1_000_000);
  assert.equal(
    createHash('sha256').update(fs.readFileSync(jarvisVoiceStatePath)).digest('hex'),
    '3df5a2355cb6fa1fda5408d9099000ea966b741730ee320f6e6aadd4d7df75e5',
  );
  requireText('scripts/voice-assets/pocket-model/english.yaml', '__CORTEX_POCKET_MODEL__');
  assert.ok(!fs.existsSync(path.join(root, 'scripts/voice-assets/jarvis-reference.wav')));
  assert.ok(!fs.existsSync(path.join(root, 'scripts/voice-assets/jarvis-reference.txt')));
  requireText('.github/workflows/release.yml', 'node scripts/build-support-bundle.mjs support.tar.gz');
  requireText('.github/workflows/release-windows.yml', '.\\release-windows-local.ps1');
  requireText('release-windows-local.ps1', 'node scripts/build-support-bundle.mjs $SupportPath');
  requireText('scripts/build-support-bundle.mjs', "'setup.command', 'start.command', 'codex-email.sh'");
  requireText('scripts/build-support-bundle.mjs', "'setup.ps1', 'start.cmd'");
  requireText('scripts/build-support-bundle.mjs', 'policy.shouldCopyScriptAsset');
  requireText('electron/copy-assets-policy.js', "path.basename(source) === 'model.safetensors'");
  requireText('electron/copy-assets-policy.js', "path.basename(source) === 'tokenizer.model'");
  rejectText('.github/workflows/release.yml', 'Package Pocket model asset');
  rejectText('.github/workflows/release-windows.yml', 'Package Pocket model asset');
  requireText('lib/voice/tts/pcm-tts.ts', 'const TTS_RESPONSE_TIMEOUT_MS = 10_000');
  requireText('lib/voice/tts/pcm-tts.ts', 'const TTS_FIRST_AUDIO_TIMEOUT_MS = 10_000');
  requireText('lib/voice/tts/pcm-tts.ts', 'const STREAMING_PREFERRED_CHUNK_CHARS = 480');
  requireText('lib/voice/tts/pcm-player.ts', 'const JARVIS_CALM_TEMPO = 0.85');
  requireText('lib/voice/tts/pcm-player.ts', "import('@soundtouchjs/audio-worklet')");
  requireText('lib/voice/tts/pcm-player.ts', "new URL('@soundtouchjs/audio-worklet/processor', import.meta.url)");
  requireText('lib/voice/tts/pcm-player.ts', 'source.playbackRate.value = JARVIS_CALM_TEMPO;');
  requireText('package.json', '"@soundtouchjs/audio-worklet": "2.1.0"');
  requireText('lib/voice/tts/pcm-tts.ts', 'private activeRequest: AbortController | null = null;');
  requireText('lib/voice/tts/pcm-tts.ts', 'this.activeRequest?.abort();');
  rejectText('lib/voice/tts/web-speech.ts', 'speechSynthesis');
  rejectText('lib/voice/tts/web-speech.ts', 'SpeechSynthesisUtterance');
  rejectText('lib/voice/tts/pcm-tts.ts', 'activateFallback');
  requireText('components/ChatView.tsx', 'voicePlayback.isDuplex()');
  requireText('components/ChatView.tsx', "ui('copySetupLink')");
  requireText('components/ChatView.tsx', "liveVoiceState !== 'idle' && liveVoiceState !== 'error'");
  requireText('components/ChatView.tsx', 'className="composer-live-voice-stop"');
  requireText('components/ChatView.tsx', 'onRealtimeVoiceCallStopped={onRealtimeVoiceCallStopped}');
  requireText('lib/voice/codex-realtime-protocol.ts', 'flushTranscriptTailOnSessionEnd: false');
  // The handoff now carries the sticky-routing flag, so a browser follow-up
  // that names neither the browser nor a navigate verb still reaches the relay.
  requireText('lib/voice/codex-realtime-session.ts', 'nativeBrowserRelayHandoff(params.item, {');
  requireText('lib/voice/codex-realtime-session.ts', 'browserEngaged: session.nativeBrowserEngaged');
  requireText('lib/voice/codex-realtime-session.ts', 'session.nativeBrowserEngaged = true');
  requireText('lib/voice/codex-realtime-session.ts', 'runNativeBrowserRelay(session, browserRelay)');
  rejectText('lib/session-settings.ts', 'voiceLanguage');
  rejectText('components/SessionsApp.tsx', 'voiceLanguagePreference');
  rejectText('app/api/session/[slug]/[sessionId]/route.ts', 'settings.voiceLanguage');
  requireText('app/api/session/[slug]/[sessionId]/route.ts', 'settings.voiceNarration');
}

function verifyVoiceTtsConfig(): void {
  const envKeys = [
    'CORTEX_OPENAI_API_KEY',
    'OPENAI_API_KEY',
    'CORTEX_ELEVENLABS_API_KEY',
    'ELEVENLABS_API_KEY',
    'CORTEX_VOICE_TTS_PROVIDER',
    'CORTEX_STT_PROFILE',
  ];
  const previous = new Map(envKeys.map((key) => [key, process.env[key]]));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-voice-tts-'));
  const file = path.join(dir, '.cortex-ai-sessions-w3i.env');
  try {
    for (const key of envKeys) delete process.env[key];
    fs.writeFileSync(file, [
      'CORTEX_PROJECT_DIR=/tmp/cortex',
      'OPENAI_API_KEY=external-openai-1234',
      '',
    ].join('\n'));

    let view = readVoiceTtsConfig(file);
    assert.equal(view.openai.configured, true);
    assert.equal(view.openai.source, 'external-env');
    assert.equal(view.openai.suffix, '1234');
    assert.equal(view.elevenlabs.configured, false);
    assert.equal(process.env.OPENAI_API_KEY, 'external-openai-1234');

    fs.appendFileSync(file, 'CORTEX_STT_PROFILE=accuracy\n');
    process.env.CORTEX_STT_PROFILE = 'accuracy';
    view = saveVoiceTtsConfig({ provider: 'elevenlabs', elevenLabsApiKey: 'el-secret-5678' }, file);
    assert.equal(view.provider, 'elevenlabs');
    assert.equal(view.providerSource, 'managed');
    assert.deepEqual(view.elevenlabs, { configured: true, suffix: '5678', source: 'managed' });
    assert.equal(process.env.CORTEX_ELEVENLABS_API_KEY, 'el-secret-5678');
    const raw = fs.readFileSync(file, 'utf8');
    assert.ok(raw.includes('CORTEX_PROJECT_DIR=/tmp/cortex'));
    assert.ok(raw.includes('OPENAI_API_KEY=external-openai-1234'));
    assert.ok(raw.includes('CORTEX_ELEVENLABS_API_KEY=el-secret-5678'));
    assert.ok(!raw.includes('CORTEX_STT_PROFILE'));
    assert.equal(process.env.CORTEX_STT_PROFILE, undefined);

    view = saveVoiceTtsConfig({ provider: 'auto', clearElevenLabsApiKey: true }, file);
    assert.equal(view.provider, 'auto');
    assert.equal(view.elevenlabs.configured, false);
    assert.equal(process.env.CORTEX_ELEVENLABS_API_KEY, undefined);
    assert.equal(view.openai.configured, true);
    assert.throws(() => saveVoiceTtsConfig({ provider: 'bad' }, file), /provider must be/);
    assert.throws(() => saveVoiceTtsConfig({ sttProfile: 'accuracy' }, file), /sttProfile is no longer configurable/);
    assert.throws(() => saveVoiceTtsConfig({ openaiApiKey: 'bad\nkey' }, file), /single line/);
  } finally {
    for (const key of envKeys) {
      const value = previous.get(key);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function verifyVoiceApiKeyAutomation(): void {
  const { __browserTestUtils } = require('../electron/internal-browser-main.js') as {
    __browserTestUtils: {
      isElevenLabsVoiceKeyLoginNavigationUrl(url: string): boolean;
      shouldKeepElevenLabsVoiceKeyLoginInTab(
        flow: { provider: string; pageId: string } | null,
        page: { id: string; popup?: boolean } | null,
      ): boolean;
      shouldOpenElevenLabsVoiceKeyLoginInPopup(
        flow: { provider: string; pageId: string } | null,
        page: { id: string; popup?: boolean } | null,
        url: string,
      ): boolean;
    };
  };
  const automation = require('../electron/voice-api-key-automation.js') as {
    providerPlan(provider: string): { openUrl: string; origins: string[] } | null;
    pageOriginAllowed(url: string, plan: { origins: string[] }): boolean;
    normalizeCapturedKey(provider: string, value: string): string;
    openAiConfirmExpression(): string;
    setupExpression(provider: string, attempts: string[]): string;
  };
  for (const provider of ['openai', 'elevenlabs']) {
    const plan = automation.providerPlan(provider);
    assert.ok(plan, `${provider} API-key plan is required`);
    assert.equal(automation.pageOriginAllowed(plan.openUrl, plan), true);
    assert.equal(automation.pageOriginAllowed(`${plan.origins[0]}/settings/unrelated`, plan), false);
    const expression = automation.setupExpression(provider, []);
    assert.ok(expression.includes('driveVoiceApiKeySetup'));
    if (provider === 'openai') {
      assert.ok(expression.includes('open-openai-project-picker'));
      assert.ok(expression.includes('select-openai-project'));
      assert.ok(expression.includes('select\\s+project'));
      assert.ok(expression.includes('pointerClick'));
      assert.ok(expression.includes('selectFirstNativeProject'));
      assert.ok(expression.includes('default project'));
    } else {
      assert.ok(expression.includes('restrict-elevenlabs-key'));
      assert.ok(expression.includes('button[role="tab"]'));
      assert.ok(expression.includes('content-access'));
      assert.ok(expression.includes('scrollIntoView'));
      assert.ok(expression.includes('copy to clipboard'));
      assert.ok(expression.includes('Cortex Voice TTS'));
    }
  }
  assert.ok(automation.normalizeCapturedKey('openai', 'sk-proj-abcdefghijklmnopqrstuvwxyz_0123456789'));
  assert.ok(automation.openAiConfirmExpression().includes('create secret key'));
  assert.ok(automation.normalizeCapturedKey('elevenlabs', 'sk_abcdefghijklmnopqrstuvwxyz_0123456789'));
  assert.equal(automation.normalizeCapturedKey('openai', 'unrelated-token'), '');
  assert.equal(__browserTestUtils.shouldKeepElevenLabsVoiceKeyLoginInTab(
    { provider: 'elevenlabs', pageId: '42' },
    { id: '42' },
  ), true);
  assert.equal(__browserTestUtils.shouldKeepElevenLabsVoiceKeyLoginInTab(
    { provider: 'openai', pageId: '42' },
    { id: '42' },
  ), false);
  assert.equal(__browserTestUtils.shouldKeepElevenLabsVoiceKeyLoginInTab(
    { provider: 'elevenlabs', pageId: '42' },
    { id: '43' },
  ), false);
  assert.equal(__browserTestUtils.shouldKeepElevenLabsVoiceKeyLoginInTab(
    { provider: 'elevenlabs', pageId: '42' },
    { id: '42', popup: true },
  ), false);
  assert.equal(__browserTestUtils.shouldOpenElevenLabsVoiceKeyLoginInPopup(
    { provider: 'elevenlabs', pageId: '42' },
    { id: '42' },
    'https://accounts.google.com/o/oauth2/auth',
  ), true);
  assert.equal(__browserTestUtils.shouldOpenElevenLabsVoiceKeyLoginInPopup(
    { provider: 'elevenlabs', pageId: '42' },
    { id: '42' },
    'https://example.com/login',
  ), false);
  assert.equal(__browserTestUtils.isElevenLabsVoiceKeyLoginNavigationUrl('https://elevenlabs.io/__/auth/handler?apiKey=redacted'), true);
  assert.equal(__browserTestUtils.isElevenLabsVoiceKeyLoginNavigationUrl('https://accounts.google.com/o/oauth2/auth'), true);
  assert.equal(__browserTestUtils.isElevenLabsVoiceKeyLoginNavigationUrl('https://example.com/login'), false);
requireText('electron/internal-browser-main.js', "case 'setup-voice-api-key':");
requireText('components/SettingsModal.tsx', "t('filterNote')");
requireText('messages/en.json', '"filterNote": "Controlled automatically by the selected Cortex or Jarvis personality."');
  requireText('components/session-workspace/ModalsContainer.tsx', 'voiceFilterForRealtimePersona(props.selectedVoicePersona, props.voiceFilter)');
  requireText('app/api/voice/realtime/start/route.ts', 'voiceFilterForRealtimePersona(voicePersona, voiceFilter)');
  requireText('app/api/voice/capability/route.ts', 'voiceFilterForRealtimePersona(');
requireText('components/SettingsModal.tsx', "aria-label={t('personalityAriaLabel')}");
requireText('messages/en.json', '"personalityAriaLabel": "Realtime voice personality"');
requireText('components/SettingsModal.tsx', "t('cortexPromptLabel')");
requireText('messages/en.json', '"cortexPromptLabel": "Cortex personality prompt"');
requireText('components/SettingsModal.tsx', "t('liveVoiceNoteGlobal')");
requireText('messages/en.json', '"liveVoiceNoteGlobal": "Choose the default personality and audio treatment now.');
requireText('components/SessionsApp.tsx', 'defaultRealtimeVoicePersona: patch.voicePersona');
requireText('lib/settings.ts', 'defaultRealtimeVoicePersona: RealtimePersonaId;');
requireText('app/api/settings/route.ts', "defaultRealtimeVoicePersona must be cortex or jarvis");
requireText('app/api/voice/realtime/start/route.ts', 'speechPrompt: [');
requireText('app/api/voice/realtime/start/route.ts', 'composeRealtimePrompt(voicePersona, cortexVoicePrompt, {');
requireText('app/api/voice/realtime/start/route.ts', "progressDelivery: realtimeHandoffModeFromEnv() === 'commentary' ? 'native' : 'host'");
requireText('app/api/session/[slug]/[sessionId]/route.ts', 'updateRealtimePersonality(');
requireText('app/api/session/[slug]/[sessionId]/route.ts', 'setScopedSessionSettings(identity, previousSettings);');
requireText('components/ChatView.tsx', 'liveVoiceCallPersonaRef.current ?? normalizeRealtimePersona(voicePersona)');
requireText('components/ChatView.tsx', '!voiceSessionId?.trim() && liveVoiceCallPersona');
requireText('components/SessionsApp.tsx', 'setVoicePersona(normalizeRealtimePersona(adoptedSessionData.settings?.voicePersona));');
rejectText('components/SessionsApp.tsx', 'if (patch.voicePersona !== undefined) setVoicePersona(patch.voicePersona);');
rejectText('lib/voice/approval.ts', '${approval.title}');
  requireText('electron/internal-browser-main.js', "'internal-browser:voice-api-key-created'");
  requireText('electron/internal-browser-main.js', "type: 'mouseDown'");
  requireText('electron/internal-browser-main.js', "keyEventsFor('ArrowDown')");
  requireText('electron/internal-browser-main.js', 'voiceApiKeyOpenAiConfirmExpression()');
  requireText('electron/internal-browser-main.js', 'shouldOpenElevenLabsVoiceKeyLoginInPopup(voiceApiKeyFlow, page, targetUrl)');
  requireText('electron/internal-browser-main.js', "popupWindowOptions({ title: 'ElevenLabs Login',");
  requireText('electron/voice-api-key-automation.js', "folded(element.innerText || element.textContent) === 'create secret key'");
  requireText('electron/voice-api-key-automation.js', "scope.querySelectorAll('.api-key-entity-select span')");
  requireText('electron/preload.js', 'onVoiceApiKeyCreated:');
  requireText('components/SessionsApp.tsx', "action: 'setup-voice-api-key'");
  assert.equal(internalBrowserActionDefinition('setup-voice-api-key')?.exposure, 'server-only',
    'voice key setup must remain a product-only browser action');
  requireText('app/api/internal-browser/route.ts', "throw new BrowserRouteError('Cortex Browser requires the Cortex desktop app.', 503)");
}

function verifyReleaseSttProvisioning(): void {
  if (process.platform === 'win32') return;
  const python = spawnSync('python3', ['-c', 'import sys; print(sys.executable)'], {
    encoding: 'utf8',
  });
  assert.equal(python.status, 0, python.stderr || 'python3 is required for the STT provisioner test');
  const pythonBin = python.stdout.trim();
  assert.ok(path.isAbsolute(pythonBin));
  const daemonSelfTest = spawnSync(pythonBin, [path.join(root, 'scripts', 'stt_daemon.py'), '--self-test'], {
    encoding: 'utf8',
  });
  assert.equal(daemonSelfTest.status, 0, daemonSelfTest.stderr || daemonSelfTest.stdout);
  assert.match(daemonSelfTest.stdout, /"type":"self_test","ok":true/);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-stt-provision-'));
  const runtime = path.join(dir, 'voice-stt');
  const daemon = path.join(dir, 'fake-stt-daemon.py');
  const fallbackRuntime = path.join(dir, 'voice-stt-fallback');
  const fallbackDaemon = path.join(dir, 'fake-fallback-stt-daemon.py');
  const unreadyRuntime = path.join(dir, 'voice-stt-unready');
  const unreadyDaemon = path.join(dir, 'fake-unready-stt-daemon.py');
  const fakeBin = path.join(dir, 'bin');
  try {
    fs.mkdirSync(fakeBin);
    fs.writeFileSync(path.join(fakeBin, 'sleep'), '#!/bin/sh\nexit 0\n', { mode: 0o700 });
    const fixtureEnv = {
      ...process.env,
      PATH: `${fakeBin}:${process.env.PATH || ''}`,
      CORTEX_STT_ENGINE: 'mlx',
    };

    // Start from a legacy virtual environment and stale marker. A real app
    // update must refresh this existing state, not only provision a clean one.
    const legacyVenv = spawnSync(pythonBin, ['-m', 'venv', runtime], { encoding: 'utf8' });
    assert.equal(legacyVenv.status, 0, legacyVenv.stderr || legacyVenv.stdout);
    fs.writeFileSync(path.join(runtime, 'release-provisioned'), 'engine=whisper\nrelease=legacy\n');
    fs.writeFileSync(daemon, [
      'import json',
      'import os',
      'import sys',
      'engine = os.environ["CORTEX_STT_ENGINE"]',
      'model = "mlx-community/whisper-small-mlx" if engine == "mlx" else "small"',
      'if sys.argv[1:] == ["--install"]:',
      '    print(json.dumps({"type": "install_complete", "engine": engine, "model": model}, separators=(",", ":")))',
      'else:',
      '    print(json.dumps({"type": "ready", "engine": engine, "model": model}, separators=(",", ":")))',
      '',
    ].join('\n'));
    const result = spawnSync('bash', [
      path.join(root, 'scripts/provision-realtime-stt.sh'),
      runtime,
      pythonBin,
      daemon,
      'cortex-v-test',
    ], {
      cwd: root,
      encoding: 'utf8',
      timeout: 30_000,
      env: fixtureEnv,
    });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.match(result.stdout, /mlx speech model 'mlx-community\/whisper-small-mlx' is installed and ready/);
    assert.equal(fs.statSync(runtime).mode & 0o777, 0o700);
    assert.equal(fs.statSync(path.join(runtime, 'release-provisioned')).mode & 0o777, 0o600);
    assert.equal(fs.readFileSync(path.join(runtime, 'release-provisioned'), 'utf8'), [
      'engine=mlx',
      'model=mlx-community/whisper-small-mlx',
      'release=cortex-v-test',
      '',
    ].join('\n'));

    const update = spawnSync('bash', [
      path.join(root, 'scripts/provision-realtime-stt.sh'),
      runtime,
      pythonBin,
      daemon,
      'cortex-v-upgrade',
    ], {
      cwd: root,
      encoding: 'utf8',
      timeout: 30_000,
      env: { ...fixtureEnv, CORTEX_STT_ENGINE: 'whisper' },
    });
    assert.equal(update.status, 0, update.stderr || update.stdout);
    assert.match(update.stdout, /whisper speech model 'small' is installed and ready/);
    assert.equal(fs.readFileSync(path.join(runtime, 'release-provisioned'), 'utf8'), [
      'engine=whisper',
      'model=small',
      'release=cortex-v-upgrade',
      '',
    ].join('\n'));

    // A permanent MLX package/model failure must transparently select and
    // persist the managed OpenAI Whisper fallback rather than failing setup.
    fs.writeFileSync(fallbackDaemon, [
      'import json',
      'import os',
      'import sys',
      'engine = os.environ["CORTEX_STT_ENGINE"]',
      'model = "mlx-community/whisper-small-mlx" if engine == "mlx" else "small"',
      'if sys.argv[1:] == ["--install"] and engine == "mlx":',
      '    print(json.dumps({"type": "install_error", "engine": engine, "error": "fixture MLX failure"}, separators=(",", ":")))',
      '    raise SystemExit(1)',
      'event = "install_complete" if sys.argv[1:] == ["--install"] else "ready"',
      'print(json.dumps({"type": event, "engine": engine, "model": model}, separators=(",", ":")))',
      '',
    ].join('\n'));
    const fallback = spawnSync('bash', [
      path.join(root, 'scripts/provision-realtime-stt.sh'),
      fallbackRuntime,
      pythonBin,
      fallbackDaemon,
      'cortex-v-fallback',
    ], {
      cwd: root,
      encoding: 'utf8',
      timeout: 30_000,
      env: fixtureEnv,
    });
    assert.equal(fallback.status, 0, fallback.stderr || fallback.stdout);
    assert.match(fallback.stderr, /MLX setup\/readiness failed; falling back to managed OpenAI Whisper small/);
    assert.match(fallback.stdout, /whisper speech model 'small' is installed and ready/);
    assert.equal(fs.readFileSync(path.join(fallbackRuntime, 'release-provisioned'), 'utf8'), [
      'engine=whisper',
      'model=small',
      'release=cortex-v-fallback',
      '',
    ].join('\n'));

    fs.writeFileSync(unreadyDaemon, [
      'import json',
      'import os',
      'import sys',
      'engine = os.environ["CORTEX_STT_ENGINE"]',
      'event = "install_complete" if sys.argv[1:] == ["--install"] else "startup_error"',
      'print(json.dumps({"type": event, "engine": engine}, separators=(",", ":")))',
      '',
    ].join('\n'));
    const unready = spawnSync('bash', [
      path.join(root, 'scripts/provision-realtime-stt.sh'),
      unreadyRuntime,
      pythonBin,
      unreadyDaemon,
      'cortex-v-test',
    ], {
      cwd: root,
      encoding: 'utf8',
      timeout: 30_000,
      env: fixtureEnv,
    });
    assert.notEqual(unready.status, 0);
    assert.match(unready.stderr, /did not report ready/);
    assert.match(unready.stderr, /MLX setup\/readiness failed; falling back/);
    assert.equal(fs.existsSync(path.join(unreadyRuntime, 'release-provisioned')), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

verifySpeechOutput();
verifySubagentVoiceContinuation();
verifyCrossProviderSpeechSessionContext();
verifyCaptureContinuation();
verifyBridgeGuards();
verifyNarration();
verifyVoiceRouting();
verifyAssetsAndContracts();
const computerVoice = spawnSync(process.execPath, ['scripts/verify-realtime-computer-control.ts'], {
  cwd: root, encoding: 'utf8', timeout: 30_000,
});
assert.equal(computerVoice.status, 0, computerVoice.error?.message || computerVoice.stderr);
verifyVoiceTtsConfig();
verifyVoiceApiKeyAutomation();
verifyReleaseSttProvisioning();
console.log('realtime-voice verification passed');
