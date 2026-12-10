import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  canonicalJson,
  packageRegistrySigningPayload,
  validateSignedPackageRegistry,
  verifyPackageRegistrySignature,
  type SignedPackageRegistry,
} from '../lib/appstore/registry';

function fail(message: string): never {
  throw new Error(message);
}

function option(name: string): string | null {
  const index = process.argv.indexOf(name);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1]! : null;
}

function readPrivateKey(filePath: string): crypto.KeyObject {
  const absolute = path.resolve(filePath);
  const stat = fs.lstatSync(absolute);
  if (!stat.isFile() || stat.isSymbolicLink()) fail('The registry private key must be a regular file.');
  if (process.platform !== 'win32' && (stat.mode & 0o077) !== 0) {
    fail('The registry private key must not be readable by group or other users (chmod 600).');
  }
  return crypto.createPrivateKey(fs.readFileSync(absolute));
}

function main(): void {
  const input = option('--input');
  const output = option('--output');
  const privateKeyPath = option('--private-key') || process.env.APP_STORE_REGISTRY_PRIVATE_KEY || null;
  const keyId = option('--key-id') || process.env.APP_STORE_REGISTRY_KEY_ID || null;
  const publicKeyOutput = option('--public-key-output');
  if (!input || !output || !privateKeyPath || !keyId) {
    fail('Usage: bun scripts/sign-appstore-registry.ts --input registry.unsigned.json --output registry.json --private-key key.pem --key-id cortex-registry-YYYY [--public-key-output public.pem]');
  }

  const unsigned = JSON.parse(fs.readFileSync(path.resolve(input), 'utf8')) as Record<string, unknown>;
  if ('signature' in unsigned) fail('The unsigned registry input must not contain signature.');
  const placeholder = Buffer.alloc(64).toString('base64url');
  const parsed = validateSignedPackageRegistry({
    ...unsigned,
    signature: { algorithm: 'ed25519', keyId, value: placeholder },
  });
  const privateKey = readPrivateKey(privateKeyPath);
  if (privateKey.asymmetricKeyType !== 'ed25519') fail('The registry private key must be Ed25519.');
  const signature = crypto.sign(null, packageRegistrySigningPayload(parsed), privateKey).toString('base64url');
  const registry: SignedPackageRegistry = {
    ...parsed,
    signature: { algorithm: 'ed25519', keyId, value: signature },
  };
  const publicKey = crypto.createPublicKey(privateKey);
  verifyPackageRegistrySignature(registry, { [keyId]: publicKey });

  const outputPath = path.resolve(output);
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, `${JSON.stringify(registry, null, 2)}\n`, { mode: 0o644 });
  if (publicKeyOutput) {
    const publicPath = path.resolve(publicKeyOutput);
    fs.mkdirSync(path.dirname(publicPath), { recursive: true });
    fs.writeFileSync(publicPath, publicKey.export({ format: 'pem', type: 'spki' }), { mode: 0o644 });
  }
  console.log(JSON.stringify({
    output: outputPath,
    keyId,
    packages: registry.packages.map(({ id, version }) => ({ id, version })),
    payloadSha256: crypto.createHash('sha256').update(canonicalJson(unsigned)).digest('hex'),
  }, null, 2));
}

try { main(); } catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
