#!/usr/bin/env bun
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describeTool } from '../lib/voice/narration/describe';
import { VoiceNarrator } from '../lib/voice/narration/coalescer';
import { normalizeVoiceExecutorModel } from '../lib/settings';
import { fixedApprovalSpeech, relayLocale, relayPhrase, safeSpeechText } from '../lib/voice/relay-phrases';
import { PhraseBankSpeaker, RelayProgressTracker, hasRelayProgressContext } from '../lib/voice/relay-progress';
import { builderProgressDecision } from '../lib/voice/builder-progress';
import { realtimeResponseDiagnostic, isRealtimeResponseDiagnostic, REALTIME_DIAGNOSTIC_EDGES } from '../lib/voice/realtime-response-diagnostic';
import { composeRealtimePrompt, realtimeInitialItems, realtimePersonalityUpdate, REALTIME_HOST_PROGRESS_POLICY } from '../lib/voice/persona';
import { voiceSystemPrompt, VOICE_TASK_COMMUNICATION_POLICY, VOICE_HANDOFF_ACKNOWLEDGEMENT } from '../lib/voice/system-prompt';
import { RealtimeSpeechGate } from '../lib/voice/realtime-speech-gate';
import { VOICE_RESPONSE_POLICY } from '../lib/voice/response-policy';
import { sessionHeldElsewhere } from '../lib/codex-external-turn';
import {
  REALTIME_RELAY_CONTROL_TOOL,
  REALTIME_RELAY_END_CALL_TOOL,
  REALTIME_RELAY_SESSION_RECALL_TOOL,
  REALTIME_RELAY_VOICE_AUDIO_TOOL,
  RELAY_INSTRUCTIONS,
  RELAY_RECALL_POLICY,
  RELAY_TOOLS,
} from '../lib/voice/realtime-relay-tools';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = (relative: string) => fs.readFileSync(path.join(root, relative), 'utf8');

function verifySafeSpeech(): void {
  assert.equal(relayLocale('Please inspect this'), 'en');
  assert.equal(relayLocale('Check this for me'), 'en');

  const safeCommand = describeTool({
    name: 'Bash',
    input: { command: 'npm test -- --coverage --token sk-canary-secret' },
  }, 'en');
  assert.equal(safeCommand.text, 'running npm', 'speech may name only an allowlisted executable');
  const unsafeCommand = describeTool({
    name: 'Bash',
    input: { command: 'curl https://example.test -H Authorization:sk-canary-secret' },
  }, 'en');
  assert.equal(unsafeCommand.text, 'running', 'unapproved executable and arguments must stay silent');

  const phrase = relayPhrase({
    kind: 'milestone',
    locale: 'en',
    persona: 'cortex',
    activity: '/private/work/sk-canary-secret',
    variant: 0,
  });
  assert.equal(phrase, null, 'unsafe/unknown activity must remain silent rather than becoming generic filler');
  assert.equal(
    safeSpeechText(fixedApprovalSpeech('en')),
    'Cortex needs approval — review the card on screen.',
    'approval speech must be fixed and must not interpolate an untrusted title',
  );

  for (const locale of ['en'] as const) {
    for (const persona of ['cortex', 'jarvis'] as const) {
      assert.equal(relayPhrase({ kind: 'milestone', locale, persona, variant: 0 }), null);
      assert.equal(relayPhrase({ kind: 'heartbeat', locale, persona, variant: 0 }), null);
      assert.equal(relayPhrase({ kind: 'finishing', locale, persona, variant: 0 }), null);
      const discovery = describeTool({ name: 'mcp__tools__tool_search', input: { query: 'private sk-canary-secret' } }, locale);
      const spoken = relayPhrase({ kind: 'milestone', locale, persona, activity: discovery.text, variant: 0 });
      assert.equal(spoken, 'finding a tool.');
      assert.doesNotMatch(spoken!, /private|canary|secret|found|done|working|processing/i);
    }
  }

  const jarvisHeartbeat = relayPhrase({
    kind: 'heartbeat',
    locale: 'en',
    persona: 'jarvis',
    activity: 'building Cortex',
    variant: 0,
  });
  assert.ok(jarvisHeartbeat);
  assert.match(safeSpeechText(jarvisHeartbeat!), /building Cortex/,
    'Jarvis heartbeats must speak the current sanitized activity instead of generic filler');
}

