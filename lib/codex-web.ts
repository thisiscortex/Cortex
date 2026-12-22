import path from 'path';
import { chatGptPartText } from './chatgpt-markup/part-text';
import fs from 'fs';
import os from 'os';
import { spawn } from 'child_process';
import { scrubLocalConciergeProviderEnvironment } from './local-concierge/mcp';
import { SCRIPTS_DIR, findPythonBin } from './paths';
import { excerptAroundMatch } from './search-highlight';

/**
 * Bridge to chatgpt.com's private backend-api, the web counterpart to the local
 * Codex CLI. Mirrors lib/claude.ts, but auth is far simpler: the Codex CLI keeps
 * an OAuth Bearer token in plaintext at ~/.codex/auth.json, so there's no
 * Keychain prompt and no cookie decryption. Requests go through codex_api.py,
 * which uses Chrome TLS impersonation to clear Cloudflare.
 *
 * Read-only: listing and viewing conversations works headlessly, but sending is
 * gated by Cloudflare Turnstile + an OpenAI Sentinel proof-of-work that only a
 * real browser can satisfy — so this bridge intentionally exposes no write path.
 */

const AUTH_FILE = path.join(os.homedir(), '.codex', 'auth.json');
const DEFAULT_CODEX_API_TIMEOUT_MS = Math.max(
  0,
  Number(process.env.CODEX_API_TIMEOUT_MS || 30_000),
);

// Windows Python defaults to the locale code page (cp1252) for stdio, which
// throws UnicodeEncodeError when a chatgpt.com response contains non-Latin-1
// characters (e.g. a Vietnamese conversation title). Force UTF-8 for every
// spawned Python so stdout round-trips cleanly. No-op off Windows. Mirrors
// lib/claude.ts PY_ENV.
const PY_ENV: NodeJS.ProcessEnv =
  scrubLocalConciergeProviderEnvironment(process.platform === 'win32'
    ? { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' }
    : { ...process.env });

export interface CodexAuth {
  token: string;
  accountId: string;
}

/**
 * Read the Codex CLI's stored OAuth token. Unlike Claude's cookie extraction
 * this is a plain file read — no caching layer is needed because there's no
 * Keychain prompt to avoid. The Codex CLI refreshes the token in place.
 */
export function getCodexAuth(): CodexAuth {
  let raw: string;
  try {
    raw = fs.readFileSync(AUTH_FILE, 'utf8');
  } catch {
    throw new Error(
      `Codex auth file not found at ${AUTH_FILE}. Is Codex installed and logged in (run \`codex\`)?`,
    );
  }

  let parsed: any;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`Codex auth file at ${AUTH_FILE} is not valid JSON.`);
  }

  const token = parsed?.tokens?.access_token;
  const accountId = parsed?.tokens?.account_id;
  if (typeof token !== 'string' || !token) {
    throw new Error(
      'No access token in ~/.codex/auth.json (API-key auth, or not logged in with ChatGPT?).',
    );
  }
  return { token, accountId: typeof accountId === 'string' ? accountId : '' };
}

export const CODEX_LOCKED_CHAT_MESSAGE = 'This ChatGPT chat is locked. Unlock it to read or continue it.';

/** An error from a chatgpt.com backend-api call, with the HTTP status and the
 *  server's `detail.code` when the request asked for raw errors. */
export class CodexApiError extends Error {
  constructor(message: string, readonly status?: number, readonly code?: string) {
    super(message);
    this.name = 'CodexApiError';
  }
}

export interface CodexRequestOptions {
  timeoutMs?: number;
  /** Extra headers forwarded by codex_api.py (allowlisted there). Sent through
   *  stdin, never argv, and turns on raw `status`/`code` errors. */
  headers?: Record<string, string>;
}

/** True when a chat read/send failed because the conversation is locked. */
export function isCodexLockedChatError(error: unknown): boolean {
  return error instanceof CodexApiError && error.code === 'locked_chat';
}

