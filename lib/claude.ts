import path from 'path';
import fs from 'fs';
import os from 'os';
import { spawn } from 'child_process';
import { claudeDesktopRequiredPayload } from './claude-desktop';
import { scrubLocalConciergeProviderEnvironment } from './local-concierge/mcp';
import { CORTEX_DATA_DIR, SCRIPTS_DIR, findPythonBin } from './paths';

/**
 * Bridge to claude.ai's private API. Cookies are extracted from the Claude
 * Desktop cookie store by `claude_cookies.py`; requests go through
 * `claude_api.py`, which uses Chrome TLS impersonation to clear Cloudflare.
 */

type Cookies = Record<string, string> & { lastActiveOrg?: string };

export interface ClaudeConversationSearchResult {
  id: string;
  name: string;
  updatedAt?: string;
  createdAt?: string;
  searchPreview?: string;
}

export const CLAUDE_LOGIN_REQUIRED_CODE = 'CLAUDE_LOGIN_REQUIRED';
export const CLAUDE_LOGIN_URL = 'https://claude.ai/';
export const CLAUDE_LOGIN_REQUIRED_MESSAGE =
  'Claude is not logged in. Open Claude Desktop or Claude.ai, sign in, then try again.';

export function claudeLoginRequiredPayload(message = CLAUDE_LOGIN_REQUIRED_MESSAGE) {
  return claudeDesktopRequiredPayload(message);
}

export function isClaudeLoginRequiredError(value: unknown): boolean {
  const text =
    typeof value === 'string'
      ? value
      : value instanceof Error
        ? value.message
        : JSON.stringify(value || '');
  return /lastActiveOrg|cookie store not found|signed in|logged in|account_session_invalid|\b401\b|\b403\b|unauthor|permission_error/i.test(text);
}

