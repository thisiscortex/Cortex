import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { redactIntelDiagnostic, readDiagnosticLog } from './collect-intel-diagnostics.mjs';

const installer = fs.readFileSync('install.sh', 'utf8');
const zipLine = installer.match(/^APP_ZIP=.*$/m)?.[0];
const zipPrefix = installer.match(/^APP_ZIP="([^"]+)-\$\{ARCH\}\.zip"/m)?.[1];
assert.ok(zipLine && zipPrefix);
const block = installer.match(/^detect_installer_arch\(\) \{[\s\S]*?^\}/m)?.[0];
assert.ok(block);
const baseEnv = { ...process.env, CORTEX_ARCH: '', CORTEX_LOCAL_DIR: '' };
for (const arch of ['arm64', 'x64']) {
  const result = spawnSync('bash', ['-c', `die() { echo "$*"; exit 1; }; warn() { echo "$*"; }; ${block}; detect_installer_arch; ${zipLine}; echo "artifact=$APP_ZIP"`], { env: { ...baseEnv, CORTEX_ARCH: arch, CORTEX_LOCAL_DIR: '/tmp/fixture' }, encoding: 'utf8' });
  assert.equal(result.status, 0);
  assert.match(result.stdout, new RegExp(`artifact=${zipPrefix}-${arch}.zip`));
}
for (const env of [{ CORTEX_ARCH: 'x64' }, { CORTEX_ARCH: 'aarch64', CORTEX_LOCAL_DIR: '/tmp/fixture' }]) {
  const result = spawnSync('bash', ['-c', `die() { exit 1; }; warn() { :; }; ${block}; detect_installer_arch`], { env: { ...baseEnv, ...env } });
  assert.equal(result.status, 1);
}
const preflight = installer.slice(installer.indexOf('step "Preflight"'), installer.indexOf('ok "macOS / $ARCH"') + 'ok "macOS / $ARCH"'.length);
for (const version of ['11.7.10', '12.0', '27.0']) {
  const result = spawnSync('bash', ['-c', [
    'die() { echo "$*"; exit 1; }; warn() { :; }; step() { :; }; ok() { echo "$*"; };',
    'uname() { if [ "$1" = -s ]; then echo Darwin; else echo arm64; fi; };',
    'sysctl() { case "$*" in *hw.optional.arm64*) echo 1;; *) echo 0;; esac; };',
    `sw_vers() { echo '${version}'; };`, block, preflight,
  ].join('\n')], { env: baseEnv, encoding: 'utf8' });
  assert.equal(result.status, version.startsWith('11.') ? 1 : 0);
  if (version.startsWith('11.')) assert.match(result.stdout, /requires macOS 12 or later/);
}
const missingAsset = installer.match(/^missing_release_asset\(\) \{[\s\S]*?^\}/m)?.[0];
assert.ok(missingAsset);
const missing = spawnSync('bash', ['-c', `die() { echo "$*"; exit 1; }; ${missingAsset}; missing_release_asset ${zipPrefix}-x64.zip`], { env: { ...baseEnv, TAG: `${zipPrefix.toLowerCase()}-v-test` }, encoding: 'utf8' });
assert.equal(missing.status, 1);
assert.match(missing.stdout, new RegExp(`Intel Mac build.*${zipPrefix}-x64.zip`));
const workflow = fs.readFileSync('.github/workflows/release.yml', 'utf8');
assert.match(workflow, /runner: macos-15-intel/);
assert.match(workflow, /needs: \[build, support-bundle, smoke-intel\]/);
assert.match(workflow, /verify-macho-arch\.mjs/);
assert.match(workflow, /draft: true/);
assert.match(workflow, /\$APP_NAME-arm64\.zip.*\$APP_NAME-x64\.zip/);
for (const product of ['cortex', 'w3i']) {
  const profile = JSON.parse(fs.readFileSync(`products/${product}/profile.json`, 'utf8'));
  assert.equal(profile.release.macX64Artifact, `${profile.productName}-x64.zip`);
}
const secrets = ['ghp_' + 'a'.repeat(30), 'github_pat_' + 'b'.repeat(30), 'sk-' + 'c'.repeat(25), 'very-secret-password', 'rawCookie', 'rawBearer', 'urlSecret', 'genericTokenValue', 'pemSecretValue'];
const raw = `safe architecture x64\n${secrets.slice(0, 3).join('\n')}\nPASSWORD=${secrets[3]}\nCookie: session=${secrets[4]}\nAuthorization: Bearer ${secrets[5]}\nhttps://example.test/?token=${secrets[6]}\nCORTEX_BOT_TOKEN=${secrets[7]}\n-----BEGIN PRIVATE KEY-----\n${secrets[8]}\n-----END PRIVATE KEY-----`;
const safe = redactIntelDiagnostic(raw);
for (const secret of secrets) assert.ok(!safe.includes(secret));
assert.match(safe, /safe architecture x64/);
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'intel-diagnostics-test-'));
try {
  const log = path.join(scratch, 'install.log');
  fs.writeFileSync(log, raw);
  for (const secret of secrets) assert.ok(!readDiagnosticLog(log).includes(secret));
  fs.symlinkSync(log, path.join(scratch, 'alias.log'));
  assert.throws(() => readDiagnosticLog(path.join(scratch, 'alias.log')), /regular file/);
} finally { fs.rmSync(scratch, { recursive: true, force: true }); }
console.log('Intel installer override, atomic workflow, product artifacts and diagnostic redaction: PASS');