function codexApiErrorFrom(result: { error: unknown; status?: unknown; code?: unknown }): CodexApiError {
  const text = String(result.error);
  const status = typeof result.status === 'number'
    ? result.status
    : Number(/^HTTP (\d{3}):/.exec(text)?.[1]) || undefined;
  const code = typeof result.code === 'string'
    ? result.code
    : status === 423 && /"locked_chat"/.test(text) ? 'locked_chat' : undefined;
  return new CodexApiError(code === 'locked_chat' && status === 423 ? CODEX_LOCKED_CHAT_MESSAGE : text, status, code);
}

/**
 * GET a chatgpt.com backend-api path and return the parsed JSON. Rejects on an
 * error result so callers don't have to re-check the payload.
 */
export function codexGet(apiPath: string, options: CodexRequestOptions = {}): Promise<any> {
  return new Promise((resolve, reject) => {
    let auth: CodexAuth;
    try {
      auth = getCodexAuth();
    } catch (e) {
      return reject(e);
    }

    const proc = spawn(findPythonBin(), [path.join(SCRIPTS_DIR, 'codex_api.py'), apiPath], { env: PY_ENV });
    proc.stdin.write(JSON.stringify({
      token: auth.token,
      accountId: auth.accountId,
      ...(options.headers ? { headers: options.headers, rawErrors: true } : {}),
    }));
    proc.stdin.end();

    const timeoutMs = typeof options.timeoutMs === 'number' && Number.isFinite(options.timeoutMs)
      ? Math.max(0, options.timeoutMs)
      : DEFAULT_CODEX_API_TIMEOUT_MS;
    let settled = false;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let out = '';
    let err = '';
    const settle = (fn: () => void) => {
      if (settled) return;
      settled = true;
      if (timeout) clearTimeout(timeout);
      fn();
    };

    if (timeoutMs > 0) {
      timeout = setTimeout(() => {
        try {
          proc.kill('SIGTERM');
        } catch {
          // The process may already have exited between the timer firing and kill.
        }
        settle(() => reject(new Error(
          `Codex API request timed out after ${Math.round(timeoutMs / 1000)}s. Run \`codex\` once to refresh the login, then retry.`,
        )));
      }, timeoutMs);
    }

    proc.stdout.on('data', (d) => (out += d));
    proc.stderr.on('data', (d) => (err += d));
    proc.on('error', (e) => settle(() => reject(e)));
    proc.on('close', () => {
      settle(() => {
        let result: any;
        try {
          result = JSON.parse(out);
        } catch {
          return reject(new Error('Codex API error: ' + (out || err).slice(0, 400)));
        }
        if (result?.error) return reject(codexApiErrorFrom(result));
        resolve(result);
      });
    });
  });
}

export interface CodexConversationSearchResult {
  id: string;
  name: string;
  updatedAt: string;
  createdAt: string;
  searchPreview?: string;
}

/**
 * Search the account-wide ChatGPT conversation index. This is intentionally
 * separate from the paginated recent-conversations endpoint: a title may live
 * outside the sidebar's loaded page. The bridge keeps the OAuth token server
 * side and never accepts a bearer token from the renderer.
 */
export async function codexSearchConversations(
  query: string,
  limit = 20,
): Promise<CodexConversationSearchResult[]> {
  const text = query.trim();
  if (!text) return [];
  const params = new URLSearchParams({
    query: text,
    limit: String(Math.max(1, Math.min(50, Math.floor(limit) || 20))),
    sources: 'conversation',
    entrypoint: 'cortex_sidechat',
  });
  const data = await codexGet(`/backend-api/global/search?${params}`);
  return extractConversationSearchResults(data);
}

export type CodexSearchEntity = 'chat' | 'image' | 'document' | 'project';

export interface CodexSearchHit {
  entity: CodexSearchEntity;
  /** Conversation id, project id, or library item id — the row's stable key. */
  id: string;
  name: string;
  updatedAt: string;
  createdAt: string;
  searchPreview?: string;
  /** Library files only: the download id for the library-file proxy. */
  fileId?: string;
  mimeType?: string;
  fileExtension?: string;
  /** Images only: pre-signed 256px estuary URL for a cheap list thumbnail. */
  thumbnailUrl?: string;
}

