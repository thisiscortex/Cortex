import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  PONYTAIL_MODES,
  isPonytailMode,
  ponytailSupportedForProvider,
  ponytailSystemPrompt,
} from '../lib/ponytail';

assert.deepEqual(PONYTAIL_MODES, ['off', 'lite', 'full', 'ultra']);
assert.equal(isPonytailMode('full'), true);
assert.equal(isPonytailMode('review'), false);
assert.equal(ponytailSystemPrompt('off'), '');
assert.equal(ponytailSupportedForProvider('claude'), true);
assert.equal(ponytailSupportedForProvider('codex'), true);
assert.equal(ponytailSupportedForProvider('kimi'), false);

for (const mode of ['lite', 'full', 'ultra'] as const) {
  const prompt = ponytailSystemPrompt(mode);
  assert.match(prompt, new RegExp(`level: ${mode}`));
  assert.match(prompt, /repository instructions remain authoritative/i);
  assert.match(prompt, /security/i);
  assert.match(prompt, /documentation/i);
  assert.match(prompt, /verification/i);
}

assert.match(ponytailSystemPrompt('full'), /standard library or native platform/i);
assert.match(ponytailSystemPrompt('ultra'), /implement every explicit requirement/i);

function source(relativePath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relativePath), 'utf8');
}

const newSessionRoute = source('app/api/session/new/route.ts');
assert.match(newSessionRoute, /ponytailSystemPrompt\(ponytailMode\)/);
assert.match(newSessionRoute, /setSessionSettings\(result\.sessionId,[\s\S]*ponytailMode/);

const existingSessionRoute = source('app/api/session/[slug]/[sessionId]/route.ts');
assert.match(existingSessionRoute, /ponytailSystemPrompt\(sessionSettings\.ponytailMode\)/);
assert.match(existingSessionRoute, /updateRealtimePonytailMode\(sessionId, settings\.ponytailMode\)/);

const sessionsApp = source('components/SessionsApp.tsx');
assert.match(sessionsApp, /<PonytailModeControl/);
assert.match(sessionsApp, /ponytailMode: ponytailModeRef\.current/);

const modeControl = source('components/ponytail/PonytailModeControl.tsx');
assert.match(modeControl, /<PonytailMark/);
assert.doesNotMatch(modeControl, /Sparkles/);
assert.match(modeControl, /role="menuitemradio"/);
assert.match(modeControl, /role="tooltip"/);
assert.match(modeControl, /Hover or focus a level for details/);
for (const level of ['Off', 'Lite', 'Full', 'Ultra']) {
  assert.match(modeControl, new RegExp(`label: '${level}'`));
}
assert.match(source('components/ponytail/PonytailMark.tsx'), /viewBox="0 0 24 24"/);

const realtimeContext = source('lib/voice/realtime-executor-context.ts');
assert.match(realtimeContext, /ponytailSystemPrompt\(input\.ponytailMode\)/);

const attribution = source('third_party/ponytail/README.md');
assert.match(attribution, /Ponytail v4\.9\.0/);
assert.match(source('third_party/ponytail/LICENSE'), /MIT License/);

console.log('PASS: Cortex-native Ponytail is opt-in, guarded, persisted, and routed to typed and realtime executor turns');
