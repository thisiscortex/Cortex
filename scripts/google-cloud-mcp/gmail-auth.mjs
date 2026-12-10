import { readAuthorization } from './authorization.mjs';
import { normalizeEmail, readClient } from './credentials.mjs';
import { createGmail } from './gmail.mjs';
import { atomicWriteJson, readJson } from './paths.mjs';

export async function connectGmail(paths, { send = false, expectedEmail } = {}, authorize, options) {
  const state = await createGmail(paths, options).status({ ignoreDisconnect: true });
  const account = normalizeEmail(expectedEmail);
  if (expectedEmail && !account) return { error: 'invalid_account' };
  if (account && state.account && state.account !== account) return { error: 'wrong_account' };

  const gate = readJson(paths.gmailAccess);
  const connect = () => atomicWriteJson(paths.gmailAccess, { ...gate, disconnected: false });
  if (state.connected && (!send || state.canSend)) {
    connect();
    return { connected: true, account: state.account, canSend: state.canSend };
  }
  if (readAuthorization(paths)?.status === 'waiting') return { error: 'authorization_pending' };

  if (!readClient(paths)) return { error: 'no_client' };
  const result = await authorize({
    scopes: send ? ['gmail.readonly', 'gmail.send'] : ['gmail.readonly'],
    expectedEmail: state.account || account || undefined,
  });
  if (result.authUrl && readJson(paths.gmailAccess)?.revision === gate?.revision) connect();
  return result;
}