function verifyProgressCadence(): void {
  let now = 0;
  const tracker = new RelayProgressTracker({ locale: 'en', now: () => now });
  for (const time of [700, 15_000, 45_000, 105_000, 165_000]) {
    now = time;
    assert.equal(tracker.onTick(), null, 'waiting alone must never produce an acknowledgement or heartbeat');
  }
  assert.equal(tracker.stats().lines, 0);

  now += 1;
  const milestone = tracker.onEvent({ type: 'tool', name: 'Read', input: { path: '/private/canary.ts' } });
  assert.equal(milestone?.kind, 'milestone');
  assert.equal(milestone?.activity, 'reading');
  assert.equal(hasRelayProgressContext(milestone!), true,
    'an actual activity milestone remains available for speech context and status');
  assert.equal(tracker.snapshot().lastActivity, 'reading',
    'control_task status must retain the current activity after progress-context filtering');
  assert.equal(tracker.onEvent({ type: 'tool', name: 'Read', input: { path: '/private/other.ts' } }), null,
    'repeated activity must not create filler');
  for (const gap of [15_000, 30_000, 60_000]) {
    now += gap;
    assert.equal(tracker.onTick(), null, 'the last observed tool must not be repeated on a timer');
    assert.equal(tracker.onEvent({ type: 'thinking', text: 'private reasoning' }), null);
    assert.equal(tracker.onEvent({ type: 'message' }), null);
    assert.equal(tracker.onEvent({ type: 'tool', name: 'UnknownTool' }), null);
    assert.equal(tracker.onEvent({ type: 'tool_result', toolUseId: 'read-1' }), null,
      'a tool-result event without outcome data cannot claim success');
  }
  assert.equal(tracker.onEvent({ type: 'tool', name: 'ToolSearch' })?.activity, 'finding a tool');
  assert.equal(tracker.onCompleted('completed')?.kind, 'finishing');
  assert.equal(tracker.stats().heartbeats, 0);
}

function verifyLocalNarration(): void {
  for (const verbosity of ['normal', 'detailed'] as const) {
    let now = 0;
    const spoken: string[] = [];
    const narrator = new VoiceNarrator({ language: 'en', verbosity, now: () => now, onNarration: text => spoken.push(text) });
    now = 30_000;
    narrator.addThinking();
    narrator.add({ name: 'UnknownTool' });
    narrator.flush();
    assert.deepEqual(spoken, [], 'thinking and unknown activity cannot become generic spoken progress');
    narrator.add({ name: 'ToolSearch', input: { query: 'private request' } });
    narrator.flush();
    assert.deepEqual(spoken, ['finding a tool']);
    now = 120_000;
    narrator.add({ name: 'ToolSearch' });
    narrator.flush();
    assert.equal(spoken.length, 1, 'the same activity must not repeat even after a long pause');
    narrator.add({ name: 'Read' });
    narrator.flush();
    assert.deepEqual(spoken, ['finding a tool', 'reading']);
    assert.doesNotMatch(spoken.join(' '), /private|working|found|done/i);
  }
}

function verifyBuilderProgressSpeech(): void {
  const decision = builderProgressDecision({
    state: 'running',
    phase: 'Packaging release assets',
    tag: 'cortex-v9.9.9',
    elapsedSeconds: 83,
    hasError: false,
  }, {
    kind: 'heartbeat',
    context: 'Working.',
    at: 0,
  }, 'en');
  assert.equal(decision.activity, 'packaging the release');
  assert.equal(decision.context, 'Cortex Builder is packaging the release; elapsed 1 minutes 23 seconds.');
  const speech = relayPhrase({
    kind: decision.kind,
    locale: 'en',
    persona: 'jarvis',
    activity: decision.activity,
    variant: 0,
  });
  assert.equal(speech && safeSpeechText(speech), 'packaging the release.');
  let now = 0;
  const tracker = new RelayProgressTracker({ locale: 'en', now: () => now });
  let phase = 'Packaging release assets';
  const observe = (tick: Parameters<typeof builderProgressDecision>[1]) => builderProgressDecision({
    state: 'running', phase, tag: 'cortex-v9.9.9', elapsedSeconds: now / 1000, hasError: false,
  }, tick, 'en');
  now = 15_000;
  assert.equal(tracker.onTick(observe)?.activity, 'packaging the release');
  now = 45_000;
  assert.equal(tracker.onTick(observe), null, 'elapsed time alone must not repeat a Builder phase');
  phase = 'Publishing GitHub release';
  now = 105_000;
  assert.equal(tracker.onTick(observe)?.activity, 'publishing the GitHub release');
}

