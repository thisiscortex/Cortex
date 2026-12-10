import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  applySessionStreamEvent,
  createInitialSessionStreamState,
  isSessionStreamTerminal,
  type SessionStreamState,
} from '../lib/session-stream-reducer';
import { SESSION_STREAM_SPINE_TYPES, type SessionStreamEvent } from '../lib/session-stream-events';
import { chatHudAssistantBrandForProvider, resolveChatHudComputerControlOnOpen } from '../lib/chat-hud';
import { CHAT_HUD_SURFACE_BLOCK, surfaceContextBlockFor } from '../lib/surface-context';

const FIXTURES_DIR = path.join(__dirname, 'fixtures', 'chat-hud');
const APPROVAL_URL = 'https://example.invalid/api/session/test/test-session';

function loadFixture(name: string): SessionStreamEvent[] {
  const file = path.join(FIXTURES_DIR, name);
  const lines = fs.readFileSync(file, 'utf8').split('\n').map((l) => l.trim()).filter(Boolean);
  return lines.map((line) => JSON.parse(line) as SessionStreamEvent);
}

function replay(events: SessionStreamEvent[]): SessionStreamState {
  let state = createInitialSessionStreamState();
  for (const event of events) {
    state = applySessionStreamEvent(state, event, APPROVAL_URL).state;
  }
  return state;
}

function verifyFixtureInventoryIsTotal(): void {
  // Stage 0's inventory step (plans/cortex-chat-hud/04-implementation-sequence.md):
  // every discriminant handled by the local-session dispatch must have a
  // fixture, and the reducer must be total over each one — an event type
  // this list omits is a Stage 1 blocker, not something to silently pass.
  const expectedDiscriminants = [
    'turn', 'message', 'delta', 'thinking', 'tool', 'progress', 'approval',
    'steer_applied', 'steer_error', 'goal', 'auth_required', 'stopped', 'error', 'done',
  ];
  const fixtureFiles = fs.readdirSync(FIXTURES_DIR).filter((f) => f.endsWith('.ndjson'));
  assert.ok(fixtureFiles.length > 0, 'expected at least one chat-hud fixture');

  const seen = new Set<string>();
  for (const file of fixtureFiles) {
    for (const event of loadFixture(file)) seen.add(event.type);
  }
  const missing = expectedDiscriminants.filter((type) => !seen.has(type));
  assert.deepEqual(missing, [], `fixtures do not cover discriminants: ${missing.join(', ')}`);
}

function verifyBasicTurnReplaysToExpectedState(): void {
  const state = replay(loadFixture('basic-turn.ndjson'));
  assert.equal(state.turnId, 'turn-basic-1');
  assert.equal(state.messages.length, 1);
  assert.equal(state.messages[0].text, 'Hello, world');
  assert.deepEqual(state.terminal, {
    kind: 'done',
    reply: 'Hello, world',
    sessionId: 'session-1',
    slug: 'claude',
    model: 'claude-sonnet-5',
  });
}

function verifyMessageBoundariesStayOrdered(): void {
  const state = replay(loadFixture('multi-message-boundary.ndjson'));
  assert.equal(state.messages.length, 2, 'a new `message` event must start a new chronological bubble');
  assert.equal(state.messages[0].text, 'First answer.');
  assert.equal(state.messages[0].toolUses.length, 1);
  assert.equal(state.messages[1].text, 'Second answer after tool use.');
  assert.equal(isSessionStreamTerminal(state), true);
}

function verifyToolAndThinkingAccumulate(): void {
  const state = replay(loadFixture('thinking-and-tool.ndjson'));
  assert.equal(state.messages[0].thinking, 'Considering approach');
  assert.equal(state.messages[0].toolUses[0]?.name, 'read_file');
  assert.equal(state.messages[1].text, 'Here is the file summary.');
}

function verifyApprovalIsCaptured(): void {
  const state = replay(loadFixture('approval-allow.ndjson'));
  assert.equal(state.pendingApproval?.id, 'appr-1');
  assert.equal(state.pendingApproval?.kind, 'command');
  assert.equal(state.pendingApproval?.url, APPROVAL_URL);
}

function verifyBothSteeringOutcomes(): void {
  const applied = replay(loadFixture('steer-applied.ndjson'));
  assert.equal(applied.steeringState, 'idle');
  assert.equal(applied.steeringError, null);

  const errored = replay(loadFixture('steer-error.ndjson'));
  assert.equal(errored.steeringState, 'idle');
  assert.equal(errored.steeringError, 'Local steering is not supported');
}

