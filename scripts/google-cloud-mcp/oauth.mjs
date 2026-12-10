import crypto from 'node:crypto';
import http from 'node:http';
import {
  CredentialError,
  TOKEN_ENDPOINT,
  emailFromIdToken,
  normalizeEmail,
} from './credentials.mjs';
import { redact } from './paths.mjs';
import { IDENTITY_SCOPES } from './scopes.mjs';

export const AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const DEFAULT_TIMEOUT_MS = 10 * 60_000;

// Cortex keeps its OAuth popup open for 6 s after the last Google page (so a
// sign-in cannot close itself mid-flow); closing is attempted after that.
const AUTO_CLOSE_AFTER_MS = 6_500;

function page(title, body, { autoClose = false } = {}) {
  const escape = (value) => String(value).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const closer = autoClose
    ? '<p id="closing" style="opacity:.7"></p><script>'
      + `const until=Date.now()+${AUTO_CLOSE_AFTER_MS};const note=document.getElementById("closing");`
      + 'const tick=()=>{const left=Math.ceil((until-Date.now())/1000);'
      + 'if(left>0){note.textContent="This window closes in "+left+" s.";return;}'
      // Try closing once: a host that refuses must not be asked every second.
      + 'clearInterval(timer);note.textContent="If this window stays open, close it yourself.";window.close();};'
      + 'const timer=setInterval(tick,1000);tick();</script>'
    : '';
  return `<!doctype html><meta charset="utf-8"><meta name="color-scheme" content="light dark"><title>${escape(title)}</title>`
    + '<style>:root{--bg:#f7f7f4;--fg:#1f2328}@media (prefers-color-scheme:dark){:root{--bg:#161616;--fg:#ececec}}'
    + 'body{background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 16px}</style>'
    + `<body><h2>${escape(title)}</h2><p>${escape(body)}</p>${closer}</body>`;
}

/**
 * One authorization-code flow with PKCE against a loopback redirect, which is
 * what Google allows for Desktop OAuth clients. The refresh token only ever
 * exists inside this process and the credential file `onTokens` writes.
 *
 * Returns immediately with the consent URL; `state()` reports progress so a
 * caller can poll instead of holding a tool call open.
 */
export async function startAuthorization({
  client,
  scopes,
  expectedEmail,
  onTokens,
  fetchImpl = fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
}) {
  const expected = normalizeEmail(expectedEmail);
  const oauthState = crypto.randomBytes(32).toString('base64url');
  const verifier = crypto.randomBytes(64).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  const progress = { status: 'waiting', startedAt: new Date().toISOString(), error: null, email: null };
  let settled = false;

  const server = http.createServer((request, response) => {
    handle(request, response).catch((error) => {
      finish('failed', error instanceof CredentialError ? error.code : 'authorization_failed', redact(error?.message ?? error));
      respond(response, 500, 'Authorization failed', 'Return to Cortex; the assistant will show what went wrong.');
    });
  });
  const redirectUri = await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}/`));
  });
  const timer = setTimeout(() => finish('expired', 'authorization_expired', 'Nobody approved the consent screen in time.'), timeoutMs);

  function respond(response, status, title, body, options) {
    if (response.headersSent) return;
    response.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    response.end(page(title, body, options));
  }

  function finish(status, code = null, message = null) {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    progress.status = status;
    progress.error = code ? { code, message } : null;
    progress.finishedAt = new Date().toISOString();
    server.close();
  }

  async function handle(request, response) {
    const url = new URL(request.url ?? '/', redirectUri);
    if (request.method !== 'GET' || url.pathname !== '/') return respond(response, 404, 'Not found', '');
    if (settled) return respond(response, 410, 'Already finished', 'This authorization link was already used. Return to Cortex.');
    // A request without our state is someone else's page probing the port, not
    // Google; it neither completes nor cancels the flow.
    if (url.searchParams.get('state') !== oauthState) {
      return respond(response, 400, 'Unexpected request', 'This sign-in response does not belong to the pending authorization.');
    }
    const denied = url.searchParams.get('error');
    if (denied) {
      finish('failed', denied === 'access_denied' ? 'consent_denied' : 'authorization_failed', `Google returned ${denied}.`);
      return respond(response, 200, 'Authorization cancelled', 'Nothing was saved. Return to Cortex.', { autoClose: true });
    }
    const code = url.searchParams.get('code');
    if (!code) return respond(response, 400, 'Missing code', 'Google did not return an authorization code.');

    const tokenResponse = await fetchImpl(TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        client_id: client.clientId,
        client_secret: client.clientSecret,
        redirect_uri: redirectUri,
        code_verifier: verifier,
      }),
      signal: AbortSignal.timeout(20_000),
    });
    const tokens = await tokenResponse.json().catch(() => ({}));
    if (!tokenResponse.ok) throw new CredentialError(`Google refused the code exchange (${tokens.error ?? tokenResponse.status}).`, 'token_exchange_failed');
    const granted = String(tokens.scope ?? '').split(/\s+/).filter(Boolean);
    // Consent screens let the user untick individual permissions. Saving a
    // partial grant would replace a working token with a weaker one.
    const missing = scopes.filter((scope) => !granted.includes(scope));
    if (missing.length) {
      throw new CredentialError(`These permissions were not granted, tick them on the consent screen: ${missing.join(', ')}`, 'scope_not_granted');
    }
    const email = emailFromIdToken(tokens.id_token);
    if (expected && email !== expected) {
      throw new CredentialError(`You approved as ${email || 'an unknown account'}, not ${expected}. Nothing was saved.`, 'account_mismatch');
    }
    if (!tokens.refresh_token) throw new CredentialError('Google did not return a refresh token.', 'no_refresh_token');
    onTokens({ refreshToken: tokens.refresh_token, email, scopes: granted.filter((scope) => scopes.includes(scope)) });
    progress.email = email || null;
    finish('completed');
    respond(response, 200, 'Google account connected', 'Return to Cortex; the assistant can now use the permissions you approved.', { autoClose: true });
  }

  const authUrl = `${AUTH_ENDPOINT}?${new URLSearchParams({
    client_id: client.clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: [...IDENTITY_SCOPES, ...scopes].join(' '),
    access_type: 'offline',
    prompt: 'consent select_account',
    include_granted_scopes: 'false',
    state: oauthState,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    ...(expected ? { login_hint: expected } : {}),
  })}`;

  return {
    authUrl,
    redirectUri,
    state: () => ({ ...progress }),
    cancel: () => finish('cancelled', 'authorization_cancelled', 'A newer authorization replaced this one.'),
  };
}