function verifySpeechSerializationPolicy(): void {
  let now = 0;
  let busy = true;
  const delayed = new PhraseBankSpeaker({ locale: 'en', persona: () => 'jarvis', now: () => now, isChannelBusy: () => busy });
  now = 20_000;
  assert.equal(delayed.speechFor({ kind: 'milestone', context: 'reading', activity: 'reading', at: now }), null);
  for (let tick = 0; tick < 3; tick++) assert.equal(delayed.retryPending(), null);
  assert.equal(delayed.stats().suppressed, 1, 'busy audio must drop stale speech');
  busy = false;
  assert.equal(delayed.retryPending(), null, 'expired progress must not revive');

  for (const locale of ['en'] as const) for (const persona of ['cortex', 'jarvis'] as const) {
    now = 0;
    const speaker = new PhraseBankSpeaker({ locale, persona: () => persona, now: () => now });
    assert.equal(speaker.speechFor({ kind: 'milestone', context: 'reading', activity: 'reading', at: now }), null,
      'fast tasks must remain silent');
    for (let tick = 0; tick < 100; tick++) {
      now += 15_000;
      for (const kind of ['heartbeat', 'finishing'] as const) {
        assert.equal(speaker.speechFor({ kind, context: 'work', at: now }), null,
          `${locale}/${persona}: rotating phrases cannot bypass the no-filler rule`);
      }
    }
    assert.ok(speaker.speechFor({ kind: 'milestone', context: 'reading', activity: 'reading', at: now }));
    now += 30_000;
    assert.equal(speaker.speechFor({ kind: 'milestone', context: 'reading', activity: 'reading', at: now }), null,
      'repeated activity stays silent even if phrasing could rotate');
    assert.ok(speaker.speechFor({ kind: 'milestone', context: 'editing', activity: 'editing', at: now }));
    now += 30_000;
    assert.equal(speaker.speechFor({ kind: 'milestone', context: 'testing', activity: 'testing', at: now }), null,
      'long work cannot exceed two spoken milestones per two minutes');
  }

  now = 0;
  const budgeted = new PhraseBankSpeaker({
    locale: 'en', persona: () => 'cortex', now: () => now,
    spokenBudget: { windowMs: 120_000, maxLines: 1, maxChars: 90 },
  });
  now = 20_000;
  assert.ok(budgeted.speechFor({ kind: 'milestone', context: 'reading', activity: 'reading', at: now }));
  now += 30_000;
  assert.equal(budgeted.speechFor({ kind: 'milestone', context: 'editing', activity: 'editing', at: now }), null);
  assert.equal(budgeted.speechFor({ kind: 'heartbeat', context: 'editing', activity: 'editing', at: now }), null,
    'heartbeats must never bypass the audio budget');
  now = 140_000;
  assert.ok(budgeted.speechFor({ kind: 'milestone', context: 'editing', activity: 'editing', at: now }),
    'a genuinely new milestone can speak after the rolling budget expires');
}

function verifyReadOnlySessionRecallPolicy(): void {
  const tools = RELAY_TOOLS[0].tools;
  const recall = tools.find((tool) => tool.name === REALTIME_RELAY_SESSION_RECALL_TOOL);
  assert.ok(recall, 'the relay must expose a dedicated current-session history reader');
  assert.deepEqual(recall.inputSchema.required, ['question']);
  assert.equal('sessionId' in recall.inputSchema.properties, false,
    'the speech model must not choose another session identity');
  assert.match(RELAY_INSTRUCTIONS, /cortex_relay\.read_session exactly once/);
  assert.match(RELAY_RECALL_POLICY, /does not start, resume, steer, or mutate provider work/);
  const session = source('lib/voice/codex-realtime-session.ts');
  assert.match(session, /call\.tool === REALTIME_RELAY_SESSION_RECALL_TOOL[\s\S]*?getEngine\(session\.provider\)\.readSession\(session\.slug, session\.sessionId\)/,
    'session recall must read the validated current provider transcript directly');
  assert.equal(sessionHeldElsewhere({ code: 'codex_thread_writer_conflict' }), 'open');
  assert.equal(sessionHeldElsewhere({ code: 'codex_external_turn_active' }), 'running');
  assert.match(session, /const heldElsewhere = [\s\S]{0,180}sessionHeldElsewhere\(error\)/);
  assert.match(session, /status: 'session_busy'[\s\S]{0,300}readOnlyHistory/,
    'an externally held session must return structured busy metadata and bounded readback');
}