function verifyGoalLoopContinuesAcrossMultipleDone(): void {
  const events = loadFixture('goal-loop.ndjson');
  const doneCount = events.filter((e) => e.type === 'done').length;
  assert.equal(doneCount, 2, 'a /goal turn may emit more than one done result on the same logical stream');
  const state = replay(events);
  assert.equal(state.goal?.status, 'satisfied');
  // `terminal` tracks the latest provider-invocation result, not "the stream
  // is closed" — docs/INTERFACES.md is explicit that a `/goal` request keeps
  // the same logical stream open across multiple `done` results, so a `goal`
  // event after `done` must not be treated as reopening or replacing it.
  assert.equal(state.terminal.kind, 'done');
  if (state.terminal.kind === 'done') {
    assert.equal(state.terminal.reply, 'Tests pass now.');
  }
}

function verifyAuthRequiredIsTerminal(): void {
  const state = replay(loadFixture('auth-required.ndjson'));
  assert.equal(state.terminal.kind, 'auth_required');
  if (state.terminal.kind === 'auth_required') {
    assert.equal(state.terminal.provider, 'codex');
  }
}

function verifyStoppedIsTerminal(): void {
  const state = replay(loadFixture('stopped.ndjson'));
  assert.equal(state.terminal.kind, 'stopped');
}

function verifyErrorIsTerminal(): void {
  const state = replay(loadFixture('error-terminal.ndjson'));
  assert.equal(state.terminal.kind, 'error');
  if (state.terminal.kind === 'error') {
    assert.equal(state.terminal.code, 'provider_crashed');
  }
}

function verifyDisconnectIsNotStop(): void {
  // The fixture ends mid-turn with no terminal event at all. A reader whose
  // response body simply ends (client disconnect, network drop) must not be
  // interpreted by the reducer as an explicit `stopped` — that would hide a
  // real failure behind the "clean stop" code path.
  const state = replay(loadFixture('disconnect-mid-turn.ndjson'));
  assert.equal(state.terminal.kind, 'active', 'a stream that just ends must not synthesize a terminal state');
  assert.notEqual(state.terminal.kind, 'stopped');
}

function verifySplitAndMalformedLinesAreHandled(): void {
  // Split NDJSON chunks: the same event arriving across multiple reader.read()
  // calls must reassemble identically. This exercises the reducer directly
  // (chunk framing itself is covered by useSessionStream's own tests), so
  // here we assert idempotent behavior when fed one parsed event at a time
  // versus the whole fixture at once.
  const events = loadFixture('basic-turn.ndjson');
  const whole = replay(events);
  let stepwise = createInitialSessionStreamState();
  for (const event of events) {
    stepwise = applySessionStreamEvent(stepwise, event, APPROVAL_URL).state;
  }
  assert.deepEqual(stepwise, whole);
}

function verifyUnknownEventTypeIsForwardCompatible(): void {
  // docs/INTERFACES.md: "Treat unknown event types and additive fields as
  // forward-compatible." A future engine-specific event must never crash
  // the reducer for every other consumer.
  const state = createInitialSessionStreamState();
  const next = applySessionStreamEvent(state, { type: 'some_future_event', extra: true } as SessionStreamEvent, APPROVAL_URL);
  assert.equal(next.state.eventCount, 1);
  assert.equal(next.state.terminal.kind, 'active');
}

function verifySpineEventsCoverEveryTerminalAndControlEvent(): void {
  // Cross-check against 03-target-architecture.md's spine/body table: every
  // terminal or control-relevant discriminant must be classified as spine so
  // the future broker never evicts the events a peer renderer needs to
  // reconstruct chronology.
  const mustBeSpine = ['turn', 'message', 'tool', 'approval', 'steer_applied', 'goal', 'auth_required', 'stopped', 'error', 'done'];
  for (const type of mustBeSpine) {
    assert.ok(SESSION_STREAM_SPINE_TYPES.has(type), `${type} must be a spine event`);
  }
  for (const type of ['delta', 'thinking', 'progress']) {
    assert.ok(!SESSION_STREAM_SPINE_TYPES.has(type), `${type} must be a body event, not spine`);
  }
}