// Windows Python defaults to the locale code page (cp1252) for stdio, which
// throws UnicodeEncodeError when a claude.ai response contains non-Latin-1
// characters (e.g. a Vietnamese conversation title). Force UTF-8 for every
// spawned Python so stdout round-trips cleanly. No-op off Windows.
const PY_ENV: NodeJS.ProcessEnv =
  scrubLocalConciergeProviderEnvironment(process.platform === 'win32'
    ? { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' }
    : { ...process.env });

// Persisted cache of decrypted cookies. Extraction triggers a macOS Keychain
// prompt ("Claude Safe Storage"), so caching to disk lets the app reuse the
// cookies across restarts instead of prompting on every launch. The values
// include the auth session token, so the file is written 0600 (owner-only).
// Invalidated on auth failure (see claudeGet) and after a TTL so an expired
// Cloudflare clearance cookie gets refreshed.
const COOKIE_CACHE_FILE = path.join(os.homedir(), '.cortex-ai-sessions-cookies.json');

// Cache for at most 30 days, but never beyond the provider-owned sessionKey
// expiry reported by Claude Desktop. Server-side revocation can still end the
// session earlier; auth failures clear the cache below. The environment override
// remains hours for backward compatibility.
const COOKIE_CACHE_MAX_HOURS = 30 * 24;
const COOKIE_CACHE_TTL_HOURS = (() => {
  const raw = Number(process.env.CORTEX_COOKIE_TTL_HOURS);
  return Number.isFinite(raw) && raw >= 0
    ? Math.min(raw, COOKIE_CACHE_MAX_HOURS)
    : COOKIE_CACHE_MAX_HOURS;
})();
const COOKIE_CACHE_TTL_MS = COOKIE_CACHE_TTL_HOURS * 60 * 60 * 1000;
const COOKIE_EXPIRY_SAFETY_MS = 5 * 60 * 1000;
const ACCOUNT_CACHE_FILE = path.join(CORTEX_DATA_DIR, 'claude-account.json');
const ACCOUNT_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

// Cached for the lifetime of the server process.
let cookieCache: Cookies | null = null;
// In-flight extraction, shared by concurrent callers. Each extraction spawns
// claude_cookies.py, which triggers a "Claude Safe Storage" Keychain prompt, so
// without this a cold start (UI loading accounts + completions + files at once)
// fires one prompt per concurrent caller. Coalescing them yields a single prompt.
let cookieExtraction: Promise<Cookies> | null = null;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeEmail(raw: unknown): string | null {
  const email = String(raw || '').trim().toLowerCase();
  return EMAIL_RE.test(email) ? email : null;
}

function findEmail(value: unknown, depth = 0): string | null {
  if (!value || depth > 5) return null;
  if (typeof value === 'string') return normalizeEmail(value);
  if (Array.isArray(value)) {
    for (const item of value) {
      const email = findEmail(item, depth + 1);
      if (email) return email;
    }
    return null;
  }
  if (typeof value !== 'object') return null;

  const obj = value as Record<string, unknown>;
  for (const key of ['email_address', 'emailAddress', 'email']) {
    const email = normalizeEmail(obj[key]);
    if (email) return email;
  }

  for (const [key, child] of Object.entries(obj)) {
    if (!/account|user|member|profile|email/i.test(key)) continue;
    const email = findEmail(child, depth + 1);
    if (email) return email;
  }

  return null;
}

function readCookieCacheFile(): Cookies | null {
  try {
    const { savedAt, expiresAt, cookies } = JSON.parse(fs.readFileSync(COOKIE_CACHE_FILE, 'utf8'));
    if (!cookies?.lastActiveOrg) return null; // incomplete extraction, ignore
    if (!savedAt || Date.now() - savedAt > COOKIE_CACHE_TTL_MS) return null; // stale
    if (expiresAt && Date.now() >= expiresAt - COOKIE_EXPIRY_SAFETY_MS) return null;
    return cookies;
  } catch {
    return null;
  }
}

function writeCookieCacheFile(cookies: Cookies, providerExpiresAt?: number): void {
  if (COOKIE_CACHE_TTL_MS <= 0) return; // caching disabled
  // Only persist a complete extraction; never cache a partial/empty result.
  if (!cookies?.lastActiveOrg) return;
  try {
    fs.writeFileSync(
      COOKIE_CACHE_FILE,
      JSON.stringify({
        savedAt: Date.now(),
        ...(providerExpiresAt && Number.isFinite(providerExpiresAt) ? { expiresAt: providerExpiresAt } : {}),
        cookies,
      }),
      { mode: 0o600 },
    );
  } catch {
    // Caching is best-effort; a write failure just means we re-extract next time.
  }
}

export function canResolveClaudeAccountWithoutKeychain(): boolean {
  return Boolean(cookieCache || readCookieCacheFile());
}

export function getCachedClaudeAccountEmail(): string | null {
  try {
    const { savedAt, email } = JSON.parse(fs.readFileSync(ACCOUNT_CACHE_FILE, 'utf8'));
    if (!savedAt || Date.now() - savedAt > ACCOUNT_CACHE_TTL_MS) return null;
    return normalizeEmail(email);
  } catch {
    return null;
  }
}

function writeClaudeAccountEmail(email: string): void {
  try {
    fs.mkdirSync(path.dirname(ACCOUNT_CACHE_FILE), { recursive: true });
    fs.writeFileSync(
      ACCOUNT_CACHE_FILE,
      JSON.stringify({ savedAt: Date.now(), email }),
      { mode: 0o600 },
    );
  } catch {
    // Best-effort only. Failure means startup omits Claude account discovery
    // once the cookie cache expires; it must never force a Keychain prompt.
  }
}

export function clearClaudeCookieCache(): void {
  cookieCache = null;
  try {
    fs.rmSync(COOKIE_CACHE_FILE, { force: true });
    fs.rmSync(ACCOUNT_CACHE_FILE, { force: true });
  } catch {
    // ignore
  }
}

export function getCookies(): Promise<Cookies> {
  if (cookieCache) return Promise.resolve(cookieCache);

  // Reuse the persisted cookies if still fresh — avoids the Keychain prompt.
  const fromFile = readCookieCacheFile();
  if (fromFile) {
    cookieCache = fromFile;
    return Promise.resolve(fromFile);
  }

  // Coalesce concurrent extractions onto one claude_cookies.py run (one prompt).
  if (cookieExtraction) return cookieExtraction;

  cookieExtraction = new Promise<Cookies>((resolve, reject) => {
    // On Windows, use the pure-JS extractor (no Python required).
    const bin: string = process.platform === 'win32' ? 'bun' : findPythonBin();
    const args: string[] = process.platform === 'win32'
      ? [path.join(SCRIPTS_DIR, 'claude_cookies_win.mjs')]
      : [path.join(SCRIPTS_DIR, 'claude_cookies.py')];
    const py = spawn(bin, args, { env: PY_ENV });
    let out = '';
    let err = '';
    py.stdout.on('data', (d) => (out += d));
    py.stderr.on('data', (d) => (err += d));
    py.on('error', (e) => reject(e));
    py.on('close', () => {
      try {
        const extracted = JSON.parse(out);
        if (extracted.error) return reject(new Error(extracted.error));
        // New extractors return provider expiry metadata beside the cookie map;
        // accept the legacy direct map so existing support bundles still work.
        const cookies = (extracted.cookies || extracted) as Cookies;
        const providerExpiresAt = Number(extracted.expiresAt);
        // Only cache a complete extraction — an incomplete one (e.g. Claude
        // Desktop not yet signed in) must be retried on the next call, not
        // stuck in memory for the life of the process until a restart.
        if (cookies?.lastActiveOrg) cookieCache = cookies;
        writeCookieCacheFile(cookies, providerExpiresAt);
        resolve(cookies);
      } catch {
        reject(new Error('cookie script failed: ' + (err || out).slice(0, 200)));
      }
    });
  });
  // Clear the in-flight handle once settled so a failure re-extracts next time
  // (and a success has already populated cookieCache for instant reuse).
  cookieExtraction.finally(() => {
    cookieExtraction = null;
  });
  return cookieExtraction;
}

function isAuthError(data: any): boolean {
  return (
    data &&
    (data.type === 'error' ||
      (data.error && typeof data.error === 'object' && data.error.type === 'permission_error') ||
      JSON.stringify(data).includes('account_session_invalid'))
  );
}

export function claudeComplete(params: {
  orgId: string;
  convId: string;
  parentUuid: string;
  humanUuid: string;
  asstUuid: string;
  prompt: string;
  model?: string;
  timezone?: string;
  files?: string[]; // Claude.ai file UUIDs from claudeUpload, attached as images
  cookies: Cookies;
}): Promise<string> {
  return new Promise((resolve, reject) => {
    getCookies()
      .then((cookies) => {
        const py = spawn(findPythonBin(), [path.join(SCRIPTS_DIR, 'claude_completion.py')], { env: PY_ENV });
        py.stdin.write(JSON.stringify({ ...params, cookies }));
        py.stdin.end();

        let out = '';
        let err = '';
        py.stdout.on('data', (d) => (out += d));
        py.stderr.on('data', (d) => (err += d));
        py.on('error', (e) => reject(e));
        py.on('close', () => {
          try {
            const result = JSON.parse(out);
            if (result.error) return reject(new Error(result.error));
            resolve(result.text ?? '');
          } catch {
            reject(new Error('completion script failed: ' + (err || out).slice(0, 200)));
          }
        });
      })
      .catch(reject);
  });
}

// One NDJSON event from claude_completion.py's streaming mode.
export interface ClaudeStreamEvent {
  type: 'delta' | 'done' | 'error';
  text?: string;
  error?: string;
}

/**
 * Streaming variant of claudeComplete: runs claude_completion.py in stream mode
 * and invokes `onEvent` for each NDJSON line as it arrives ({type:'delta'} …
 * {type:'done'}), so the reply renders token-by-token. Resolves when the process
 * exits; a setup failure surfaces as an {type:'error'} event.
 */
export function claudeCompleteStream(
  params: {
    orgId: string;
    convId: string;
    parentUuid: string;
    humanUuid: string;
    asstUuid: string;
    prompt: string;
    model?: string;
    timezone?: string;
    files?: string[];
    cookies: Cookies;
  },
  onEvent: (ev: ClaudeStreamEvent) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const py = spawn(findPythonBin(), [path.join(SCRIPTS_DIR, 'claude_completion.py')], { env: PY_ENV });
    py.stdin.write(JSON.stringify({ ...params, stream: true }));
    py.stdin.end();

    let buffer = '';
    let err = '';
    let sawAuthError = false;
    // The streamer reports every failure as {type:'error'}, so isAuthError (which
    // keys off type:'error') would over-match — only a genuine auth signal in the
    // message should invalidate the cached cookie jar.
    const looksLikeAuthError = (s: unknown) =>
      typeof s === 'string' && /\b401\b|\b403\b|account_session_invalid|unauthor|permission_error/i.test(s);
    const handleLine = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let msg: any;
      try {
        msg = JSON.parse(trimmed);
      } catch {
        return;
      }
      if (msg.type) {
        if (msg.type === 'error' && looksLikeAuthError(msg.error)) sawAuthError = true;
        onEvent(msg as ClaudeStreamEvent);
      } else if (msg.error) {
        if (looksLikeAuthError(msg.error)) sawAuthError = true;
        onEvent({ type: 'error', error: msg.error });
      }
    };

    py.stdout.on('data', (d) => {
      buffer += d.toString();
      let idx: number;
      while ((idx = buffer.indexOf('\n')) !== -1) {
        handleLine(buffer.slice(0, idx));
        buffer = buffer.slice(idx + 1);
      }
    });
    py.stderr.on('data', (d) => (err += d));
    py.on('error', (e) => reject(e));
    py.on('close', () => {
      if (buffer.trim()) handleLine(buffer);
      // A rejected cookie means the cached jar is stale; drop it so the next
      // call re-extracts, mirroring the other Claude calls.
      if (sawAuthError) clearClaudeCookieCache();
      resolve();
    });
  });
}

