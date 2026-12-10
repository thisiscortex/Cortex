import crypto from 'node:crypto';
import {
  installGoogleCloudCredentialKey,
  isDevelopmentVaultDeliveryEnabled,
} from '../../../../scripts/google-cloud-mcp/credential-vault.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const headers = { 'Cache-Control': 'no-store' };

/**
 * Development-only key delivery for `electron:dev`, where Next is a sibling
 * process instead of an Electron utilityProcess with a private parentPort.
 * Electron main posts the device key here with the per-launch token minted by
 * scripts/electron-dev.js. Packaged builds never enable this route.
 */
function authorized(request: Request) {
  const expected = process.env.ELECTRON_GOOGLE_VAULT_TOKEN || '';
  const supplied = request.headers.get('x-cortex-google-vault-token') || '';
  return supplied.length === expected.length
    && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(supplied));
}

export async function POST(request: Request) {
  if (!isDevelopmentVaultDeliveryEnabled() || !authorized(request)) {
    return new Response(null, { status: 404, headers });
  }
  let key: Buffer | null = null;
  try {
    const body = await request.json() as { key?: unknown };
    if (typeof body?.key !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(body.key)) {
      return new Response(null, { status: 400, headers });
    }
    key = Buffer.from(body.key, 'base64');
    installGoogleCloudCredentialKey(key);
    return new Response(null, { status: 204, headers });
  } catch {
    return new Response(null, { status: 409, headers });
  } finally {
    key?.fill(0);
  }
}
