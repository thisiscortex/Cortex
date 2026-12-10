import assert from 'node:assert/strict';
import {
  NETWORK_UNAVAILABLE_CODE,
  NETWORK_UNAVAILABLE_MESSAGE,
  isNetworkUnavailableCode,
  isNetworkUnavailableMessage,
} from '../lib/network/network-unavailable';
import { isLikelyLocalFixableError } from '../lib/fixable-error';
import { isCodexCliLoginRequiredError } from '../lib/codex-cli-auth';
import en from '../messages/en.json';
import vi from '../messages/vi.json';
import fr from '../messages/fr.json';

let passed = 0;
const ok = async (name: string, fn: () => void | Promise<void>) => { await fn(); passed++; console.log(`ok - ${name}`); };

const OFFLINE = [
  'workspace routing discovery failed',
  'Workspace routing discovery failed.',
  'stream disconnected before completion: error sending request for url (https://chatgpt.com/backend-api/codex/responses)',
  'error sending request for url (https://chatgpt.com/backend-api/wham/usage): client error (Connect): dns error: failed to lookup address information: nodename nor servname provided, or not known',
  'getaddrinfo ENOTFOUND api.anthropic.com',
  'connect ENETUNREACH 104.18.32.47:443',
  'Network is unreachable (os error 51)',
  'curl: (6) Could not resolve host: chatgpt.com',
];

const NOT_OFFLINE = [
  'workspace routing discovery unauthorized (401)',
  'workspace routing discovery cancelled',
  'account changed during workspace routing discovery',
  'workspace routing requires a ChatGPT account id',
  'Thread abc already has an active writer',
  'turn failed',
  'ENOENT: no such file or directory, open /tmp/x',
  '',
];

async function main() {
  await ok('offline provider failures are classified', () => {
    for (const message of OFFLINE) assert.equal(isNetworkUnavailableMessage(message), true, message);
  });

  await ok('auth, lifecycle and local failures are not classified as offline', () => {
    for (const message of NOT_OFFLINE) assert.equal(isNetworkUnavailableMessage(message), false, message);
    assert.equal(isNetworkUnavailableMessage(undefined), false);
    assert.equal(isNetworkUnavailableMessage({ message: OFFLINE[0] }), false, 'only strings are inspected');
  });

  await ok('the code predicate is exact', () => {
    assert.equal(isNetworkUnavailableCode(NETWORK_UNAVAILABLE_CODE), true);
    assert.equal(isNetworkUnavailableCode('NETWORK_UNAVAILABLE'), false);
    assert.equal(isNetworkUnavailableCode(undefined), false);
  });

  await ok('Codex protocol errors map offline failures to network_unavailable (503) and keep the raw detail', async () => {
    const { codexProtocolError } = await import('../lib/engines/codex-app-server');
    const warn = console.warn;
    console.warn = () => {};
    try {
      const offline = codexProtocolError({ message: 'workspace routing discovery failed' }, 'turn failed') as Error & { status?: number; code?: string; detail?: string };
      assert.equal(offline.message, NETWORK_UNAVAILABLE_MESSAGE);
      assert.equal(offline.status, 503);
      assert.equal(offline.code, NETWORK_UNAVAILABLE_CODE);
      assert.equal(offline.detail, 'workspace routing discovery failed');

      const auth = codexProtocolError({ message: 'workspace routing discovery unauthorized (401)' }, 'turn failed') as Error & { status?: number; code?: string };
      assert.equal(auth.message, 'workspace routing discovery unauthorized (401)', '401 keeps its wording so login recovery still triggers');
      assert.equal(auth.status, 502);
      assert.equal(auth.code, undefined);
      assert.equal(isCodexCliLoginRequiredError(auth), true);

      const other = codexProtocolError({ error: { message: 'model overloaded' } }, 'turn failed') as Error & { status?: number };
      assert.equal(other.message, 'model overloaded');
      assert.equal(other.status, 502);
    } finally {
      console.warn = warn;
    }
  });

  await ok('the offline message never looks like a login failure', () => {
    assert.equal(isCodexCliLoginRequiredError(NETWORK_UNAVAILABLE_MESSAGE), false);
  });

  await ok('offline errors never offer a local AI repair', () => {
    assert.equal(isLikelyLocalFixableError({ code: NETWORK_UNAVAILABLE_CODE, message: NETWORK_UNAVAILABLE_MESSAGE }), false);
    assert.equal(isLikelyLocalFixableError({ message: 'workspace routing discovery failed' }), false, 'raw message from an older server');
    assert.equal(isLikelyLocalFixableError({ code: 'ENOENT', message: 'x' }), true, 'unrelated local errors stay fixable');
  });

  await ok('every locale has the networkStatus strings', () => {
    const keys = Object.keys(en.networkStatus).sort();
    assert.ok(keys.length >= 8);
    for (const [lang, bundle] of [['vi', vi], ['fr', fr]] as const) {
      assert.deepEqual(Object.keys(bundle.networkStatus).sort(), keys, lang);
      for (const key of keys) assert.ok((bundle.networkStatus as Record<string, string>)[key].trim(), `${lang}.${key}`);
    }
  });

  console.log(`\n${passed} checks passed`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