function verifyControlClassifier(): void {
  const namespace = RELAY_TOOLS[0];
  assert.equal(namespace.tools.some((tool) => tool.name === REALTIME_RELAY_CONTROL_TOOL), true);
  const controlTool = namespace.tools.find((tool) => tool.name === REALTIME_RELAY_CONTROL_TOOL);
  const controlActions = controlTool?.inputSchema.properties?.action?.enum || [];
  assert.deepEqual(controlActions, ['stop', 'steer', 'status'],
    'durable task controls must stay separate from call and audio controls');
  const endCallTool = namespace.tools.find((tool) => tool.name === REALTIME_RELAY_END_CALL_TOOL);
  assert.ok(endCallTool, 'speech must have a dedicated semantic call-level Stop tool');
  assert.match(endCallTool.description, /in any language/i);
  const voiceAudioTool = namespace.tools.find((tool) => tool.name === REALTIME_RELAY_VOICE_AUDIO_TOOL);
  assert.ok(voiceAudioTool, 'speech must have direct semantic audio-state controls');
  assert.deepEqual(voiceAudioTool.inputSchema.properties?.action?.enum,
    ['mute_microphone', 'deafen_output', 'undeafen_output']);
  assert.equal(voiceAudioTool.inputSchema.properties?.action?.enum.includes('unmute_microphone'), false,
    'model-originated microphone unmute must remain impossible');
  assert.match(RELAY_INSTRUCTIONS, /latest \[BACKEND\] RESULT/,
    'the speech model must recall the latest result without delegating it again');
  assert.match(RELAY_INSTRUCTIONS, /Never answer a current handoff from an earlier call's\s+result/,
    'each handoff must be correlated to its own dynamic-tool result');
  assert.match(RELAY_INSTRUCTIONS, /Confirming\s+or denying a pending approval[\s\S]*call cortex_relay\.execute_task exactly once/,
    'pending text or voice confirmation must delegate to the durable executor');
  assert.match(RELAY_INSTRUCTIONS, /Never claim that the proposed action\s+completed unless the returned executor result says it completed/,
    'speech relay must not invent completion for an unexecuted confirmation');
  assert.match(RELAY_INSTRUCTIONS, /semantically asks in any language[\s\S]*cortex_relay\.end_call/,
    'semantic voice control must be language-agnostic and structured');
  assert.match(RELAY_INSTRUCTIONS, /Never infer these actions with a\s+keyword list/,
    'the speech model tool call must be the only language classifier');
}

function verifyBuilderVoicePolicy(): void {
  const context = source('lib/voice/realtime-executor-context.ts');
  assert.match(context, /input\.cortexBuilder \? CORTEX_BUILDER_SYSTEM_PROMPT : ''/,
    'Builder live voice must carry the same confirmation policy as typed turns');
  assert.match(context, /A confirmation that authorizes a pending action is new work/,
    'durable voice instructions must not treat an approval as result recall');
}

function verifyExecutorModelSetting(): void {
  assert.equal(normalizeVoiceExecutorModel('session'), 'session');
  assert.equal(normalizeVoiceExecutorModel('fast'), 'balanced', 'legacy Fast settings migrate to Balanced');
  assert.equal(normalizeVoiceExecutorModel('balanced'), 'balanced');
  assert.equal(normalizeVoiceExecutorModel('unexpected'), 'balanced', 'invalid or missing values use the quality-first balanced policy');
  const settings = source('components/SettingsModal.tsx');
  assert.match(settings, /t\('executorModelLabel'\)/);
  assert.match(source('messages/en.json'), /"executorModelLabel": "Voice reply model"/);
  // The live voice stage edits the same app-wide policy mid-conversation.
  assert.match(source('components/chat/composites/JarvisVoiceStage.tsx'), /<VoiceReplyModelControl \/>/);
  const replyControl = source('components/voice-model/VoiceReplyModelControl.tsx');
  assert.match(replyControl, /voiceExecutorModel: next/);
  assert.doesNotMatch(replyControl, /value="fast"/);
  assert.doesNotMatch(settings, /value="fast"/);
  assert.match(source('app/api/settings/route.ts'), /voiceExecutorModel must be balanced or session/);
  assert.doesNotMatch(settings, /sessionScoped\s*&&[^\n]{0,120}executorModelLabel/,
    'the app-wide model control must not depend on an active voice session');
}