export interface ClaudeUploadResult {
  uuid: string;
  name: string;
  isImage: boolean;
}

/**
 * Upload a local file to Claude.ai's file API and return its uuid so it can be
 * attached to a conversation completion. Uses the same Keychain-free cookie
 * path as the other calls.
 */
export function claudeUpload(params: {
  orgId: string;
  filePath: string;
  fileName: string;
  contentType?: string;
}): Promise<ClaudeUploadResult> {
  return new Promise((resolve, reject) => {
    getCookies()
      .then((cookies) => {
        const py = spawn(findPythonBin(), [path.join(SCRIPTS_DIR, 'claude_upload.py')], { env: PY_ENV });
        py.stdin.write(JSON.stringify({ ...params, cookies }));
        py.stdin.end();

        let out = '';
        let err = '';
        py.stdout.on('data', (d) => (out += d));
        py.stderr.on('data', (d) => (err += d));
        py.on('error', (e) => reject(e));
        py.on('close', () => {
          let result: any;
          try {
            result = JSON.parse(out);
          } catch {
            return reject(new Error('upload script failed: ' + (err || out).slice(0, 200)));
          }
          if (isAuthError(result)) clearClaudeCookieCache();
          if (result?.error) return reject(new Error(result.error));
          const uuid = result.file_uuid || result.uuid;
          if (!uuid) return reject(new Error('Upload succeeded but no file uuid in response'));
          resolve({
            uuid,
            name: result.file_name || params.fileName,
            isImage: result.file_kind === 'image',
          });
        });
      })
      .catch(reject);
  });
}