const GLOBAL_SEARCH_SOURCES = ['conversation', 'library'] as const;
// A hit's snippet is a whole message; read enough of it to find the match, then
// show only a short excerpt around it.
const GLOBAL_SEARCH_PREVIEW_SOURCE_CHARS = 20_000;
const GLOBAL_SEARCH_PREVIEW_CHARS = 240;

/**
 * Search the account-wide ChatGPT index across chats, library files (images and
 * documents), and projects in one call. `sources` must be repeated query params
 * — the backend rejects a comma-joined value with a 422 literal error — so this
 * appends each source rather than joining. Mirrors ChatGPT's own side-panel
 * search, which is why it stays a superset of codexSearchConversations.
 */
export async function codexGlobalSearch(query: string, limit = 20): Promise<CodexSearchHit[]> {
  const text = query.trim();
  if (!text) return [];
  const params = new URLSearchParams({
    query: text,
    limit: String(Math.max(1, Math.min(50, Math.floor(limit) || 20))),
    entrypoint: 'cortex_sidechat',
  });
  for (const source of GLOBAL_SEARCH_SOURCES) params.append('sources', source);
  const data = await codexGet(`/backend-api/global/search?${params}`);
  return extractGlobalSearchHits(data, text);
}

function extractGlobalSearchHits(data: any, query: string): CodexSearchHit[] {
  const items = Array.isArray(data?.items)
    ? data.items
    : Array.isArray(data?.results)
      ? data.results
      : [];
  const seen = new Set<string>();
  const hits: CodexSearchHit[] = [];
  for (const item of items) {
    const hit = toGlobalSearchHit(item, query);
    if (!hit || seen.has(`${hit.entity}:${hit.id}`)) continue;
    seen.add(`${hit.entity}:${hit.id}`);
    hits.push(hit);
  }
  return hits;
}

function toGlobalSearchHit(item: any, query: string): CodexSearchHit | null {
  if (!item || typeof item !== 'object') return null;
  const sourceType = typeof item.source_type === 'string' ? item.source_type : '';
  const payload = item.payload && typeof item.payload === 'object' ? item.payload : {};
  const name = [item.title, item.name].find((v) => typeof v === 'string' && v.trim())?.trim() || 'Untitled';
  const updatedAt = firstTimestamp(item.update_time, item.updated_at, item.updatedAt);
  const createdAt = firstTimestamp(item.create_time, item.created_at, item.createdAt) || updatedAt;
  // The backend's snippet is the whole matching message, so keep it uncut and
  // window it around the match; clipping from the start hides what matched.
  const fullPreview = firstSearchText(GLOBAL_SEARCH_PREVIEW_SOURCE_CHARS, item.snippet, item.preview, item.highlight, item.highlights);
  const searchPreview = fullPreview ? excerptAroundMatch(fullPreview, query, GLOBAL_SEARCH_PREVIEW_CHARS) : undefined;
  const base = { name, updatedAt, createdAt, ...(searchPreview ? { searchPreview } : {}) };

  if (sourceType === 'conversation') {
    const id = typeof payload.conversation_id === 'string'
      ? payload.conversation_id
      : typeof item.conversation_id === 'string'
        ? item.conversation_id
        : typeof item.id === 'string'
          ? item.id
          : '';
    return id ? { entity: 'chat', id, ...base } : null;
  }

  if (sourceType === 'project') {
    const id = typeof payload.project_id === 'string'
      ? payload.project_id
      : typeof item.id === 'string'
        ? item.id.replace(/^project:/, '')
        : '';
    return id ? { entity: 'project', id, ...base } : null;
  }

  if (sourceType === 'library') {
    // Skip folders — the side-panel tabs only surface images and documents.
    if (payload.kind !== 'library_file') return null;
    const id = typeof payload.library_item_id === 'string'
      ? payload.library_item_id
      : typeof item.id === 'string'
        ? item.id.replace(/^library:/, '')
        : '';
    const fileId = typeof payload.file_id === 'string' ? payload.file_id : undefined;
    if (!id || !fileId) return null;
    const category = typeof payload.library_file_category === 'string' ? payload.library_file_category : '';
    const entity: CodexSearchEntity = category === 'image' ? 'image' : 'document';
    const thumbnailUrl = typeof payload.thumbnail_url === 'string' ? payload.thumbnail_url : undefined;
    return {
      entity,
      id,
      fileId,
      mimeType: typeof payload.mime_type === 'string' ? payload.mime_type : undefined,
      fileExtension: typeof payload.file_extension === 'string' ? payload.file_extension : undefined,
      ...(entity === 'image' && thumbnailUrl ? { thumbnailUrl } : {}),
      ...base,
    };
  }

  return null;
}