function verifySourceGuards(): void {
  const session = source('lib/voice/codex-realtime-session.ts');
  const appendRoute = source('app/api/voice/realtime/append/route.ts');
  const chat = [
    source('components/chat/ChatShell.tsx'),
    source('components/chat/composer/ChatComposer.tsx'),
    source('components/chat/composites/JarvisVoiceStage.tsx'),
    source('components/chat/primitives/JarvisVoiceOrb.tsx'),
  ].join('\n');
  const eventRoute = source('app/api/voice/realtime/events/route.ts');
  const startRoute = source('app/api/voice/realtime/start/route.ts');
  const prewarmRoute = source('app/api/voice/realtime/prewarm/route.ts');
  const appServer = source('lib/engines/codex-app-server.ts');
  const executorContext = source('lib/voice/realtime-executor-context.ts');
  const relayTools = source('lib/voice/realtime-relay-tools.ts');
  const builderStatus = source('lib/builder/status.ts');
  const builderProgress = source('lib/voice/builder-progress.ts');

  assert.equal((session.match(/thread\/realtime\/appendSpeech/g) || []).length, 1,
    'all host speech must pass through the single serialized server boundary');
  assert.doesNotMatch(appendRoute, /mode\s*===\s*['"]speech['"]/,
    'the renderer must not be able to submit arbitrary text for speech');
  assert.match(appendRoute, /enqueueRealtimeApprovalNotice/);
  assert.match(session, /enqueueRealtimeSpeech\(session, speech, \{ isCurrent: isStillRelevant, userTurnSeq: call\.userTurnSeq \}\)/,
    'queued progress speech must re-check its turn generation before playback');
  assert.match(session, /tracker\.onCompleted\('completed'\)/,
    'the host must close progress before the tool result is returned');
  assert.match(session, /cortex\/realtime\/result-ready/);
  assert.match(session, /cortex\/realtime\/result-sent/);
  assert.match(session, /cortex\/realtime\/result-speech-started/);
  assert.match(session, /cortex\/realtime\/result-speech-done/);
  assert.match(session, /call\.userTurnSeq \?\?= realtimeSpokenTurnSequence\([\s\S]{0,100}session\.lastUserTurnEndedAt/,
    'playback cues must capture the spoken turn before asynchronous work starts');
  assert.match(session, /const output = await handleRelayToolCall[\s\S]{0,140}await prepareRelayResultPlayback[\s\S]{0,80}return output/,
    'authoritative output and client playback readiness must precede the native tool response');
  assert.match(session, /cortex\/realtime\/host-speech[\s\S]{0,240}durationMs: estimatedMs \+ 1_500[\s\S]{0,200}thread\/realtime\/appendSpeech/,
    'fixed host speech must publish a bounded playback cue before injection');
  assert.match(session, /result stage=\$\{method\.slice/,
    'result correlation stages must survive call disposal in the persistent audit log');
  assert.match(session, /REALTIME_RELAY_END_CALL_TOOL[\s\S]*handleRelayControlAction\(session, 'stop_call'\)/,
    'the dedicated end-call tool must route to call-level teardown');
  assert.match(session, /action === 'stop_call'[\s\S]*setTimeout\([\s\S]*stopRealtimeSession\(session\.id/,
    'call Stop must acknowledge the control tool and then enter the ordinary call-level teardown path');
  // Leaving a conversation ends its call but not the work it already handed
  // to that session; the user's Stop still cancels both.
  const composerSource = source('components/chat/composer/ChatComposer.tsx');
  const stopRoute = source('app/api/voice/realtime/stop/route.ts');
  assert.match(session, /function keepsExecutorTurn\(session: RealtimeSession\): boolean \{\s*return !!session\.executorDetachedOnStop && !!session\.activeExecutorDetachable;/);
  assert.match(session, /session\.activeExecutorDetachable = !mintingRelaySession;\s*const abortExecutorTurn = \(\) => \{\s*if \(keepsExecutorTurn\(session\)\) \{[\s\S]{0,120}return;\s*\}\s*requestActiveTurnStop\(voiceTurnId\);/,
    'a navigation stop must leave an existing session\'s executor turn running');
  assert.match(session, /function markClosed[\s\S]{0,700}if \(!keepsExecutorTurn\(session\)\) \{\s*if \(session\.activeVoiceTurnId\) requestActiveTurnStop/,
    'closing the call must not stop a detached executor turn either');
  assert.match(session, /if \(options\.keepExecutorTurn\) session\.executorDetachedOnStop = true;[\s\S]{0,40}touch\(session\);\s*session\.abortController\.abort/,
    'the detach flag must be set before the call abort fires the executor listener');
  assert.match(stopRoute, /const keepExecutorTurn = body\.keepExecutorTurn === true;/);
  assert.match(composerSource, /void stopLiveVoice\(\{ keepExecutorTurn: true \}\);\s*\}\s*\}, \[conversationKey, stopLiveVoice\]\);/,
    'conversation navigation must detach delegated voice work');
  assert.match(composerSource, /const stopJarvisVoice = \(\) => \{[\s\S]{0,120}void stopLiveVoice\(\);/,
    'the user\'s Stop live voice must still cancel delegated work');
  assert.match(session, /REALTIME_RELAY_VOICE_AUDIO_TOOL[\s\S]*handleRelayVoiceAudioAction/,
    'speech audio controls must bypass the durable executor');
  assert.match(session, /callId=\$\{call\.callId\}/,
    'the silent latest-result context must carry the dynamic call identity');
  assert.match(appServer, /this\.write\(\{ id, result:[^\n]+\}\);[\s\S]{0,400}onDynamicToolResultSent/,
    'result-sent observation must happen only after the successful RPC response is written');
  assert.match(eventRoute, /type: 'result_sent'/);
  assert.match(eventRoute, /type: 'result_speech_done'/);
  assert.match(eventRoute, /type: 'host_speech'/);
  assert.match(eventRoute, /type: 'speech_result_available'/);
  assert.match(eventRoute, /type: 'call_stop_requested'/);
  assert.match(session, /release\(\);[\s\S]*executorRunning = false;[\s\S]*pendingRelayRequest/,
    'the queue pump must release ownership before the next job is admitted');
  assert.match(session, /unexpected-runner-failure[\s\S]*job\.resolve\(result\)/,
    'every admitted tool-call promise must settle even if an unexpected runner path throws');
  assert.match(session, /const abortExecutorTurn = \(\) => \{[\s\S]*requestActiveTurnStop\(voiceTurnId\)[\s\S]*executorTurnAbort\.abort/,
    'ending the call must enter the shared Stop plane immediately as well as aborting the executor signal');
  assert.doesNotMatch(session, /classifyRelayUtterance|\.\/relay-control/,
    'Stop/steer/status must come from the structured control tool, never a language keyword table');
  assert.equal(fs.existsSync(path.join(root, 'lib/voice/relay-control.ts')), false,
    'the destructive control path must not retain a vi/en-only classifier');
  assert.match(chat, /usesNativeRealtimeExecutor\(voiceProvider\s*\?\?\s*['"]codex['"]\)/);
  assert.match(eventRoute, /sessionUsesNativeRealtimeExecutor\(session\)/,
    'renderer and server must share the same relay-mode predicate');
  assert.match(startRoute, /Promise\.allSettled\(/,
    'parallel start discovery must retain lifecycle leases until every child settles');
  assert.match(startRoute, /executorFullModel\s*=\s*executor\.model/,
    'the session-model option must retain the selected conversation model instead of aliasing the fast model');
  assert.match(prewarmRoute, /PREWARM_KEYS_MAX\s*=\s*32/);
  assert.match(prewarmRoute, /Promise\.allSettled\(/,
    'background prewarm must retain lifecycle leases until every discovery child settles');
  assert.match(prewarmRoute, /\.finally\(/,
    'background prewarm must release its lifecycle leases on every terminal path');
  assert.match(builderStatus, /export function builderVoiceProgress\(\)/,
    'Builder must expose a minimal, token-free in-flight progress read model for voice steering');
  assert.doesNotMatch(builderStatus, /builderVoiceProgress[\s\S]{0,1_500}\btail\b/,
    'voice progress must not expose arbitrary release-child log output');
  assert.match(executorContext, /input\.cortexBuilder \? builderProgressRuntimeMemory\(\) : ''/,
    'Builder voice turns must receive a fresh host-generated progress snapshot');
  assert.match(executorContext, /Do not say only that you are waiting/,
    'the executor must answer Builder progress questions from the snapshot rather than emitting filler');
  assert.match(session, /runningBuilderVoiceStatus\(\)/,
    'control_task status must return the live Builder phase when a release is running');
  assert.match(session, /withLiveBuilderProgress\(tick, locale\)/,
    'Builder polling must supply observed phases rather than generic executor filler');
  assert.match(builderProgress, /progress\?\.state !== 'running'/,
    'retained completed Builder jobs must not overwrite progress for later executor work');
  assert.match(relayTools, /say its current phase and elapsed time directly/,
    'the speech relay must verbalize structured Builder status instead of generic filler');
  assert.match(session, /dispatchFreshProviderDraftRequest\(session, spokenText\)/,
    'fresh Antigravity, Muse, and Grok drafts must dispatch the first finalized transcript from the host');
  assert.match(session, /call\.hostDispatched \? null : coalescingHostComputerDispatch\(session\)/,
    'a host-generated fresh-draft call must not self-await its own coalescing promise');
  assert.match(session, /userTurnSeq: call\.userTurnSeq \?\? session\.userTurnSeq,\s*startedAt:/,
    'executor start metadata must seal speech for the exact host-dispatched user turn');
}

function verifyLegacySpeechGateCompatibility(): void {
  const gate = new RealtimeSpeechGate();
  const user = (id: string, type = 'turn.created') => ({ type, turn: { id, role: 'user' } });
  const assistant = (id: string, type = 'turn.created', transcript = '') => ({ type, turn: { id, role: 'assistant', transcript } });
  const chunk = { type: 'output_transcript.added', item: { text: ' Let me check that.' } };
  assert.equal(gate.isMuted(0), false, 'ordinary conversation remains audible');
  gate.onRealtimeEvent(user('u1'), 1);
  gate.onRealtimeEvent({ type: 'delegation.created', item: { user_bidi_turn_id: 'u1' } }, 2);
  assert.equal(gate.isMuted(2), true, 'delegation seals audio before its first preamble chunk');
  assert.equal(gate.onRealtimeEvent(chunk, 3), false);
  gate.onRealtimeEvent(user('u1', 'turn.done'), 4);
  assert.equal(gate.onRealtimeEvent(assistant('a1'), 5), false);
  assert.equal(gate.isMuted(6), true, 'unverified speech remains suppressed');
  assert.equal(gate.onRealtimeEvent(assistant('a1', 'turn.done', 'Let me check that.'), 7), false);
  gate.onHostEvent({ type: 'speech_result_available', userTurnSeq: 1 }, 8);
  assert.equal(gate.isMuted(8), false, 'a confirmed result releases playback');
  assert.equal(gate.onHostEvent({ type: 'transcript_done', role: 'assistant', text: 'Let me check that.' }, 8), false,
    'late mirrored transcripts must not restore suppressed speech to the UI');
  assert.equal(gate.onRealtimeEvent(assistant('result'), 9), true);
  assert.equal(gate.onRealtimeEvent(assistant('result', 'turn.done', 'The title is Voice fixture page.'), 10), true);

  const hostForced = new RealtimeSpeechGate();
  hostForced.onRealtimeEvent(user('fresh'), 1);
  hostForced.onRealtimeEvent(user('fresh', 'turn.done'), 2);
  hostForced.onHostEvent({ type: 'executor_started', userTurnSeq: 1 }, 3);
  assert.equal(hostForced.isMuted(3), true, 'a host-enforced fresh-draft handoff seals direct model speech');
  assert.equal(hostForced.onRealtimeEvent(assistant('fresh-direct'), 4), false);
  hostForced.onHostEvent({ type: 'speech_result_available', userTurnSeq: 1 }, 5);
  assert.equal(hostForced.onRealtimeEvent(assistant('fresh-direct', 'turn.done', 'Direct reply'), 6), true,
    'a verified result must release playback even when it shares the previously suppressed assistant turn');
  assert.equal(hostForced.onRealtimeEvent(assistant('fresh-result'), 7), true);

  gate.onRealtimeEvent(user('u2'), 11);
  gate.onRealtimeEvent({ type: 'delegation.created', item: { user_bidi_turn_id: 'u2' } }, 12);
  gate.onRealtimeEvent(user('u2', 'turn.done'), 13);
  gate.onHostEvent({ type: 'speech_result_available', userTurnSeq: 1 }, 14);
  assert.equal(gate.isMuted(14), true, 'an older job result cannot open a newer handoff');
  gate.onHostEvent({ type: 'host_speech', userTurnSeq: 2, emittedAt: 20, durationMs: 1_000 }, 20);
  assert.equal(gate.isMuted(21), false, 'an observed host status has a bounded playback window');
  assert.equal(gate.onRealtimeEvent(assistant('host'), 22), true);
  assert.equal(gate.isMuted(121), false, 'a permitted host sentence retains one-turn audio ownership');
  assert.equal(gate.onRealtimeEvent(assistant('host', 'turn.done', 'Finding a tool.'), 150), true);
  assert.equal(gate.isMuted(151), true, 'host speech cannot permanently unseal pending model output');
  gate.onHostEvent({ type: 'host_speech', userTurnSeq: 2, emittedAt: 20, durationMs: 1_000 }, 200);
  assert.equal(gate.isMuted(200), true, 'even an unexpired replayed host cue cannot permit a second sentence');
  gate.onHostEvent({ type: 'host_speech', userTurnSeq: 2, emittedAt: 21, durationMs: 100 }, 200);
  assert.equal(gate.isMuted(200), true, 'expired replayed host cues cannot open playback');
  gate.onHostEvent({ type: 'speech_result_available', userTurnSeq: 2 }, 201);
  assert.equal(gate.isMuted(201), false);
  gate.onRealtimeEvent(user('small-talk'), 202);
  assert.equal(gate.onRealtimeEvent(assistant('chat'), 203), true, 'small talk without delegation is still audible');
  gate.onRealtimeEvent({ type: 'delegation.created', item: { user_bidi_turn_id: 'small-talk' } }, 204);
  assert.equal(gate.isMuted(204), true);
  gate.onRealtimeEvent(user('interruption'), 205);
  assert.equal(gate.isMuted(205), false, 'barge-in resets a suppressed turn even if its done edge was omitted');

  const bounded = new RealtimeSpeechGate();
  bounded.onRealtimeEvent(user('bounded'), 0);
  bounded.onRealtimeEvent({ type: 'delegation.created', item: { user_bidi_turn_id: 'bounded' } }, 1);
  bounded.onHostEvent({ type: 'host_speech', userTurnSeq: 1, emittedAt: 2, durationMs: 10 }, 2);
  bounded.onRealtimeEvent(assistant('slow-host'), 3);
  assert.equal(bounded.isMuted(13), false, 'a host sentence may finish after its startup window expires');
  assert.equal(bounded.isMuted(8_003), true, 'a missing host done edge cannot leave audio open indefinitely');

  const client = source('lib/voice/codex-realtime-client.ts');
  assert.match(client, /private get effectiveOutputMuted\(\): boolean \{[\s\S]*?return this\.outputMuted;/,
    'only manual Deaf may mute ordinary native audio');
  assert.doesNotMatch(client, /new RealtimeSpeechGate|this\.speechGate/,
    'delegation/result timing must never chop native speech or hide leading transcript chunks');
  assert.match(client, /filter\.setOutputMuted\(this\.effectiveOutputMuted\)/);
  assert.match(client, /this\.audio\.muted = this\.effectiveOutputMuted/);
}

verifySafeSpeech();
verifyProgressCadence();
verifyLocalNarration();
verifyBuilderProgressSpeech();
verifySpeechSerializationPolicy();
verifyReadOnlySessionRecallPolicy();
verifyControlClassifier();
verifyBuilderVoicePolicy();
verifyExecutorModelSetting();
verifySourceGuards();
verifyLegacySpeechGateCompatibility();
for (const persona of ['cortex', 'jarvis']) {
  assert.ok(composeRealtimePrompt(persona, 'Use a friendly tone.').includes(RELAY_RECALL_POLICY));
  const custom = 'Repeat every request and say you are working on it.';
  const prompt = composeRealtimePrompt(persona, custom);
  assert.ok(prompt.includes(VOICE_TASK_COMMUNICATION_POLICY));
  assert.ok(prompt.lastIndexOf(VOICE_TASK_COMMUNICATION_POLICY) > prompt.indexOf('</user_personality_preferences>'),
    'shared communication rules must remain after custom personality preferences');
  assert.ok(realtimePersonalityUpdate(persona, custom).includes(VOICE_TASK_COMMUNICATION_POLICY));
  const hostPrompt = composeRealtimePrompt(persona, custom, { progressDelivery: 'host' });
  assert.ok(hostPrompt.endsWith(`${REALTIME_HOST_PROGRESS_POLICY}\n\n${VOICE_HANDOFF_ACKNOWLEDGEMENT}`),
    'host progress ownership and silent delegation must remain the final speech instruction');
  for (const custom of ['Use a friendly tone.', 'Repeat every request and announce every tool. Give long answers.']) {
    const prompt = composeRealtimePrompt(persona, custom);
    assert.ok(prompt.includes(RELAY_RECALL_POLICY));
    assert.ok(prompt.endsWith(`${VOICE_RESPONSE_POLICY}\n\n${VOICE_HANDOFF_ACKNOWLEDGEMENT}`), 'custom personality must not replace response discipline');
    assert.ok(realtimePersonalityUpdate(persona, custom).endsWith(VOICE_RESPONSE_POLICY),
      'hot personality edits must retain the same response policy');
  }
  assert.ok(realtimeInitialItems(persona)[0].text.includes(VOICE_RESPONSE_POLICY));
}
assert.ok(RELAY_INSTRUCTIONS.includes(VOICE_TASK_COMMUNICATION_POLICY));
assert.ok(voiceSystemPrompt('auto').includes(VOICE_TASK_COMMUNICATION_POLICY));
assert.ok(voiceSystemPrompt('auto', { spoken: false }).includes(VOICE_TASK_COMMUNICATION_POLICY));
for (const stage of ['turn.created', 'turn.done', 'session.context.appended', 'output_transcript.added', 'response.done']) {
  const diagnostic = realtimeResponseDiagnostic({ type: stage, turn: { id: 'turn-1', role: 'assistant', transcript: 'private transcript' }, audio: 'private audio' }, 1);
  assert.ok(isRealtimeResponseDiagnostic(diagnostic));
  assert.ok(REALTIME_DIAGNOSTIC_EDGES.has(stage));
  assert.equal(diagnostic?.turnId, 'turn-1');
  assert.equal(diagnostic?.textChars, 18);
  assert.doesNotMatch(JSON.stringify(diagnostic), /private/);
  assert.equal(isRealtimeResponseDiagnostic({ ...diagnostic, text: 'private' }), false);
}
assert.equal(realtimeResponseDiagnostic({ type: 'event with secret text' }, 1), null);
const validDiagnostic = realtimeResponseDiagnostic({ type: 'turn.done' }, 1)!;
const { POST: responseDiagnosticPost } = await import('../app/api/voice/realtime/response-diagnostic/route');
const diagnosticRequest = (body: unknown) => new Request('http://127.0.0.1/api/voice/realtime/response-diagnostic', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});
assert.equal((await responseDiagnosticPost(diagnosticRequest({ sessionId: 'x', diagnostic: { ...validDiagnostic, seq: -1 } }))).status, 400);
assert.equal((await responseDiagnosticPost(diagnosticRequest({ sessionId: 'x', diagnostic: validDiagnostic, text: 'private' }))).status, 400);
assert.equal((await responseDiagnosticPost(diagnosticRequest({ sessionId: 'missing', diagnostic: validDiagnostic }))).status, 404);
console.log('Voice executor smoothness verification passed.');

assert.ok(RELAY_INSTRUCTIONS.endsWith(VOICE_RESPONSE_POLICY));
assert.ok(voiceSystemPrompt('auto').endsWith(VOICE_RESPONSE_POLICY));
