import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const source = fs.readFileSync(path.join(root, 'electron/local-concierge-windows-voicemeeter-engine.js'), 'utf8');
const route = fs.readFileSync(path.join(root, 'electron/local-concierge-windows-call-audio.js'), 'utf8');
const driver = fs.readFileSync(path.join(root, 'native/windows-call-audio-driver/README.md'), 'utf8');

assert.match(source, /VBVMR_RunVoicemeeter/);
assert.match(source, /VBVMR_SetParameterFloat/);
assert.match(source, /VBVMR_GetParameterFloat/);
assert.match(source, /Strip\[3\]\.B1/);
assert.match(source, /Strip\[4\]\.B2/);
assert.match(route, /SetDefaultEndpoint/);
assert.match(route, /eCommunications/);
assert.match(driver, /Layer A/);
assert.match(driver, /Layer B/);
assert.match(driver, /Layer C/);

console.log('PASS: Windows VoiceMeeter lifecycle, bus readback, and communications-default lease are source-gated; physical audio remains a separate evidence gate.');
