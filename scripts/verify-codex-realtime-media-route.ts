/**
 * Hermetic contract verifier for the Local Concierge direct-device call route.
 * It never opens a microphone, starts Electron, calls a real Phone app, or
 * touches an installed CoreAudio device. Browser APIs are fully faked.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import {
  BUSINESS_CALL_DEVICE_MEDIA_PROFILE_BLACKHOLE_DUAL_DEV,
  BUSINESS_CALL_DEVICE_MEDIA_PROFILE_CORTEX,
  createBusinessCallRealtimeDeviceMediaRegistry,
} from '../lib/local-concierge/business-realtime-media';
import {
  BusinessCallRealtimeMediaRouteError,
  decodeBusinessCallRealtimeDeviceMediaBootstrap,
  resolveBusinessCallRealtimeDeviceMediaRoute,
} from '../lib/voice/codex-realtime-call-media';
import {
  CALL_MEDIA_DIAGNOSTIC_STAGES,
  observeCallOutputAudio,
  readCallMediaStats,
  type CallOutputAudioDiagnosticState,
} from '../lib/voice/codex-realtime-client';
import { BUSINESS_CALL_MEDIA_DIAGNOSTIC_STAGES } from '../lib/voice/codex-realtime-session';

const root = process.cwd();
const clientPath = path.join(root, 'lib/voice/codex-realtime-client.ts');
const startPath = path.join(root, 'app/api/voice/realtime/start/route.ts');
const stopPath = path.join(root, 'app/api/voice/realtime/stop/route.ts');
const openingPath = path.join(root, 'app/api/voice/realtime/business-call-opening/route.ts');
const sessionsAppPath = path.join(root, 'components/SessionsApp.tsx');
const panelPath = path.join(root, 'components/local-concierge/LocalConciergePanel.tsx');
const supervisorPath = path.join(root, 'components/local-concierge/LocalConciergeRealtimeSupervisor.tsx');
const windowsInboundSupervisorPath = path.join(root, 'components/local-concierge/WindowsInboundRealtimeSupervisor.tsx');
function readSource(filePath: string): string {
  return fs.readFileSync(filePath, 'utf8').replace(/\r\n/g, '\n');
}

const clientSource = readSource(clientPath);
const startSource = readSource(startPath);
const stopSource = readSource(stopPath);
const openingSource = readSource(openingPath);
const sessionsAppSource = readSource(sessionsAppPath);
const supervisorSource = readSource(supervisorPath);
const windowsInboundSupervisorSource = readSource(windowsInboundSupervisorPath);

assert.deepEqual(
  [...CALL_MEDIA_DIAGNOSTIC_STAGES].sort(),
  [...BUSINESS_CALL_MEDIA_DIAGNOSTIC_STAGES].sort(),
  'client and server call-media diagnostic stage allowlists must remain set-equal',
);

class FakeRTCPeerConnection {
  constructor(private readonly reports: unknown[]) {}

  async getStats(): Promise<Map<string, unknown>> {
    return new Map(this.reports.map((report, index) => [`report-${index}`, report]));
  }
}

async function readFakeStats(peer: FakeRTCPeerConnection) {
  const stats = await peer.getStats();
  return readCallMediaStats(stats.values());
}

{
  const peer = new FakeRTCPeerConnection([
    { type: 'outbound-rtp', kind: 'audio', packetsSent: 4 },
    { type: 'media-source', kind: 'audio', totalAudioEnergy: 0.2, audioLevel: 0.03 },
    { type: 'inbound-rtp', kind: 'audio', packetsReceived: 3, totalAudioEnergy: 0.2, audioLevel: 0.03 },
  ]);
  const snapshot = await readFakeStats(peer);
  let state: CallOutputAudioDiagnosticState = {
    rtpObserved: false,
    energyObserved: false,
    energyStatsRead: false,
    energyBaseline: null,
  };
  let energyHookCalls = 0;
  const first = observeCallOutputAudio(snapshot, state, false);
  state = first.state;
  if (first.stages.includes('model-output-energy')) energyHookCalls += 1;
  assert.deepEqual(first.stages, ['webrtc-inbound-audio', 'model-output-energy']);
  const second = observeCallOutputAudio(snapshot, state, true);
  if (second.stages.includes('model-output-energy')) energyHookCalls += 1;
  assert.deepEqual(second.stages, [], 'a repeated inbound energy sample must not duplicate output-energy stages');
  assert.equal(energyHookCalls, 1, 'the model-output-energy hook must fire once');
}

{
  let state: CallOutputAudioDiagnosticState = {
    rtpObserved: false,
    energyObserved: false,
    energyStatsRead: false,
    energyBaseline: null,
  };
  let finalStages: string[] = [];
  for (let index = 0; index < 5; index += 1) {
    const peer = new FakeRTCPeerConnection([
      { type: 'inbound-rtp', kind: 'audio', packetsReceived: 0, totalAudioEnergy: 0, audioLevel: 0 },
    ]);
    const snapshot = await readFakeStats(peer);
    const result = observeCallOutputAudio(snapshot, state, index === 4);
    state = result.state;
    if (index === 4) finalStages = result.stages;
  }
  assert.ok(finalStages.includes('webrtc-inbound-audio-missing'));
  assert.ok(finalStages.includes('model-output-energy-missing'));
  assert.ok(!finalStages.includes('model-output-energy'));
}

{
  const peer = new FakeRTCPeerConnection([]);
  const snapshot = await readFakeStats(peer);
  const result = observeCallOutputAudio(snapshot, {
    rtpObserved: false,
    energyObserved: false,
    energyStatsRead: false,
    energyBaseline: null,
  }, true);
  assert.deepEqual(result.stages, ['output-energy-stats-unavailable']);
}

const createOptionsStart = clientSource.indexOf('export interface CodexRealtimeCreateOptions');
const createOptionsEnd = clientSource.indexOf('\n}\n\ninterface StartResponse', createOptionsStart);
assert.ok(createOptionsStart >= 0 && createOptionsEnd > createOptionsStart, 'could not isolate public realtime create options');
assert.doesNotMatch(
  clientSource.slice(createOptionsStart, createOptionsEnd),
  /(?:mediaRoute|callCaptureDeviceId|aiVoiceDeviceId|mediaBootstrap)/,
  'ordinary renderer options must not choose a call route or device',
);
assert.match(clientSource, /const CALL_MEDIA_ROUTE_SEAL = Symbol\(/, 'call route seal must remain module-private');
assert.doesNotMatch(clientSource, /export\s+(?:const|function)\s+CALL_MEDIA_ROUTE_SEAL/, 'call route seal must not be exported');
assert.match(clientSource, /static async createBusinessCall\(/, 'the sealed coordinator entrypoint must exist');
assert.match(clientSource, /requestBusinessCallOpening\(\)/, 'the client must expose the sealed connected-call opening request');
assert.match(openingSource, /requestBusinessCallOpening\(/, 'the opening route must call the server-owned session trigger');
assert.match(openingSource, /startAttemptId/, 'the opening route must bind the exact start generation');
assert.match(openingSource, /ALLOWED_KEYS/, 'the opening route must reject extra renderer fields');
assert.match(clientSource, /opening-response-requested/, 'opening diagnostics must be content-free and allowlisted');
assert.match(clientSource, /resolveBusinessCallRealtimeDeviceMediaRoute\(bootstrap\)/, 'business bootstrap must resolve local devices before WebRTC');
assert.match(
  clientSource,
  /route\.profile === BUSINESS_CALL_MEDIA_PROFILE_VOICEMEETER_BANANA_DEV[\s\S]*?'windows'[\s\S]*?'macos'/,
  'the sealed host media profile must derive the private phone platform',
);
const outputDiagnosticsStart = clientSource.indexOf('private beginCallOutputDiagnostics()');
const outputDiagnosticsEnd = clientSource.indexOf('\n  private async sampleCallInputDiagnostics', outputDiagnosticsStart);
assert.ok(outputDiagnosticsStart >= 0 && outputDiagnosticsEnd > outputDiagnosticsStart,
  'could not isolate the Windows output-only diagnostics');
const outputDiagnosticsSource = clientSource.slice(outputDiagnosticsStart, outputDiagnosticsEnd);
assert.match(outputDiagnosticsSource, /usesWindowsCallOutputDiagnostics\(this\.mediaRoute\)/,
  'output-energy diagnostics must remain exclusive to the sealed Windows call route');
assert.doesNotMatch(outputDiagnosticsSource, /inputMuted/,
  'Windows output proof must not wait for the caller-input gate that it releases');
assert.match(outputDiagnosticsSource, /this\.peerConnection\.getStats\(\)/,
  'Windows output proof must sample WebRTC independently while caller input is sealed');
assert.match(outputDiagnosticsSource, /this\.handlers\.onOutputAudioEnergyObserved\?\.\(\)/,
  'measured Windows output energy must release the supervisor gate');
const setOutputStart = clientSource.indexOf('setOutputMuted(muted: boolean)');
const setOutputEnd = clientSource.indexOf('\n  /**\n   * Ask the server-owned business-call session', setOutputStart);
const setOutputSource = clientSource.slice(setOutputStart, setOutputEnd);
assert.match(setOutputSource, /else this\.beginCallOutputDiagnostics\(\);/,
  'unsealing the Windows call sink must start output proof before capture is enabled');
assert.match(windowsInboundSupervisorSource, /event\.type !== 'response\.done'/,
  'the Windows opening fallback must recognize the documented Realtime response completion event');
const callCaptureConstraintsStart = clientSource.indexOf('function callCaptureConstraints');
const callCaptureConstraintsEnd = clientSource.indexOf('\n}\n\nfunction messageOf', callCaptureConstraintsStart);
assert.ok(
  callCaptureConstraintsStart >= 0 && callCaptureConstraintsEnd > callCaptureConstraintsStart,
  'could not isolate the sealed call-capture constraints',
);
const callCaptureSource = clientSource.slice(callCaptureConstraintsStart, callCaptureConstraintsEnd);
assert.match(callCaptureSource, /channelCount:\s*\{\s*ideal:\s*2\s*\}/, 'call capture must prefer the complete stereo pair');
assert.match(callCaptureSource, /echoCancellation:\s*false/, 'call capture must disable echo cancellation');
assert.match(callCaptureSource, /noiseSuppression:\s*false/, 'call capture must disable noise suppression');
assert.match(callCaptureSource, /autoGainControl:\s*true/, 'call capture must keep browser input gain enabled');
assert.match(clientSource, /setSinkId\(route\.output\.sinkId\)/, 'call output must select the exact local AI Voice sink');
assert.match(clientSource, /this\.inputMuted = mediaRoute\.input\.kind === 'call'/, 'call input must begin muted');
assert.match(clientSource, /this\.outputMuted = mediaRoute\.output\.kind === 'call-sink'/, 'call output must begin muted');
assert.match(clientSource, /if \(mediaRoute\.input\.kind === 'call'\) inputTrack\.enabled = false;/, 'call capture track must be muted before offer setup');
assert.match(
  clientSource,
  /private primeCallSinkPlayback\(\): void \{\s*if \(!this\.audio\.srcObject\) return;\s*void this\.audio\.play\(\)\.catch\(\(\) => \{\}\);\s*\}/,
  'call output must explicitly prime the media element while it is still muted',
);
assert.doesNotMatch(clientSource, /\.bridge\b|MediaStreamTrackGenerator|MediaStreamTrackProcessor/, 'direct-device route must not retain the abandoned PCM relay');
assert.doesNotMatch(
  clientSource.slice(clientSource.indexOf("fetch('/api/voice/realtime/start'"), clientSource.indexOf("fetch('/api/voice/realtime/start'") + 2_400),
  /callCaptureDeviceId|aiVoiceDeviceId/,
  'Chromium device IDs must never be sent to the generic Realtime route',
);
const callSinkStart = clientSource.indexOf("case 'call-sink':", clientSource.indexOf('function attachRemoteOutput'));
const callSinkEnd = clientSource.indexOf('\n  }\n}', callSinkStart);
const callSink = clientSource.slice(callSinkStart, callSinkEnd);
assert.ok(callSink.indexOf('setSinkId(route.output.sinkId)') < callSink.indexOf('audio.srcObject = stream'), 'sink must be selected before stream attachment');
const onTrackStart = clientSource.indexOf('this.peerConnection.ontrack = (event) => {');
const onTrackEnd = clientSource.indexOf('\n    this.peerConnection.onconnectionstatechange', onTrackStart);
const onTrack = clientSource.slice(onTrackStart, onTrackEnd);
const callSinkTrackStart = onTrack.indexOf("if (this.mediaRoute.output.kind === 'call-sink')");
const callSinkTrackEnd = onTrack.indexOf('\n        }', callSinkTrackStart);
const callSinkTrack = onTrack.slice(callSinkTrackStart, callSinkTrackEnd);
assert.ok(
  callSinkTrack.indexOf('this.audio.muted = this.outputMuted;') < callSinkTrack.indexOf('this.primeCallSinkPlayback();'),
  'the exact call sink must remain muted before its remote stream is primed',
);
assert.match(
  clientSource,
  /private readonly onDeviceChange = \(\) => \{\s*if \(this\.mediaRoute\.input\.kind === 'call'\) \{[\s\S]*?this\.failClosedMediaRoute\(\);[\s\S]*?return;/,
  'call device changes must fail closed before ordinary replacement logic',
);
const destroyStart = clientSource.indexOf('private async destroyNow(');
const destroyEnd = clientSource.indexOf('\n  private installPeerHandlers', destroyStart);
assert.ok(destroyStart >= 0 && destroyEnd > destroyStart, 'destroy method must be located before checking call teardown order');
const destroy = clientSource.slice(destroyStart, destroyEnd);
assert.ok(destroy.includes('this.peerConnection.close()'), 'destroy must close the peer');
assert.ok(destroy.indexOf('this.setInputMuted(true);') < destroy.indexOf('this.peerConnection.close()'), 'destroy must mute input before peer teardown');
assert.ok(destroy.indexOf('this.setOutputMuted(true);') < destroy.indexOf('this.peerConnection.close()'), 'destroy must mute output before peer teardown');
assert.match(startSource, /consumeBusinessCallRealtimeDeviceMediaStart/, 'generic start must consume the device-media grant');
assert.match(startSource, /businessCallRequestOrigin\(req\)/, 'generic start must bind the browser Origin');
assert.match(startSource, /\^bcrsa1_\[A-Za-z0-9_-\]\{43\}\$/, 'generic start must require the bootstrap-issued start generation');
assert.doesNotMatch(startSource, /callCaptureDeviceId|aiVoiceDeviceId/, 'generic start must never receive Chromium device IDs');
assert.match(stopSource, /releaseBusinessCallRealtimeDeviceMediaForRealtimeStart/, 'generic stop must release the grant');
assert.equal(fs.existsSync(panelPath), false, 'the retired Local Concierge panel must not return as a visible call-control surface');
assert.doesNotMatch(sessionsAppSource, /LocalConciergePanel/, 'SessionsApp must not import or mount a Concierge panel');
assert.match(readSource(path.join(root, 'components/session-workspace/ModalsContainer.tsx')), /<LocalConciergeRealtimeSupervisor\s*\/>/, 'The workspace modal owner must retain the nonvisual prompt-to-agent Realtime owner');
assert.ok(
  supervisorSource.indexOf('ensureMicrophone?.()') < supervisorSource.indexOf('start-ai-before-answer'),
  'the nonvisual prompt-to-agent supervisor must request macOS permission before minting a one-use media bootstrap',
);
assert.match(
  supervisorSource,
  /usesWindowsCallFlow && windowsAudioProbe/,
  'the Windows call-audio readiness probe must not run for macOS',
);
assert.match(
  supervisorSource,
  /presentation\.notice\.phonePlatform === 'windows'/,
  'the setup recovery popup must remain Windows-only',
);
assert.doesNotMatch(supervisorSource, /getUserMedia\(/, 'the nonvisual supervisor must not open a default microphone to reveal labels');

// The Codex app-server transport owns its VAD. The renderer must not inject
// public-Realtime session updates, wait on an undocumented session.updated
// payload, or manufacture a response.create. Call media remains physically
// muted at construction and is released only by ordinary host mute controls.
assert.doesNotMatch(clientSource, /BusinessCallRealtimeListenGate/, 'the client must not depend on a raw Realtime listen gate');
assert.doesNotMatch(clientSource, /BUSINESS_CALL_LISTEN_ONLY_ACK_TIMEOUT_MS/, 'the client must not fail closed on an undocumented Realtime ACK timeout');
assert.doesNotMatch(clientSource, /session\.update/, 'the client must not inject public-Realtime session updates into the app-server transport');
assert.doesNotMatch(clientSource, /response\.create/, 'the client must not manufacture the first Realtime response');
assert.doesNotMatch(clientSource, /this\.handlers\.onFirstCalleeSpeech\?\.\(\)/, 'the legacy host callback must not gate client media');
assert.match(
  clientSource,
  /this\.handlers\.onRealtimeEvent\(event\.data\);/,
  'the data channel must preserve complete native app-server events without gain-based visibility filtering',
);
assert.doesNotMatch(clientSource, /new RealtimeSpeechGate/,
  'neither ordinary nor phone native events may use a gain-based speech visibility gate');

const routeStart = clientSource.indexOf('const CALL_MEDIA_ROUTE_SEAL');
const routeEnd = clientSource.indexOf('\nasync function sealedCallMediaRoute', routeStart);
assert.ok(routeStart >= 0 && routeEnd > routeStart, 'could not isolate the browser media-route seam');
const testExport = '__cortexRealtimeDirectDeviceRouteTest';
const routeFragment = `${clientSource.slice(routeStart, routeEnd)}
globalThis.${testExport} = {
  CALL_MEDIA_ROUTE_SEAL,
  resolveMediaRoute,
  usesWindowsCallOutputDiagnostics,
  captureInitialInputStream,
  captureReplacementInputStream,
  attachRemoteOutput,
};
`;
const compiled = ts.transpileModule(routeFragment, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
}).outputText;

const mediaRequests: unknown[] = [];
let rejectCallCapture = false;
const ordinaryStream = { kind: 'ordinary-stream' } as unknown as MediaStream;
const callStream = { kind: 'call-stream' } as unknown as MediaStream;
const fakeNavigator = {
  mediaDevices: {
    getUserMedia: async (constraints: unknown) => {
      mediaRequests.push(constraints);
      const audio = (constraints as { audio?: { deviceId?: { exact?: string } } }).audio;
      if (audio?.deviceId?.exact === 'call-capture-id' && rejectCallCapture) throw new Error('capture unavailable');
      return audio?.deviceId?.exact === 'call-capture-id' ? callStream : ordinaryStream;
    },
  },
};
const fakeGlobal: Record<string, unknown> = {};
const loadRoutes = new Function(
  'navigator',
  'globalThis',
  'BusinessCallRealtimeMediaRouteError',
  `${compiled}\nreturn globalThis.${testExport};`,
) as (
  navigator: typeof fakeNavigator,
  globalThis: Record<string, unknown>,
  routeError: typeof BusinessCallRealtimeMediaRouteError,
) => {
  CALL_MEDIA_ROUTE_SEAL: symbol;
  resolveMediaRoute: (options: Record<PropertyKey, unknown>) => unknown;
  usesWindowsCallOutputDiagnostics: (route: unknown) => boolean;
  captureInitialInputStream: (route: unknown) => Promise<MediaStream>;
  captureReplacementInputStream: (route: unknown) => Promise<MediaStream>;
  attachRemoteOutput: (route: unknown, audio: HTMLAudioElement, stream: MediaStream) => Promise<void>;
};
const routes = loadRoutes(fakeNavigator, fakeGlobal, BusinessCallRealtimeMediaRouteError);
const seal = routes.CALL_MEDIA_ROUTE_SEAL;
const sealedOptions = {
  [seal]: {
    [seal]: true,
    routeId: 'bcrm1_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    startAttemptId: 'bcrsa1_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    startToken: 'bcrs1_ccccccccccccccccccccccccccccccccccccccccccc',
    phonePlatform: 'windows',
    callCaptureDeviceId: 'call-capture-id',
    aiVoiceDeviceId: 'ai-voice-id',
  },
};
const callRoute = routes.resolveMediaRoute(sealedOptions);
assert.equal(routes.usesWindowsCallOutputDiagnostics(callRoute), true);
const macCallRoute = routes.resolveMediaRoute({
  [seal]: { ...sealedOptions[seal], phonePlatform: 'macos' },
});
assert.equal(
  routes.usesWindowsCallOutputDiagnostics(macCallRoute),
  false,
  'a sealed macOS route must retain origin/main diagnostics without Windows output-energy checks',
);
assert.equal(await routes.captureInitialInputStream(callRoute), callStream);
assert.deepEqual(mediaRequests, [{
  audio: {
    channelCount: { ideal: 2 },
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: true,
    deviceId: { exact: 'call-capture-id' },
  },
}], 'call input must use the exact Capture id with stereo preferred, AEC/NS off, and browser input gain on');
rejectCallCapture = true;
await assert.rejects(
  () => routes.captureInitialInputStream(callRoute),
  (error: unknown) => (error as { code?: unknown }).code === 'call_media_route_unavailable',
  'failed Capture access must fail closed rather than retrying an ordinary microphone',
);
assert.equal(mediaRequests.length, 2, 'failed Capture access must make exactly one sealed request');
rejectCallCapture = false;
assert.throws(
  () => routes.captureReplacementInputStream(callRoute),
  (error: unknown) => (error as { code?: unknown }).code === 'call_media_route_unavailable',
  'a call device change must never reacquire default input',
);

const operations: string[] = [];
let remoteStream: unknown = null;
const exactSinkAudio = {
  muted: false,
  setSinkId: async (deviceId: string) => { operations.push(`sink:${deviceId}`); },
} as unknown as HTMLAudioElement;
Object.defineProperty(exactSinkAudio, 'srcObject', {
  configurable: true,
  get: () => remoteStream,
  set: (value) => { operations.push('src'); remoteStream = value; },
});
await routes.attachRemoteOutput(callRoute, exactSinkAudio, ordinaryStream);
assert.deepEqual(operations, ['sink:ai-voice-id', 'src'], 'remote audio must select AI Voice before attaching its stream');
assert.equal(remoteStream, ordinaryStream);
assert.equal(exactSinkAudio.muted, true, 'the selected call output must stay initially muted');

const unavailableAudio = { muted: false, srcObject: null } as unknown as HTMLAudioElement;
await assert.rejects(
  () => routes.attachRemoteOutput(callRoute, unavailableAudio, ordinaryStream),
  (error: unknown) => (error as { code?: unknown }).code === 'call_media_route_unavailable',
  'missing setSinkId must fail closed instead of using default output',
);
assert.equal(unavailableAudio.srcObject, null, 'failed output selection must not attach a default-output stream');

const microphoneRoute = routes.resolveMediaRoute({ deviceId: 'ordinary-device-id' });
assert.equal(routes.usesWindowsCallOutputDiagnostics(microphoneRoute), false);
assert.equal(await routes.captureInitialInputStream(microphoneRoute), ordinaryStream);
assert.deepEqual(mediaRequests[2], {
  audio: {
    channelCount: 1,
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
    deviceId: { exact: 'ordinary-device-id' },
  },
}, 'ordinary realtime behavior must remain unchanged');

function deterministicBytes(): (size: number) => Uint8Array {
  let fill = 1;
  return (size) => new Uint8Array(size).fill(fill++);
}

function registryForNodeEnv(nodeEnv: 'development' | 'production') {
  const environment = process.env as Record<string, string | undefined>;
  const previous = environment.NODE_ENV;
  environment.NODE_ENV = nodeEnv;
  try {
    return createBusinessCallRealtimeDeviceMediaRegistry({ randomBytes: deterministicBytes() });
  } finally {
    if (previous === undefined) delete environment.NODE_ENV;
    else environment.NODE_ENV = previous;
  }
}

const now = Date.now();
const owner = { provider: 'codex' as const, sessionId: 'direct-device-session' };
const serverRegistry = createBusinessCallRealtimeDeviceMediaRegistry({ randomBytes: deterministicBytes() });
const serverLease = {
  owner,
  campaignId: 'direct-device-campaign',
  attemptId: 'direct-device-attempt',
  origin: 'http://127.0.0.1:43123',
  nativeRouteDigest: 'a'.repeat(64),
  nativeReceiptDigest: 'b'.repeat(64),
  expiresAt: now + 50_000,
};
const opaqueBootstrap = serverRegistry.mintFromConsumedLease({
  lease: serverLease,
  callBrief: 'Ask when they expect to be home and what they would like for dinner.',
  now,
});
assert.match(opaqueBootstrap, /^bcrmb1_[A-Za-z0-9_-]+$/);
assert.ok(!opaqueBootstrap.includes('call-capture-id') && !opaqueBootstrap.includes('ai-voice-id'), 'opaque bootstrap must not carry Chromium device IDs');
assert.ok(!opaqueBootstrap.includes('dinner'), 'opaque bootstrap must not carry the host-only call brief');
const decoded = decodeBusinessCallRealtimeDeviceMediaBootstrap(opaqueBootstrap);
assert.equal(decoded.schemaVersion, 1, 'the omitted profile must retain the original v1 bootstrap schema');
assert.equal(decoded.profile, BUSINESS_CALL_DEVICE_MEDIA_PROFILE_CORTEX);
assert.equal(decoded.callCapture.name, 'Cortex Call Capture');
assert.equal(decoded.callCapture.uid, 'com.local.cortex.call-audio.call-capture');
assert.equal(decoded.aiVoice.name, 'Cortex AI Voice');
assert.equal(decoded.aiVoice.uid, 'com.local.cortex.call-audio.ai-voice');
const legacyWire = JSON.parse(Buffer.from(opaqueBootstrap.slice('bcrmb1_'.length), 'base64url').toString('utf8')) as Record<string, unknown>;
assert.deepEqual(
  Object.keys(legacyWire).sort(),
  ['a', 'c', 'e', 'i', 'm', 'o', 'r', 't', 'v'],
  'the default Cortex profile must preserve the original v1 wire shape',
);
assert.equal(legacyWire.p, undefined, 'legacy Cortex bootstraps must not gain a profile field');
const productionCortexBootstrap = registryForNodeEnv('production').mintFromConsumedLease({
  lease: serverLease,
  callBrief: 'Ask when they expect to be home and what they would like for dinner.',
  now,
});
assert.equal(
  decodeBusinessCallRealtimeDeviceMediaBootstrap(productionCortexBootstrap).profile,
  BUSINESS_CALL_DEVICE_MEDIA_PROFILE_CORTEX,
  'production must retain Cortex as the default media profile',
);

assert.throws(
  () => registryForNodeEnv('production').mintFromConsumedLease({
    lease: serverLease,
    callBrief: 'Ask when they expect to be home and what they would like for dinner.',
    profile: BUSINESS_CALL_DEVICE_MEDIA_PROFILE_BLACKHOLE_DUAL_DEV,
    now,
  }),
  (error: unknown) => (error as { code?: unknown }).code === 'business_call_device_media_invalid',
  'the dual-BlackHole route must not mint when development profiles are disabled',
);
assert.throws(
  () => registryForNodeEnv('development').mintFromConsumedLease({
    lease: serverLease,
    callBrief: 'Ask when they expect to be home and what they would like for dinner.',
    profile: 'arbitrary-device-labels' as never,
    now,
  }),
  (error: unknown) => (error as { code?: unknown }).code === 'business_call_device_media_invalid',
  'the server must reject profiles outside the closed enum',
);

const blackHoleRegistry = registryForNodeEnv('development');
const blackHoleBootstrap = blackHoleRegistry.mintFromConsumedLease({
  lease: serverLease,
  callBrief: 'Ask when they expect to be home and what they would like for dinner.',
  profile: BUSINESS_CALL_DEVICE_MEDIA_PROFILE_BLACKHOLE_DUAL_DEV,
  now,
});
const blackHoleDecoded = decodeBusinessCallRealtimeDeviceMediaBootstrap(blackHoleBootstrap);
assert.equal(blackHoleDecoded.schemaVersion, 2);
assert.equal(blackHoleDecoded.profile, BUSINESS_CALL_DEVICE_MEDIA_PROFILE_BLACKHOLE_DUAL_DEV);
assert.deepEqual(blackHoleDecoded.callCapture, {
  name: 'BlackHole 16ch',
  uid: 'BlackHole16ch_UID',
  direction: 'input',
});
assert.deepEqual(blackHoleDecoded.aiVoice, {
  name: 'BlackHole 2ch',
  uid: 'BlackHole2ch_UID',
  direction: 'output',
});
const blackHoleWire = JSON.parse(Buffer.from(blackHoleBootstrap.slice('bcrmb1_'.length), 'base64url').toString('utf8')) as Record<string, unknown>;
assert.equal(blackHoleWire.v, 2);
assert.equal(blackHoleWire.p, BUSINESS_CALL_DEVICE_MEDIA_PROFILE_BLACKHOLE_DUAL_DEV);
const encodeBootstrapWire = (wire: Record<string, unknown>) => `bcrmb1_${Buffer.from(JSON.stringify(wire), 'utf8').toString('base64url')}`;
assert.throws(
  () => decodeBusinessCallRealtimeDeviceMediaBootstrap(encodeBootstrapWire({
    ...blackHoleWire,
    p: 'user-selected-devices',
  })),
  (error: unknown) => (error as { phase?: unknown }).phase === 'bootstrap',
  'the browser must reject an unknown profile discriminator',
);
assert.throws(
  () => decodeBusinessCallRealtimeDeviceMediaBootstrap(encodeBootstrapWire({
    ...blackHoleWire,
    c: { name: 'User-selected input', uid: 'arbitrary', direction: 'input' },
  })),
  (error: unknown) => (error as { phase?: unknown }).phase === 'bootstrap',
  'the browser must reject arbitrary labels even under a known profile',
);

const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
const restoreBrowserGlobals = () => {
  if (previousNavigator) Object.defineProperty(globalThis, 'navigator', previousNavigator);
  else delete (globalThis as { navigator?: unknown }).navigator;
  if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
  else delete (globalThis as { window?: unknown }).window;
};
try {
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { location: { origin: 'http://127.0.0.1:43123' } },
  });
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      mediaDevices: {
        enumerateDevices: async () => [
          { kind: 'audioinput', label: 'Cortex Call Capture', deviceId: 'call-capture-id' },
          { kind: 'audiooutput', label: 'Cortex AI Voice', deviceId: 'ai-voice-id' },
          { kind: 'audioinput', label: 'MacBook Microphone', deviceId: 'physical-input' },
          { kind: 'audiooutput', label: 'MacBook Speakers', deviceId: 'physical-output' },
        ],
      },
    },
  });
  const resolved = await resolveBusinessCallRealtimeDeviceMediaRoute(opaqueBootstrap);
  assert.deepEqual(resolved, {
    profile: BUSINESS_CALL_DEVICE_MEDIA_PROFILE_CORTEX,
    routeId: decoded.routeId,
    startAttemptId: decoded.startAttemptId,
    startToken: decoded.startToken,
    callCaptureDeviceId: 'call-capture-id',
    aiVoiceDeviceId: 'ai-voice-id',
  }, 'only exact unique canonical labels may resolve browser-local IDs');

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      mediaDevices: {
        enumerateDevices: async () => [
          { kind: 'audioinput', label: 'Cortex Call Capture', deviceId: 'call-capture-a' },
          { kind: 'audioinput', label: 'Cortex Call Capture', deviceId: 'call-capture-b' },
          { kind: 'audiooutput', label: 'Cortex AI Voice', deviceId: 'ai-voice-id' },
        ],
      },
    },
  });
  await assert.rejects(
    () => resolveBusinessCallRealtimeDeviceMediaRoute(opaqueBootstrap),
    (error: unknown) => (error as { code?: unknown }).code === 'call_media_route_unavailable',
    'ambiguous canonical labels must fail closed',
  );

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      mediaDevices: {
        enumerateDevices: async () => [
          { kind: 'audioinput', label: 'BlackHole 16ch (Virtual)', deviceId: 'blackhole-call-capture-id' },
          { kind: 'audiooutput', label: 'BlackHole 2ch (Virtual)', deviceId: 'blackhole-ai-voice-id' },
          { kind: 'audioinput', label: 'Default - BlackHole 16ch (Virtual)', deviceId: 'default' },
          { kind: 'audiooutput', label: 'Default - BlackHole 2ch (Virtual)', deviceId: 'default' },
          { kind: 'audioinput', label: 'Cortex Call Capture', deviceId: 'cortex-input' },
          { kind: 'audiooutput', label: 'Cortex AI Voice', deviceId: 'cortex-output' },
        ],
      },
    },
  });
  assert.deepEqual(await resolveBusinessCallRealtimeDeviceMediaRoute(blackHoleBootstrap), {
    profile: BUSINESS_CALL_DEVICE_MEDIA_PROFILE_BLACKHOLE_DUAL_DEV,
    routeId: blackHoleDecoded.routeId,
    startAttemptId: blackHoleDecoded.startAttemptId,
    startToken: blackHoleDecoded.startToken,
    callCaptureDeviceId: 'blackhole-call-capture-id',
    aiVoiceDeviceId: 'blackhole-ai-voice-id',
  }, 'the dual-BlackHole profile must resolve only 16ch input and 2ch output');

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      mediaDevices: {
        enumerateDevices: async () => [
          { kind: 'audioinput', label: 'BlackHole 16ch', deviceId: 'blackhole-input-a' },
          { kind: 'audioinput', label: 'BlackHole 16ch (Virtual)', deviceId: 'blackhole-input-b' },
          { kind: 'audiooutput', label: 'BlackHole 2ch', deviceId: 'blackhole-output' },
        ],
      },
    },
  });
  await assert.rejects(
    () => resolveBusinessCallRealtimeDeviceMediaRoute(blackHoleBootstrap),
    (error: unknown) => (error as { code?: unknown }).code === 'call_media_route_unavailable',
    'ambiguous BlackHole labels must fail closed instead of selecting a device',
  );

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      mediaDevices: {
        enumerateDevices: async () => [
          { kind: 'audioinput', label: 'BlackHole 16ch', deviceId: 'default' },
          { kind: 'audiooutput', label: 'BlackHole 2ch', deviceId: 'default' },
          { kind: 'audioinput', label: 'MacBook Microphone', deviceId: 'physical-input' },
          { kind: 'audiooutput', label: 'MacBook Speakers', deviceId: 'physical-output' },
        ],
      },
    },
  });
  await assert.rejects(
    () => resolveBusinessCallRealtimeDeviceMediaRoute(blackHoleBootstrap),
    (error: unknown) => (error as { code?: unknown }).code === 'call_media_route_unavailable',
    'default aliases must never satisfy the dual-BlackHole route',
  );
} finally {
  restoreBrowserGlobals();
}

const consumed = serverRegistry.consumeStart({
  startToken: decoded.startToken,
  provider: owner.provider,
  sessionId: owner.sessionId,
  startAttemptId: decoded.startAttemptId,
  routeId: decoded.routeId,
  rendererOrigin: serverLease.origin,
  now: now + 1,
});
assert.equal(consumed?.callBrief, 'Ask when they expect to be home and what they would like for dinner.');
assert.equal(serverRegistry.consumeStart({
  startToken: decoded.startToken,
  provider: owner.provider,
  sessionId: owner.sessionId,
  startAttemptId: decoded.startAttemptId,
  routeId: decoded.routeId,
  rendererOrigin: serverLease.origin,
  now: now + 2,
}), null, 'a server start grant must be one-use');

const originMismatchBootstrap = serverRegistry.mintFromConsumedLease({
  lease: serverLease,
  callBrief: 'Ask when they expect to be home and what they would like for dinner.',
  now: now + 3,
});
const originMismatchDecoded = decodeBusinessCallRealtimeDeviceMediaBootstrap(originMismatchBootstrap);
assert.equal(serverRegistry.consumeStart({
  startToken: originMismatchDecoded.startToken,
  provider: owner.provider,
  sessionId: owner.sessionId,
  startAttemptId: originMismatchDecoded.startAttemptId,
  routeId: originMismatchDecoded.routeId,
  rendererOrigin: 'http://127.0.0.1:43124',
  now: now + 4,
}), null, 'a mismatched renderer origin must retire the one-use grant');
assert.equal(serverRegistry.consumeStart({
  startToken: originMismatchDecoded.startToken,
  provider: owner.provider,
  sessionId: owner.sessionId,
  startAttemptId: originMismatchDecoded.startAttemptId,
  routeId: originMismatchDecoded.routeId,
  rendererOrigin: serverLease.origin,
  now: now + 5,
}), null, 'a failed origin proof must not leave a replayable grant');

const scopeBootstrap = serverRegistry.mintFromConsumedLease({
  lease: serverLease,
  callBrief: 'Ask when they expect to be home and what they would like for dinner.',
  now: now + 6,
});
assert.match(scopeBootstrap, /^bcrmb1_/);
assert.equal(serverRegistry.releaseForScope({ owner, campaignId: serverLease.campaignId, attemptId: serverLease.attemptId }), 2);
assert.equal(serverRegistry.activeCount(now + 4), 0, 'scope teardown must retire both active and unconsumed opaque grants');

console.log('PASS: Cortex and development dual-BlackHole call routes are sealed, exact-label-only, mute-first, and fail-closed.');
