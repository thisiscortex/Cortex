import path from 'node:path';
import { GOOGLE_CLOUD_DIR } from '../google-cloud-mcp';
import { SCRIPTS_DIR } from '../paths';
import { createGoogleCloud } from '../../scripts/google-cloud-mcp/tools.mjs';
import { createGmail } from '../../scripts/google-cloud-mcp/gmail.mjs';
import { clearGoogleCloudGrant, migrateGoogleCloudCredentials, readAdc } from '../../scripts/google-cloud-mcp/credentials.mjs';
import { initializeGoogleCloudCredentialVault } from '../../scripts/google-cloud-mcp/credential-vault.mjs';
import { cancelAuthorization } from '../../scripts/google-cloud-mcp/authorization.mjs';
import { atomicWriteJson, googleCloudPaths, readJson, removeFile } from '../../scripts/google-cloud-mcp/paths.mjs';

export const GOOGLE_ACCOUNT_SCOPES = ['gmail.modify', 'gmail.compose', 'drive', 'sheets', 'docs', 'calendar'] as const;
const paths = googleCloudPaths(GOOGLE_CLOUD_DIR);
let connection: {
  paths: typeof paths;
  cloud: ReturnType<typeof createGoogleCloud>;
  gmail: ReturnType<typeof createGmail>;
} | undefined;

export async function createLocalGoogleCloud() {
  if (!await initializeGoogleCloudCredentialVault()) {
    throw Object.assign(new Error('Local credentials are unavailable.'), { code: 'google_vault_unavailable' });
  }
  if (!connection) {
    migrateGoogleCloudCredentials(paths);
    connection = {
      paths,
      cloud: createGoogleCloud(paths, { helperPath: path.join(SCRIPTS_DIR, 'google-cloud-mcp', 'authorize-helper.mjs') }),
      gmail: createGmail(paths),
    };
  }
  return connection;
}

export async function restoreLocalGmailAccess() {
  const { paths } = await createLocalGoogleCloud();
  const access = readJson(paths.gmailAccess);
  if (access?.disconnected) atomicWriteJson(paths.gmailAccess, { ...access, disconnected: false });
}

export async function revokeLocalGoogleGrant() {
  const { paths, gmail } = await createLocalGoogleCloud();
  cancelAuthorization(paths);
  removeFile(paths.authorization);
  // Disarm Gmail immediately, including any dispatch still preparing a token.
  gmail.disconnect();
  const adc = readAdc(paths);
  if (adc) {
    const response = await fetch('https://oauth2.googleapis.com/revoke', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: adc.refresh_token }),
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    }).catch(() => null);
    if (!response?.ok) {
      const body = response?.status === 400 ? await response.json().catch(() => null) : null;
      if (body?.error !== 'invalid_token') throw Object.assign(new Error('Google account could not be disconnected.'), { code: 'google_revoke_failed' });
    }
  }
  clearGoogleCloudGrant(paths);
}
