#!/usr/bin/env node
/** Hermetic proof that Stage B exposes Cua only from authenticated install evidence. */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveCuaCapability } from './computer-mcp/cua-capability.mjs';
import { CUA_READ_ACTIONS, CUA_TOOL, isMutatingCuaAction } from './computer-mcp/cua-schema.mjs';
import { assertReadOnlyCuaAction } from './computer-mcp/cua-policy.mjs';
import { handleCuaTool } from './computer-mcp/cua-bridge.mjs';

function assert(condition, message) { if (!condition) throw new Error(message); }
function payload(receipt) { return JSON.stringify({ schemaVersion: receipt.schemaVersion, product: receipt.product, descriptorId: receipt.descriptorId, productVersion: receipt.productVersion, runtimeRevision: receipt.runtimeRevision, targetId: receipt.targetId, artifactSha256: receipt.artifactSha256, installRoot: receipt.installRoot, driverHost: receipt.driverHost, installedAt: receipt.installedAt }); }

const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'cua-mcp-'));
try {
  const descriptorFile = path.join(process.cwd(), 'addons', 'cua-driver', 'runtime-descriptor.json');
  const descriptor = JSON.parse(fs.readFileSync(descriptorFile, 'utf8'));
  const targetId = `${process.platform}-${process.arch === 'x64' ? 'x64' : process.arch}`;
  const target = descriptor.targets[targetId];
  assert(target?.status === 'active', `fixture host must have an active descriptor target (${targetId})`);
  const root = path.join(fixture, 'driver-state');
  const installRoot = path.join(root, 'installs', descriptor.descriptorId);
  for (const relative of target.expectedInstalledPaths) {
    const file = path.join(installRoot, ...relative.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, 'fixture');
  }
  const keyFile = path.join(fixture, 'receipt.key'); const key = crypto.randomBytes(32);
  fs.writeFileSync(keyFile, key, { mode: 0o600 });
  const receipt = { schemaVersion: 1, product: 'cua-driver', descriptorId: descriptor.descriptorId, productVersion: descriptor.productVersion, runtimeRevision: descriptor.runtimeRevision, targetId, artifactSha256: target.artifact.sha256, installRoot, driverHost: target.driverHost, installedAt: '2026-08-12T00:00:00.000Z' };
  const authenticated = { ...receipt, authTag: crypto.createHmac('sha256', key).update(payload(receipt)).digest('hex') };
  fs.mkdirSync(path.join(root, 'receipts'), { recursive: true });
  fs.writeFileSync(path.join(root, 'active.json'), JSON.stringify({ descriptorId: descriptor.descriptorId, targetId, installRoot }));
  fs.writeFileSync(path.join(root, 'receipts', `${descriptor.descriptorId}.json`), JSON.stringify(authenticated));
  const env = { CC_CUA_ENABLED: '1', CC_PROVIDER: 'codex', CC_SLUG: 'fixture', CC_SESSION_KEY: 'signed-session-key', CORTEX_CUA_DRIVER_ROOT: root, CORTEX_CUA_DRIVER_RECEIPT_KEY_FILE: keyFile, CORTEX_CUA_DRIVER_DESCRIPTOR_FILE: descriptorFile };
  assert(resolveCuaCapability(env), 'valid receipt and pin must expose computer_use');
  assert(resolveCuaCapability({ ...env, CC_PROVIDER: 'meta' }), 'Meta Muse subscription must be eligible for the same receipt-gated computer_use capability');
  fs.writeFileSync(path.join(root, 'active.json'), JSON.stringify({ descriptorId: 'wrong', targetId, installRoot }));
  assert(!resolveCuaCapability(env), 'wrong active pin must fail closed');
  assert(CUA_TOOL.name === 'computer_use', 'tool name must be stable');
  assert(CUA_READ_ACTIONS.join(',') === 'status,doctor,list_apps,list_windows,capture,wait', 'Stage B action allowlist drifted');
  assert(!isMutatingCuaAction('capture') && isMutatingCuaAction('click'), 'mutation classification drifted');
  assertReadOnlyCuaAction({ action: 'capture', mode: 'ax' });
  let rejected = false; try { assertReadOnlyCuaAction({ action: 'click' }); } catch { rejected = true; }
  assert(rejected, 'mutating action must be rejected');
  const response = await handleCuaTool({ action: 'capture', mode: 'ax' }, { imagePolicy: 'ax-only' });
  assert(response.isError === true && response.content[0].text.includes('cua_service_unavailable'), 'Stage B must not fall back to foreground capture');
  console.log('PASS verify-cua-driver-mcp');
} finally { fs.rmSync(fixture, { recursive: true, force: true }); }