/**
 * Fetch a binary asset (image thumbnail/preview) from claude.ai. The URL needs
 * the auth cookies + TLS impersonation, so the browser can't load it directly —
 * a route handler proxies the bytes returned here.
 */
export function claudeFetchFile(apiPath: string): Promise<{ contentType: string; buffer: Buffer }> {
  return new Promise((resolve, reject) => {
    getCookies()
      .then((cookies) => {
        const py = spawn(findPythonBin(), [path.join(SCRIPTS_DIR, 'claude_file.py')], { env: PY_ENV });
        py.stdin.write(JSON.stringify({ cookies, path: apiPath }));
        py.stdin.end();

        let out = '';
        let err = '';
        py.stdout.on('data', (d) => (out += d));
        py.stderr.on('data', (d) => (err += d));
        py.on('error', (e) => reject(e));
        py.on('close', () => {
          let result: any;
          try {
            result = JSON.parse(out);
          } catch {
            return reject(new Error('file proxy failed: ' + (err || out).slice(0, 200)));
          }
          if (isAuthError(result)) clearClaudeCookieCache();
          if (result?.error) return reject(new Error(result.error));
          resolve({
            contentType: result.contentType || 'application/octet-stream',
            buffer: Buffer.from(result.dataB64 || '', 'base64'),
          });
        });
      })
      .catch(reject);
  });
}

