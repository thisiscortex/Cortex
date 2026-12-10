import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const PROVIDERS = new Set(['claude', 'codex', 'meta', 'local', 'antigravity', 'grok', 'kimi']);
function safeRead(file, maximum = 64 * 1024) { const stat = fs.lstatSync(file); return stat.isFile() && !stat.isSymbolicLink() && stat.size <= maximum ? fs.readFileSync(file) : null; }
function receiptPayload(receipt) { return JSON.stringify({ schemaVersion: receipt.schemaVersion, product: receipt.product, descriptorId: receipt.descriptorId, productVersion: receipt.productVersion, runtimeRevision: receipt.runtimeRevision, targetId: receipt.targetId, artifactSha256: receipt.artifactSha256, installRoot: receipt.installRoot, driverHost: receipt.driverHost, installedAt: receipt.installedAt }); }

/** Synchronous, disk-only startup probe. It deliberately never launches Cua. */
export function resolveCuaCapability(env = process.env) {
  if (env.CC_CUA_ENABLED !== '1' || !PROVIDERS.has(env.CC_PROVIDER) || !env.CC_SLUG || !env.CC_SESSION_KEY) return false;
  const root = env.CORTEX_CUA_DRIVER_ROOT; const keyFile = env.CORTEX_CUA_DRIVER_RECEIPT_KEY_FILE; const descriptorFile = env.CORTEX_CUA_DRIVER_DESCRIPTOR_FILE;
  if (!root || !keyFile || !descriptorFile || !path.isAbsolute(root) || !path.isAbsolute(keyFile) || !path.isAbsolute(descriptorFile)) return false;
  try {
    const descriptorBytes = safeRead(descriptorFile);
    if (!descriptorBytes) return false;
    const descriptor = JSON.parse(descriptorBytes.toString('utf8'));
    const targetId = `${process.platform}-${process.arch === 'x64' ? 'x64' : process.arch}`;
    const target = descriptor.targets?.[targetId]; const pin = JSON.parse(safeRead(path.join(root, 'active.json')).toString('utf8'));
    const receipt = JSON.parse(safeRead(path.join(root, 'receipts', `${descriptor.descriptorId}.json`)).toString('utf8')); const key = safeRead(keyFile, 128);
    if (!target || target.status !== 'active' || !key || key.length !== 32 || pin?.descriptorId !== descriptor.descriptorId || pin?.targetId !== targetId || receipt?.descriptorId !== descriptor.descriptorId || receipt?.targetId !== targetId || receipt?.artifactSha256 !== target.artifact.sha256) return false;
    const expected = Buffer.from(crypto.createHmac('sha256', key).update(receiptPayload(receipt)).digest('hex'), 'hex'); const actual = Buffer.from(receipt.authTag || '', 'hex');
    if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return false;
    const installRoot = path.resolve(root, 'installs', descriptor.descriptorId);
    if (path.resolve(pin.installRoot || '') !== installRoot || path.resolve(receipt.installRoot || '') !== installRoot) return false;
    return target.expectedInstalledPaths.every((relative) => { const candidate = path.resolve(installRoot, ...relative.split('/')); const stat = candidate.startsWith(`${installRoot}${path.sep}`) && fs.lstatSync(candidate); return stat?.isFile() && !stat.isSymbolicLink() && stat.nlink === 1; });
  } catch { return false; }
}