function extractConversationSearchResults(data: any): CodexConversationSearchResult[] {
  const collections = [data?.items, data?.results, data?.data?.items, data?.data?.results, data?.data]
    .filter(Array.isArray) as any[][];
  const seen = new Set<string>();
  const results: CodexConversationSearchResult[] = [];
  for (const collection of collections) {
    for (const entry of collection) {
      const item = entry?.conversation || entry?.result?.conversation || entry?.result || entry?.item || entry;
      // global/search result `id` identifies the search source item, while the
      // actual conversation id is nested under payload.conversation_id.
      const id = typeof item?.payload?.conversation_id === 'string'
        ? item.payload.conversation_id
        : typeof entry?.payload?.conversation_id === 'string'
          ? entry.payload.conversation_id
          : typeof item?.conversation_id === 'string'
            ? item.conversation_id
            : typeof entry?.conversation_id === 'string'
              ? entry.conversation_id
              : typeof item?.id === 'string'
                ? item.id
                : '';
      if (!id || seen.has(id)) continue;
      const name = [item?.title, item?.name, entry?.title, entry?.name]
        .find((value) => typeof value === 'string' && value.trim())?.trim() || 'Untitled';
      const updatedAt = firstTimestamp(item?.update_time, item?.updated_at, item?.updatedAt, entry?.update_time, entry?.updated_at);
      const createdAt = firstTimestamp(item?.create_time, item?.created_at, item?.createdAt, entry?.create_time, entry?.created_at) || updatedAt;
      const searchPreview = firstSearchText(
        500,
        item?.snippet,
        item?.preview,
        item?.highlight,
        item?.highlights,
        item?.content,
        item?.message,
        entry?.snippet,
        entry?.preview,
        entry?.highlight,
        entry?.highlights,
        entry?.content,
        entry?.message,
        entry?.text,
      );
      seen.add(id);
      results.push({ id, name, updatedAt, createdAt, ...(searchPreview ? { searchPreview } : {}) });
    }
  }
  return results;
}

function firstTimestamp(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === 'string' && Number.isFinite(new Date(value).getTime())) return value;
    if (typeof value === 'number' && Number.isFinite(value)) {
      const milliseconds = value < 100_000_000_000 ? value * 1000 : value;
      return new Date(milliseconds).toISOString();
    }
  }
  return '';
}

function firstSearchText(limit: number, ...values: unknown[]): string | undefined {
  for (const value of values) {
    const text = searchText(value, limit);
    if (text) return text;
  }
  return undefined;
}

function searchText(value: unknown, limit: number, depth = 0): string | undefined {
  if (depth > 3 || value === null || value === undefined) return undefined;
  if (typeof value === 'string') {
    const text = value.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    return text ? text.slice(0, limit) : undefined;
  }
  if (Array.isArray(value)) {
    const text = value.map((part) => searchText(part, limit, depth + 1)).filter(Boolean).join(' ').trim();
    return text ? text.slice(0, limit) : undefined;
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    for (const key of ['text', 'content', 'value', 'snippet', 'highlighted_text', 'body']) {
      const text = searchText(record[key], limit, depth + 1);
      if (text) return text;
    }
  }
  return undefined;
}

/**
 * POST a chatgpt.com backend-api path with a JSON body and return the parsed
 * response. Unlike the conversation send path (gated by Cloudflare Turnstile +
 * Sentinel proof-of-work), lightweight backend-api mutations like
 * /backend-api/automations/set_status clear with just the OAuth token and
 * Chrome TLS impersonation, so they go through codex_api.py like codexGet.
 */