export function claudeGet(apiPath: string): Promise<any> {
  return new Promise((resolve, reject) => {
    getCookies()
      .then((cookies) => {
        const proc = spawn(findPythonBin(), [path.join(SCRIPTS_DIR, 'claude_api.py'), apiPath], { env: PY_ENV });
        // Pass cookies via stdin — keeps the Keychain access in the cookie
        // script and avoids re-prompting in this subprocess.
        proc.stdin.write(JSON.stringify(cookies));
        proc.stdin.end();

        let out = '';
        let err = '';
        proc.stdout.on('data', (d) => (out += d));
        proc.stderr.on('data', (d) => (err += d));
        proc.on('error', (e) => reject(e));
        proc.on('close', () => {
          try {
            const result = JSON.parse(out);
            if (isAuthError(result)) {
              clearClaudeCookieCache(); // drop stale cookies; re-extract (re-prompt) next time
            }
            resolve(result);
          } catch {
            reject(new Error('API error: ' + (out || err).slice(0, 400)));
          }
        });
      })
      .catch(reject);
  });
}

/** Search Claude's organization-wide conversation index, not just recents. */
export async function claudeSearchConversations(
  orgId: string,
  query: string,
  limit = 25,
): Promise<ClaudeConversationSearchResult[]> {
  const text = query.trim();
  if (!text) return [];
  const params = new URLSearchParams({
    query: text,
    n: String(Math.max(1, Math.min(50, Math.floor(limit) || 25))),
    target_snippet_size: '180',
  });
  const data = await claudeGet(`/api/organizations/${encodeURIComponent(orgId)}/conversation/search/v2?${params}`);
  if (data?.error) throw new Error(typeof data.error === 'string' ? data.error : 'Claude conversation search failed.');
  const results = Array.isArray(data?.data) ? data.data : [];
  const seen = new Set<string>();
  return results.flatMap((result: any) => {
    const conversation = result?.conversation;
    const id = typeof conversation?.uuid === 'string' ? conversation.uuid : '';
    if (!id || seen.has(id)) return [];
    seen.add(id);
    const preview = typeof result?.matched_snippet?.text === 'string'
      ? result.matched_snippet.text.replace(/\s+/g, ' ').trim().slice(0, 500)
      : '';
    return [{
      id,
      name: typeof conversation?.name === 'string' && conversation.name.trim() ? conversation.name : 'Untitled',
      updatedAt: typeof conversation?.updated_at === 'string' ? conversation.updated_at : undefined,
      createdAt: typeof conversation?.created_at === 'string' ? conversation.created_at : undefined,
      ...(preview ? { searchPreview: preview } : {}),
    }];
  });
}

// POST to a claude.ai API path with a JSON body. Mirrors claudeGet but rejects
// on an error result so write callers don't have to re-check the payload.
export function claudePost(apiPath: string, body: unknown): Promise<any> {
  return new Promise((resolve, reject) => {
    getCookies()
      .then((cookies) => {
        const proc = spawn(findPythonBin(), [
          path.join(SCRIPTS_DIR, 'claude_api.py'),
          apiPath,
          'POST',
        ], { env: PY_ENV });
        proc.stdin.write(JSON.stringify({ cookies, body }));
        proc.stdin.end();

        let out = '';
        let err = '';
        proc.stdout.on('data', (d) => (out += d));
        proc.stderr.on('data', (d) => (err += d));
        proc.on('error', (e) => reject(e));
        proc.on('close', () => {
          let result: any;
          try {
            result = JSON.parse(out);
          } catch {
            return reject(new Error('API error: ' + (out || err).slice(0, 400)));
          }
          if (isAuthError(result)) {
            clearClaudeCookieCache(); // drop stale cookies; re-extract (re-prompt) next time
          }
          if (result?.error) return reject(new Error(result.error));
          resolve(result);
        });
      })
      .catch(reject);
  });
}

export async function getAccountEmail(): Promise<string> {
  const data = await claudeGet('/api/bootstrap');
  if (data?.error) {
    throw new Error(`Claude bootstrap failed: ${typeof data.error === 'string' ? data.error : JSON.stringify(data.error)}`);
  }
  const email = normalizeEmail(data?.account?.email_address) || findEmail(data);
  if (!email) {
    clearClaudeCookieCache();
    const keys = data && typeof data === 'object' ? Object.keys(data).slice(0, 12).join(', ') : typeof data;
    throw new Error(`Could not resolve Claude account email from /api/bootstrap response. Top-level keys: ${keys}. Is Claude Desktop logged in?`);
  }
  writeClaudeAccountEmail(email);
  return email;
}
