import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { readClient, writeAdc } from './credentials.mjs';
import { startAuthorization } from './oauth.mjs';
import { atomicWriteJson, readJson } from './paths.mjs';

// Cortex spawns app MCPs per provider turn, so a consent the user approves
// after the turn ended must be received by something that outlives the MCP.
// One detached helper process owns each authorization; its progress lives in
// this file so any later turn's `google_cloud_status` can read it.

export function authorizationFile(paths) {
  return paths.authorization;
}

export function readAuthorization(paths) {
  const state = readJson(authorizationFile(paths));
  if (!state) return null;
  // A helper that died without recording an outcome (killed, machine slept
  // past its deadline) must not look like it is still waiting forever.
  if (state.status === 'waiting' && (Date.parse(state.expiresAt) < Date.now() || !processAlive(state.pid))) {
    return { ...state, status: 'expired', error: { code: 'authorization_expired', message: 'The consent link expired; call google_cloud_authorize again.' } };
  }
  return state;
}

function processAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

/** Stops a previous helper so only the newest consent link can complete. */
export function cancelAuthorization(paths) {
  const state = readJson(authorizationFile(paths));
  if (state?.status === 'waiting' && processAlive(state.pid) && state.pid !== process.pid) {
    try { process.kill(state.pid, 'SIGTERM'); } catch {}
  }
}

/**
 * Runs one consent flow in THIS process and records every transition. Used by
 * the detached helper in production and directly by tests.
 */
export async function runAuthorization({ paths, scopes, expectedEmail, fetchImpl, timeoutMs = 10 * 60_000, onUrl, onSettled }) {
  const client = readClient(paths);
  if (!client) throw new Error('no_client');
  const file = authorizationFile(paths);
  const flowId = randomUUID();
  const ownsRecord = () => readJson(file)?.flowId === flowId;
  const record = (patch) => {
    // Uninstall removes the app root; never recreate it from a leftover helper.
    if (!fs.existsSync(paths.root) || !ownsRecord()) return;
    atomicWriteJson(file, { ...(readJson(file) ?? {}), ...patch });
  };
  const flow = await startAuthorization({
    client,
    scopes,
    expectedEmail,
    fetchImpl,
    timeoutMs,
    onTokens: ({ refreshToken, email, scopes }) => {
      if (!fs.existsSync(paths.root) || !ownsRecord() || readClient(paths)?.clientId !== client.clientId) {
        throw new Error('This consent link has been replaced.');
      }
      writeAdc(paths, { client, refreshToken, email, scopes });
    },
  });
  const startedAt = new Date();
  atomicWriteJson(file, {
    flowId,
    pid: process.pid,
    status: 'waiting',
    clientId: client.clientId,
    scopes,
    startedAt: startedAt.toISOString(),
    expiresAt: new Date(startedAt.getTime() + timeoutMs).toISOString(),
    error: null,
    email: null,
  });
  onUrl?.(flow.authUrl);
  const settle = () => new Promise((resolve) => {
    const tick = setInterval(() => {
      const state = flow.state();
      if (state.status === 'waiting') return;
      clearInterval(tick);
      record({ status: state.status, error: state.error, email: state.email, finishedAt: state.finishedAt });
      resolve(state);
    }, 200);
  });
  const done = settle();
  onSettled?.(done);
  return { authUrl: flow.authUrl, done, cancel: () => flow.cancel() };
}