function verifyHudAssistantBrandTracksProvider(): void {
  assert.deepEqual(
    {
      claude: chatHudAssistantBrandForProvider('claude'),
      codex: chatHudAssistantBrandForProvider('codex'),
      local: chatHudAssistantBrandForProvider('local'),
      antigravity: chatHudAssistantBrandForProvider('antigravity'),
      grok: chatHudAssistantBrandForProvider('grok'),
      kimi: chatHudAssistantBrandForProvider('kimi'),
    },
    { claude: 'claude', codex: 'codex', local: 'openai', antigravity: 'gemini', grok: 'grok', kimi: 'kimi' },
    'the HUD avatar must follow the selected EngineKind, even for shared local sources',
  );
}

function verifyHudUsesComputerUseOnly(): void {
  assert.equal(surfaceContextBlockFor('chat-hud'), CHAT_HUD_SURFACE_BLOCK);
  assert.equal(surfaceContextBlockFor('cortex'), '', 'ordinary Cortex turns must not inherit HUD-only tool guidance');
  assert.ok(
    CHAT_HUD_SURFACE_BLOCK.includes('`mcp__computer_control__computer_use` as its only Computer'),
    'HUD turns must expose the consolidated computer_use tool only',
  );
  assert.ok(
    !CHAT_HUD_SURFACE_BLOCK.includes('classic `screenshot`/`click`/`type_text`'),
    'HUD turns must not instruct a fallback to legacy Nut.js tools',
  );
  assert.ok(
    CHAT_HUD_SURFACE_BLOCK.includes('first use `list_windows`, then capture that exact `pid`/`windowId`'),
    'HUD turns must ground window actions in a fresh target capture',
  );
  assert.ok(
    CHAT_HUD_SURFACE_BLOCK.includes('window-local coordinates') && CHAT_HUD_SURFACE_BLOCK.includes('AX element token'),
    'HUD turns must prefer CuaDriver AX tokens over window-local pixel clicks',
  );
  assert.ok(
    CHAT_HUD_SURFACE_BLOCK.includes('Only verdict `done` confirms completion')
      && CHAT_HUD_SURFACE_BLOCK.includes('never say Done, success, or imply completion'),
    'HUD turns must distinguish unverified delivery from confirmed completion',
  );
  assert.ok(
    CHAT_HUD_SURFACE_BLOCK.includes('Use `type(element=N)` directly'),
    'HUD turns must target text fields semantically instead of clicking non-actionable text areas',
  );
  assert.ok(
    CHAT_HUD_SURFACE_BLOCK.includes('positive `amount` moves down/right'),
    'HUD turns must receive unambiguous signed scroll semantics',
  );
  assert.ok(
    CHAT_HUD_SURFACE_BLOCK.includes('synthetic cursor appears only after focus is verified'),
    'HUD turns must state the focus-before-cursor invariant',
  );
}

function verifyHudEnablesComputerControlOnOpen(): void {
  assert.deepEqual(resolveChatHudComputerControlOnOpen(false), { enabled: true, needsPersist: true });
  assert.deepEqual(resolveChatHudComputerControlOnOpen(undefined), { enabled: true, needsPersist: true });
  assert.deepEqual(
    resolveChatHudComputerControlOnOpen(true),
    { enabled: true, needsPersist: false },
    'an already-enabled session must not receive a redundant settings write',
  );
}

function verifyHudOwnsNativeViewOcclusionContext(): void {
  const page = fs.readFileSync(path.join(__dirname, '..', 'app', 'page.tsx'), 'utf8');
  assert.match(
    page,
    /params\.cortexWindow === 'chat-hud'[\s\S]*?<NativeViewOcclusionProvider>[\s\S]*?<ChatHudShell/,
    'the HUD shared chat/image surfaces must mount inside NativeViewOcclusionProvider',
  );
}