export function codexPost(
  apiPath: string,
  body: unknown,
  options: CodexRequestOptions = {},
): Promise<any> {
  return new Promise((resolve, reject) => {
    let auth: CodexAuth;
    try {
      auth = getCodexAuth();
    } catch (e) {
      return reject(e);
    }

    const proc = spawn(findPythonBin(), [path.join(SCRIPTS_DIR, 'codex_api.py'), apiPath, 'POST'], { env: PY_ENV });
    proc.stdin.write(JSON.stringify({
      token: auth.token,
      accountId: auth.accountId,
      body,
      ...(options.headers ? { headers: options.headers, rawErrors: true } : {}),
    }));
    proc.stdin.end();

    const timeoutMs = typeof options.timeoutMs === 'number' && Number.isFinite(options.timeoutMs)
      ? Math.max(0, options.timeoutMs)
      : DEFAULT_CODEX_API_TIMEOUT_MS;
    let settled = false;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let out = '';
    let err = '';
    const settle = (fn: () => void) => {
      if (settled) return;
      settled = true;
      if (timeout) clearTimeout(timeout);
      fn();
    };

    if (timeoutMs > 0) {
      timeout = setTimeout(() => {
        try {
          proc.kill('SIGTERM');
        } catch {
          // The process may already have exited between the timer firing and kill.
        }
        settle(() => reject(new Error(
          `Codex API request timed out after ${Math.round(timeoutMs / 1000)}s. Run \`codex\` once to refresh the login, then retry.`,
        )));
      }, timeoutMs);
    }

    proc.stdout.on('data', (d) => (out += d));
    proc.stderr.on('data', (d) => (err += d));
    proc.on('error', (e) => settle(() => reject(e)));
    proc.on('close', () => {
      settle(() => {
        let result: any;
        try {
          result = JSON.parse(out);
        } catch {
          return reject(new Error('Codex API error: ' + (out || err).slice(0, 400)));
        }
        if (result?.error) return reject(codexApiErrorFrom(result));
        resolve(result);
      });
    });
  });
}

/**
 * Pause (is_enabled=false) or resume (true) a ChatGPT scheduled task by its
 * jawbone id via /backend-api/automations/set_status.
 */
export async function codexSetAutomationStatus(jawboneId: string, isEnabled: boolean): Promise<void> {
  await codexPost('/backend-api/automations/set_status', { jawbone_id: jawboneId, is_enabled: isEnabled });
}

// The subset of a saved jawbone the UI needs back after an edit.
export interface CodexAutomation {
  id: string;
  title: string;
  prompt: string;
  schedule: string;
  isEnabled: boolean;
  timezone: string;
  lastRunTime: string | null;
  nextRunTime: string | null;
}

/**
 * Change a scheduled task's recurrence via /backend-api/automations/save. Save
 * replaces the whole jawbone, so the unchanged fields (title, prompt, timezone,
 * notification flags) are read back from the live automations list rather than
 * trusted from the client — only the new iCal `schedule` (and optionally the
 * enabled flag) come from the caller. Returns the saved task's current state.
 */
