import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isAppleSilicon, unsupportedOnThisMacReason } from '../lib/platform-support';
import { CORTEX_BUILDER_TARGET } from '../lib/cortex-develop-source';
import { validateArtifacts } from '../lib/builder/release-plan';
import { redact } from '../lib/builder/core';
import { redactIntelDiagnostic } from './collect-intel-diagnostics.mjs';

const intel = { platform: 'darwin', arch: 'x64' };
const arm = { platform: 'darwin', arch: 'arm64' };
assert.equal(isAppleSilicon(intel), false);
assert.equal(isAppleSilicon(arm), true);
for (const feature of ['capforge', 'callbot', 'call-assistant', 'pocket-tts', 'lmstudio']) {
  assert.match(unsupportedOnThisMacReason(feature, intel)!, /Apple Silicon.*Intel/);
  assert.equal(unsupportedOnThisMacReason(feature, arm), null);
  assert.equal(unsupportedOnThisMacReason(feature, { platform: 'win32', arch: 'x64' }), null);
}
assert.equal(unsupportedOnThisMacReason('cortex-builder', intel), null);
assert.deepEqual(CORTEX_BUILDER_TARGET.artifacts.filter((item) => item.kind === 'app-zip').map((item) => item.name), ['Cortex-arm64.zip', 'Cortex-x64.zip']);
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'intel-builder-artifacts-'));
try {
  for (const artifact of CORTEX_BUILDER_TARGET.artifacts) fs.writeFileSync(path.join(scratch, artifact.name), 'fixture');
  const artifacts = validateArtifacts(CORTEX_BUILDER_TARGET, scratch, false);
  assert.ok(artifacts.some((item) => item.key === 'app-arm64'));
  assert.ok(artifacts.some((item) => item.key === 'app-x64'));
  fs.unlinkSync(path.join(scratch, 'Cortex-x64.zip'));
  if (process.platform === 'darwin') assert.throws(() => validateArtifacts(CORTEX_BUILDER_TARGET, scratch, false), /Cortex-x64.zip/);
} finally { fs.rmSync(scratch, { recursive: true, force: true }); }
// The diagnostics boundary retains the existing Builder GitHub filters.
for (const credential of ['ghp_' + 'a'.repeat(30), 'github_pat_' + 'b'.repeat(30)]) {
  assert.ok(!redact(credential).includes(credential));
  assert.equal(redactIntelDiagnostic(credential), redact(credential));
}
console.log('Intel feature policy and required dual Builder artifacts: PASS');
