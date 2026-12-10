import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { isValidReadAloudSdp } from '../lib/voice/codex-read-aloud';
import { realtimeStartParams } from '../lib/voice/codex-realtime-protocol';
import { speechChunksForReadAloud } from '../lib/voice/codex-read-aloud-client';
import { stripSpeechMarkup } from '../lib/voice/tts/chunker';
import { normalizeFeatureTarget } from '../lib/self-debug/features';
import { FEATURE_ADAPTERS, captureExistingFeature, captureUnknownFeature, capturedFeatureEvidence } from '../lib/self-debug/feature-adapters';
import { beginFeatureRecord, featureStage, finishFeatureRecord } from '../lib/self-debug/feature-store';

const root = path.resolve(process.cwd());
const read = (relative: string) => fs.readFileSync(path.join(root, relative), 'utf8');
const require = createRequire(import.meta.url);

const start = realtimeStartParams({
  threadId: 'read-aloud-thread',
  offerSdp: 'v=0\r\n',
  voice: 'cove',
  prompt: 'Remain silent until appendSpeech.',
});
assert.deepEqual(start.transport, { type: 'webrtc', sdp: 'v=0\r\n' });
assert.equal(start.outputModality, 'audio');
assert.equal(start.version, 'v3');
assert.equal(start.includeStartupContext, false);
assert.equal(start.flushTranscriptTailOnSessionEnd, false);
assert.equal(isValidReadAloudSdp('v=0\r\no=- 1 2 IN IP4 127.0.0.1'), true);
assert.equal(isValidReadAloudSdp('not-sdp'), false);

assert.equal(
  stripSpeechMarkup('## Result\nDone. [Open file](https://example.test).\n```ts\nconst secret = 1;\n```'),
  'Result Done. Open file. The code is on screen.',
);
const longSpeech = speechChunksForReadAloud(`Intro. ${'word '.repeat(2_000)} Done.`);
assert.ok(longSpeech.length > 1);
assert.ok(longSpeech.every((chunk) => chunk.length <= 1_200));

const route = read('app/api/voice/read-aloud/route.ts');
assert.match(route, /action === 'start'/);
assert.match(route, /action === 'speak'/);
assert.match(route, /action === 'stop'/);
assert.match(route, /action === 'failure'/);
assert.match(route, /FEATURE_DIAGNOSTIC_HEADER/);
assert.match(route, /Cross-origin Read Aloud request/);

const manager = read('lib/voice/codex-read-aloud.ts');
assert.match(manager, /thread\/realtime\/appendSpeech/);
assert.match(manager, /thread\/realtime\/stop/);
assert.match(manager, /SESSION_IDLE_TIMEOUT_MS/);
assert.match(manager, /ephemeral: true/);
assert.match(manager, /inheritEnv: false/);
assert.match(manager, /realtimeStartParams/);
const client = read('lib/voice/codex-read-aloud-client.ts');
assert.match(client, /createMediaStreamDestination\(\)/);
assert.match(client, /gain\.value = 0/);
assert.match(client, /peer\.addTrack\(silentInputTrack, silentInputStream\)/);
assert.doesNotMatch(client, /getUserMedia/);
assert.match(client, /createDataChannel\(READ_ALOUD_EVENT_CHANNEL\)/);
assert.match(client, /parsed\.type === 'response\.done'/);
assert.match(client, /featureFetch\('read-aloud'/);
assert.match(client, /reportFailure/);

const messageRow = read('components/chat/composites/MessageRow.tsx');
assert.match(messageRow, /SpeakMessageButton/);
assert.match(messageRow, /speakCompletedAssistant && !streaming/);
const chatBody = read('components/chat/ChatBody.tsx');
assert.match(chatBody, /completedSpeakOffset/);
assert.match(chatBody, /speakCompletedAssistant=\{offset === completedSpeakOffset\}/);
const composer = read('components/chat/composer/ChatComposer.tsx');
assert.match(composer, /readAloudPlayback\.setLiveVoiceActive/);
const operationId = '00000000-0000-4000-8000-000000000321';
assert.deepEqual(normalizeFeatureTarget({ feature: 'read-aloud', operationId }), { feature: 'read-aloud', operationId });
assert.deepEqual(normalizeFeatureTarget({ feature: 'mcp-operation', operationId, provider: 'codex' }), { feature: 'mcp-operation', operationId, provider: 'codex' });
assert.equal(FEATURE_ADAPTERS['read-aloud'].title, 'Cortex Speak / Read Aloud');
assert.equal(FEATURE_ADAPTERS['mcp-operation'].title, 'Cortex MCP manager operation');
const speechRecord = beginFeatureRecord({ feature: 'read-aloud', operationId }, 'speak');
featureStage(speechRecord, 'renderer_failure', { code: 'no_audio', transport: 'webrtc',
  text: 'PRIVATE_ANSWER', sdp: 'PRIVATE_SDP', audio: 'PRIVATE_AUDIO' });
finishFeatureRecord(speechRecord, 'failed', { fallback: true });
const speechIncident = captureExistingFeature({ version: 2, incidentId: speechRecord.incidentId,
  target: speechRecord.target, capturedAt: Date.now() });
const speechEvidence = capturedFeatureEvidence(speechIncident);
assert.match(JSON.stringify(speechEvidence), /no_audio/);
assert.doesNotMatch(JSON.stringify(speechEvidence), /PRIVATE_/);
const mcpIncident = captureUnknownFeature({ feature: 'mcp-operation', operationId, provider: 'codex' });
assert.deepEqual(mcpIncident.target, { feature: 'mcp-operation', operationId, provider: 'codex' });
const speakButton = read('components/chat/primitives/SpeakMessageButton.tsx');
assert.match(speakButton, /FeatureErrorBlock/);
assert.match(speakButton, /onSelfFix/);
const mcpManager = read('components/McpManagerModal.tsx');
assert.match(mcpManager, /feature: 'mcp-operation'/);
assert.match(mcpManager, /observedFetch\(/);
assert.match(mcpManager, /onSelfFix/);
const userMcps = read('components/user-mcps/UserMcpsPanel.tsx');
assert.match(userMcps, /feature: 'mcp-operation'/);
assert.match(userMcps, /onSelfFix/);
assert.match(read('components/user-mcps/useUserMcps.ts'), /observedFetch\(/);
for (const file of ['components/mcp-manager/AntigravityMcpModal.tsx', 'components/mcp-manager/AntigravityMcpCatalog.tsx']) {
  const source = read(file);
  assert.match(source, /feature: 'mcp-operation'/);
  assert.match(source, /observedFetch\(/);
  assert.match(source, /onSelfFix/);
}
const { exceptionEvent, sanitizeEvent } = require('../electron/observability/policy.js');
const sentryEvent = sanitizeEvent(exceptionEvent(new Error('PRIVATE_ANSWER_TEXT'), {
  runtime: 'renderer', operation: 'request', route: '/api/voice/read-aloud', method: 'POST', status: 502, provider: 'codex',
}));
assert.equal(sentryEvent.tags.route, '/api/voice/read-aloud');
assert.equal(sentryEvent.tags.provider, 'codex');
assert.doesNotMatch(JSON.stringify(sentryEvent), /PRIVATE_ANSWER_TEXT/);

console.log('Read Aloud verification passed.');