export async function codexSaveAutomationSchedule(
  jawboneId: string,
  schedule: string,
  isEnabled?: boolean,
): Promise<CodexAutomation> {
  const live = await codexGet('/backend-api/automations?limit=100');
  const items = Array.isArray(live?.items) ? live.items : [];
  const item = items.find((i: any) => i?.id === jawboneId);
  if (!item) throw new Error('Scheduled task not found (it may have been deleted).');

  const saved = await codexPost('/backend-api/automations/save', {
    jawbone_id: jawboneId,
    title: item.title ?? 'Scheduled task',
    schedule,
    is_enabled: typeof isEnabled === 'boolean' ? isEnabled : item.is_enabled !== false,
    prompt: item.prompt ?? '',
    default_timezone: item.default_timezone ?? 'UTC',
    notifications_enabled: item.notifications_enabled ?? false,
    email_enabled: item.email_enabled ?? false,
    timing_mode: 0, // 0 = exact schedule; the only mode the recurrence editor produces
    last_run_time: item.last_run_time ?? null,
  });

  const nextRuns = Array.isArray(saved?.next_run_times) ? saved.next_run_times : [];
  return {
    id: jawboneId,
    title: typeof saved?.title === 'string' ? saved.title : item.title ?? '',
    prompt: typeof saved?.prompt === 'string' ? saved.prompt : item.prompt ?? '',
    schedule: typeof saved?.schedule === 'string' ? saved.schedule : schedule,
    isEnabled: saved?.is_enabled !== false,
    timezone: typeof saved?.default_timezone === 'string' ? saved.default_timezone : item.default_timezone ?? '',
    lastRunTime: typeof saved?.last_run_time === 'string' ? saved.last_run_time : null,
    nextRunTime: typeof nextRuns[0] === 'string' ? nextRuns[0] : null,
  };
}

export interface CodexSendResult {
  reply: string;
  conversationId: string | null;
}

export interface CodexTranscribeResult {
  text: string;
}

// A file already uploaded to the ChatGPT backend (via codexUpload), ready to be
// referenced by a send. Carries everything codex_send.py needs to build the
// message's image_asset_pointer parts and attachment metadata.
export interface CodexAttachment {
  fileId: string;
  name: string;
  mimeType: string;
  size: number;
  isImage: boolean;
  width?: number;
  height?: number;
}

/**
 * Upload a local file to the ChatGPT backend and return its file_id so a send
 * can attach it. Goes through codex_upload.py, which talks to the same Android
 * backend (android.chat.openai.com) as the send path — same plaintext token, no
 * browser. The caller stages the bytes to a temp file first; this reads a path.
 */
export function codexUpload(params: {
  filePath: string;
  fileName: string;
  contentType?: string;
}): Promise<CodexAttachment> {
  return new Promise((resolve, reject) => {
    try {
      getCodexAuth(); // surface a clear "not logged in" error before spawning
    } catch (e) {
      return reject(e);
    }

    const proc = spawn(findPythonBin(), [path.join(SCRIPTS_DIR, 'codex_upload.py')], { env: PY_ENV });
    proc.stdin.write(
      JSON.stringify({
        file_path: params.filePath,
        file_name: params.fileName,
        content_type: params.contentType || 'application/octet-stream',
      }),
    );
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
        return reject(new Error('Codex upload error: ' + (out || err).slice(0, 400)));
      }
      if (result?.error) return reject(new Error(result.error));
      if (!result?.file_id) return reject(new Error('Upload succeeded but no file_id in response'));
      resolve({
        fileId: result.file_id,
        name: result.name || params.fileName,
        mimeType: result.mime_type || params.contentType || 'application/octet-stream',
        size: typeof result.size === 'number' ? result.size : 0,
        isImage: !!result.is_image,
        width: typeof result.width === 'number' ? result.width : undefined,
        height: typeof result.height === 'number' ? result.height : undefined,
      });
    });
  });
}

/**
 * Transcribe a locally staged audio file through ChatGPT's transcription
 * endpoint using the same ChatGPT/Codex auth token as the conversation bridge.
 */
export function codexTranscribe(params: {
  filePath: string;
  fileName: string;
  contentType?: string;
  language?: string;
  durationMs?: number;
}): Promise<CodexTranscribeResult> {
  return new Promise((resolve, reject) => {
    try {
      getCodexAuth(); // surface a clear "not logged in" error before spawning
    } catch (e) {
      return reject(e);
    }

    const proc = spawn(findPythonBin(), [path.join(SCRIPTS_DIR, 'codex_transcribe.py')], { env: PY_ENV });
    proc.stdin.write(
      JSON.stringify({
        file_path: params.filePath,
        file_name: params.fileName,
        content_type: params.contentType || 'audio/webm',
        language: params.language || '',
        duration_ms: params.durationMs || 0,
      }),
    );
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
        return reject(new Error('Codex transcription error: ' + (out || err).slice(0, 400)));
      }
      if (result?.error) return reject(new Error(result.error));
      resolve({ text: typeof result?.text === 'string' ? result.text : '' });
    });
  });
}