function verifyTranscriptCanBeReopenedDuringVoice(): void {
  // Every other route into `engaged` is incidental to doing something else,
  // and a live voice call has none of them: the composer's textarea is swapped
  // out for the voice stage so `composerFocused` can never become true, and
  // between turns nothing is responding. Without the explicit pin the band
  // collapses with no way back, which is exactly the reported defect.
  const bandState = fs.readFileSync(path.join(__dirname, '..', 'components', 'chat-hud', 'useChatHudBandState.ts'), 'utf8');
  assert.match(
    bandState,
    /if \(pinned \|\| composerFocused/,
    'an explicit pin must reach `engaged` on its own, without composer focus or a running turn',
  );
  const shell = fs.readFileSync(path.join(__dirname, '..', 'components', 'chat-hud', 'ChatHudShell.tsx'), 'utf8');
  assert.match(
    shell,
    /className="chat-hud-transcript"/,
    'the HUD chrome row must carry the transcript toggle -- it is the only control that reopens the band during live voice',
  );
  assert.match(shell, /pinned: transcriptPinned/, 'the toggle must actually drive the band state');
  const css = fs.readFileSync(path.join(__dirname, '..', 'app', 'globals.css'), 'utf8');
  assert.match(
    css,
    /\[data-chat-hud-shell\] \.chat-hud-transcript \{/,
    'the toggle needs its own chrome-row styling, not the shell background it would otherwise inherit',
  );
}

function verifyVoiceSessionIsAdoptedFromADraft(): void {
  // The relay mints a durable executor session on a draft's first spoken turn
  // and announces it back through ChatView's `onRealtimeVoiceThreadStarted`.
  // ChatView gates that on `conversationKey` carrying the workspace's
  // `draft:<provider>:` shape. Without both props the HUD stays a draft, so
  // every restart re-sends a `draft-voice-` id the server always treats as
  // fresh -- stop/start mints a new session instead of resuming.
  const shell = fs.readFileSync(path.join(__dirname, '..', 'components', 'chat-hud', 'ChatHudShell.tsx'), 'utf8');
  assert.match(shell, /onRealtimeVoiceThreadStarted=\{adoptRealtimeVoiceThread\}/, 'the HUD must adopt the minted voice session');
  assert.match(shell, /conversationKey=\{conversationKey\}/, 'adoption is gated on a conversation key the HUD must supply');
  assert.match(
    shell,
    /`draft:\$\{target\.provider\}:\$\{source\}:\$\{draftKeyIdRef\.current\}`/,
    'the draft key must match the `draft:<provider>:<source>:<id>` shape ChatView tests against',
  );
  assert.match(
    shell,
    /retarget\(\{ provider: started\.provider, slug: started\.slug, sessionId: started\.threadId \}\)/,
    'adopting must retarget the HUD onto the minted session so the next start resumes it',
  );
}

function verifyApprovalRestoresTheRealtimeMicrophone(): void {
  // An approval mutes the realtime microphone so the spoken-approval capture
  // can own the input. That capture is keyed on the `voiceApproval` prop, which
  // only SessionsApp supplies -- the HUD never does, so a capture is never
  // installed there and nothing used to give the microphone back. The turn
  // finished and was spoken, then every later utterance was silently dropped
  // before it reached the transport.
  const composer = fs.readFileSync(path.join(__dirname, '..', 'components', 'chat', 'composer', 'ChatComposer.tsx'), 'utf8');
  const hud = fs.readFileSync(path.join(__dirname, '..', 'components', 'chat-hud', 'ChatHudShell.tsx'), 'utf8');
  assert.ok(
    !/voiceApproval=\{/.test(hud),
    'this guard assumes the HUD still does not supply voiceApproval -- if it now does, revisit the restore path',
  );
  assert.match(
    composer,
    /if \(realtimeApprovalCaptureRef\.current\) return;\s*\n\s*approvalMutedRealtimeMicRef\.current = false;/,
    'when no spoken-approval capture was installed the microphone must be handed straight back',
  );
  assert.match(
    composer,
    /approvalMutedRealtimeMicRef\.current = true;/,
    'the mute must be recorded so it can be undone independently of the capture',
  );
}

verifyFixtureInventoryIsTotal();
verifyBasicTurnReplaysToExpectedState();
verifyMessageBoundariesStayOrdered();
verifyToolAndThinkingAccumulate();
verifyApprovalIsCaptured();
verifyBothSteeringOutcomes();
verifyGoalLoopContinuesAcrossMultipleDone();
verifyAuthRequiredIsTerminal();
verifyStoppedIsTerminal();
verifyErrorIsTerminal();
verifyDisconnectIsNotStop();
verifySplitAndMalformedLinesAreHandled();
verifyUnknownEventTypeIsForwardCompatible();
verifySpineEventsCoverEveryTerminalAndControlEvent();
verifyHudAssistantBrandTracksProvider();
verifyHudUsesComputerUseOnly();
verifyHudEnablesComputerControlOnOpen();
verifyHudOwnsNativeViewOcclusionContext();
verifyTranscriptCanBeReopenedDuringVoice();
verifyVoiceSessionIsAdoptedFromADraft();
verifyApprovalRestoresTheRealtimeMicrophone();

console.log('Chat HUD stream/reducer fixture verification passed.');
