#!/usr/bin/env node
// Detached consent helper, started by `google_cloud_authorize`. It outlives the
// MCP process (which Cortex ends with each provider turn), listens on the
// loopback redirect until the user approves, denies, or the link expires,
// writes the credential, and exits. First stdout line: {"authUrl": …} or
// {"error": …}. argv: expected email (may be empty), space-separated scopes.
import { runAuthorization } from './authorization.mjs';
import { googleCloudPaths, redact } from './paths.mjs';
import { readGoogleCloudCredentialKeyFromStdin } from './credential-vault.mjs';

const expectedEmail = process.argv[2] || '';
const scopes = String(process.argv[3] || '').split(/\s+/).filter(Boolean);
try {
  if (process.argv[4] !== '--credential-key-stdin') throw new Error('Secure local storage is unavailable.');
  await readGoogleCloudCredentialKeyFromStdin();
  const flow = await runAuthorization({
    paths: googleCloudPaths(),
    scopes,
    expectedEmail,
    onUrl: (authUrl) => process.stdout.write(`${JSON.stringify({ authUrl })}\n`),
  });
  process.on('SIGTERM', () => {
    flow.cancel();
    setTimeout(() => process.exit(0), 300);
  });
  await flow.done;
  setTimeout(() => process.exit(0), 300);
} catch (error) {
  process.stdout.write(`${JSON.stringify({ error: redact(error?.message ?? error) })}\n`);
  process.exit(1);
}