function partsToText(content: any): string {
  const parts = content?.parts;
  if (!Array.isArray(parts)) return '';
  // Strip the private-use citation sentinels (U+E200 … filecite … U+E201) the
  // model emits around file references — ChatGPT renders them as chips; our
  // transcript is plain text.
  return parts
    .map(chatGptPartText)
    .join('')
    .replace(/\uE200.*?\uE201/gs, '');
}

function latestAssistantText(data: any): string {
  const mapping = data?.mapping || {};
  const order: string[] = [];
  let nodeId: string | undefined = data?.current_node;
  const guard = new Set<string>();

  while (nodeId && mapping[nodeId] && !guard.has(nodeId)) {
    guard.add(nodeId);
    order.push(nodeId);
    nodeId = mapping[nodeId].parent;
  }

  for (const nid of order) {
    const message = mapping[nid]?.message;
    if (message?.metadata?.is_visually_hidden_from_conversation) continue;
    if (message?.author?.role !== 'assistant') continue;
    const contentType = message.content?.content_type;
    if (contentType !== 'text' && contentType !== 'multimodal_text') continue;
    const text = partsToText(message.content).trim();
    if (text) return text;
  }

  return '';
}

export async function codexLatestAssistantText(conversationId: string): Promise<string> {
  const data = await codexGet(`/backend-api/conversation/${conversationId}`);
  return latestAssistantText(data);
}

/**
 * Download an image attached to a ChatGPT conversation. The bytes sit behind the
 * Bearer token (and Cloudflare), so the browser can't load them directly — a
 * route handler proxies what codex_file.py returns here.
 */
export function codexFetchFile(fileId: string): Promise<{ contentType: string; buffer: Buffer }> {
  return new Promise((resolve, reject) => {
    try {
      getCodexAuth(); // surface a clear "not logged in" error before spawning
    } catch (e) {
      return reject(e);
    }

    const proc = spawn(findPythonBin(), [path.join(SCRIPTS_DIR, 'codex_file.py')], { env: PY_ENV });
    proc.stdin.write(JSON.stringify({ file_id: fileId }));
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
        return reject(new Error('Codex file fetch error: ' + (out || err).slice(0, 400)));
      }
      if (result?.error) return reject(new Error(result.error));
      if (typeof result.dataB64 !== 'string') {
        return reject(new Error('File fetch returned no data'));
      }
      resolve({
        contentType: result.contentType || 'application/octet-stream',
        buffer: Buffer.from(result.dataB64, 'base64'),
      });
    });
  });
}

/**
 * Fetch a ChatGPT library file (image or document) through the fast chatgpt.com
 * path. Pass a `fileId` to resolve + download the full file, or a pre-signed
 * estuary `url` (the 256px thumbnail_url from global/search) to fetch it
 * directly. codexFetchFile's Android route stalls for minutes on these, so this
 * goes through codex_library_file.py (tls-client) instead.
 */
export function codexFetchLibraryFile(
  input: { fileId: string } | { url: string },
): Promise<{ contentType: string; fileName: string; buffer: Buffer }> {
  return new Promise((resolve, reject) => {
    let auth: CodexAuth;
    try {
      auth = getCodexAuth();
    } catch (e) {
      return reject(e);
    }

    const proc = spawn(findPythonBin(), [path.join(SCRIPTS_DIR, 'codex_library_file.py')], { env: PY_ENV });
    proc.stdin.write(JSON.stringify({
      token: auth.token,
      accountId: auth.accountId,
      ...('fileId' in input ? { file_id: input.fileId } : { url: input.url }),
    }));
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
        return reject(new Error('Codex library fetch error: ' + (out || err).slice(0, 400)));
      }
      if (result?.error) return reject(new Error(result.error));
      if (typeof result.dataB64 !== 'string') {
        return reject(new Error('Library fetch returned no data'));
      }
      resolve({
        contentType: result.contentType || 'application/octet-stream',
        fileName: typeof result.fileName === 'string' ? result.fileName : '',
        buffer: Buffer.from(result.dataB64, 'base64'),
      });
    });
  });
}

/**
 * Send a message to a ChatGPT conversation and return the assistant's reply.
 * Goes through codex_send.py, which talks to the **Android** app backend
 * (android.chat.openai.com) — unlike chatgpt.com, that host isn't behind
 * Cloudflare Turnstile, so a plain authed HTTP call works (no browser needed).
 * Pass conversationId = '' to start a new conversation. Any attachments must
 * already be uploaded (via codexUpload); they're referenced here by file_id.
 */
// Map to the snake_case shape codex_send.py reads from stdin.
function toPyAttachments(attachments: CodexAttachment[]) {
  return attachments.map((a) => ({
    file_id: a.fileId,
    name: a.name,
    mime_type: a.mimeType,
    size: a.size,
    is_image: a.isImage,
    width: a.width ?? 0,
    height: a.height ?? 0,
  }));
}

export function codexSend(
  conversationId: string,
  message: string,
  attachments: CodexAttachment[] = [],
): Promise<CodexSendResult> {
  return new Promise((resolve, reject) => {
    try {
      getCodexAuth(); // surface a clear "not logged in" error before spawning
    } catch (e) {
      return reject(e);
    }

    const proc = spawn(findPythonBin(), [path.join(SCRIPTS_DIR, 'codex_send.py')], { env: PY_ENV });
    proc.stdin.write(
      JSON.stringify({
        conversation_id: conversationId || null,
        message,
        attachments: toPyAttachments(attachments),
      }),
    );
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
        return reject(new Error('Codex send error: ' + (out || err).slice(0, 400)));
      }
      if (result?.error) return reject(new Error(result.error));
      resolve({ reply: result.reply ?? '', conversationId: result.conversation_id ?? null });
    });
  });
}

// One NDJSON event from codex_send.py's streaming mode.
export interface CodexStreamEvent {
  type: 'delta' | 'done' | 'error';
  text?: string;
  reply?: string;
  conversation_id?: string | null;
  error?: string;
}

/**
 * Streaming variant of codexSend: runs codex_send.py in stream mode and invokes
 * `onEvent` for each NDJSON line as it arrives ({type:'delta'} … {type:'done'}),
 * so the reply renders token-by-token like the local-CLI path. Resolves when the
 * process exits; a setup failure surfaces as an {type:'error'} event.
 */
export function codexSendStream(
  conversationId: string,
  message: string,
  attachments: CodexAttachment[],
  onEvent: (ev: CodexStreamEvent) => void,
  locked?: { projectId: string; pin: string },
): Promise<void> {
  return new Promise((resolve, reject) => {
    try {
      getCodexAuth(); // surface a clear "not logged in" error before spawning
    } catch (e) {
      return reject(e);
    }

    const proc = spawn(findPythonBin(), [path.join(SCRIPTS_DIR, 'codex_send.py')], { env: PY_ENV });
    proc.stdin.write(
      JSON.stringify({
        conversation_id: conversationId || null,
        message,
        attachments: toPyAttachments(attachments),
        stream: true,
        ...(locked ? { locked_project_id: locked.projectId, locked_pin: locked.pin } : {}),
      }),
    );
    proc.stdin.end();

    let buffer = '';
    let err = '';
    const handleLine = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let msg: any;
      try {
        msg = JSON.parse(trimmed);
      } catch {
        return;
      }
      // An import-time failure prints {error} without a type; normalize it.
      if (msg.type) onEvent(msg as CodexStreamEvent);
      else if (msg.error) onEvent({ type: 'error', error: msg.error });
    };

    proc.stdout.on('data', (d) => {
      buffer += d.toString();
      let idx: number;
      while ((idx = buffer.indexOf('\n')) !== -1) {
        handleLine(buffer.slice(0, idx));
        buffer = buffer.slice(idx + 1);
      }
    });
    proc.stderr.on('data', (d) => (err += d));
    proc.on('error', (e) => reject(e));
    proc.on('close', () => {
      if (buffer.trim()) handleLine(buffer);
      resolve();
    });
  });
}
