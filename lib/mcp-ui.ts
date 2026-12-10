import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { MCP_UI_CACHE_DIR } from './paths';

/**
 * Host support for MCP-UI resources: an MCP tool may return, alongside its
 * usual text, an embedded resource whose uri is `ui://…` and whose mimeType is
 * `text/html` — a self-contained page the host renders instead of showing raw
 * JSON. This module is the provider-agnostic half: recognize such a resource
 * in a tool result, cache the HTML, and hand the renderer a reference.
 *
 * Two wire shapes are accepted, because the CLI between us and the MCP server
 * is free to flatten a result before we ever see it:
 *
 *   1. A real embedded resource block:
 *      `{ type: 'resource', resource: { uri, mimeType, text } }`
 *   2. The flattened text the Claude CLI produces for the same block:
 *      `[Resource at ui://…] <html>…`
 *
 * The HTML itself is never kept on the ChatMessage — only a reference. Chat
 * state is serialized into API responses and React props, and a page per tool
 * call would bloat both; the cache file is the single copy, served by
 * /api/mcp-ui/[id] into a sandboxed iframe.
 */
export interface McpUiRef {
  /** Cache id — the filename under MCP_UI_CACHE_DIR and the API route param. */
  id: string;
  /** The resource's own `ui://` uri, kept for display and debugging. */
  uri: string;
}

/** Only `ui://` is treated as renderable UI. Any other scheme is ordinary
 * resource content a tool happened to return and stays plain text. */
const UI_SCHEME = /^ui:\/\/[\w.-]+(?:\/[\w./-]*)?$/i;

/** The Claude CLI's flattening of an embedded text resource. Older CLIs wrote
 * `[Resource at <uri>]`; current ones name the server too, as
 * `[Resource from <server> at <uri>]`. Both must match, or every MCP-UI page
 * from a Claude session is silently dropped. */
const FLATTENED = /^\s*\[Resource (?:from [^\]\s]+ )?at (ui:\/\/[^\]\s]+)\]\s*([\s\S]*)$/;

/** A page that cannot be a legitimate UI resource is dropped rather than
 * cached: this bounds disk use and keeps a malformed/hostile result from
 * becoming a large file the host then serves back to itself. */
const MAX_HTML_BYTES = 512 * 1024;

interface ParsedUiResource {
  uri: string;
  html: string;
}

/** Extract UI resources from one tool result's content blocks. */
export function parseUiResources(content: unknown): ParsedUiResource[] {
  if (typeof content === 'string') return collect(fromText(content));
  if (!Array.isArray(content)) return [];
  return collect(...content.map(fromBlock));
}

function collect(...found: (ParsedUiResource | null)[]): ParsedUiResource[] {
  return found.filter((r): r is ParsedUiResource => r !== null);
}

function fromBlock(block: unknown): ParsedUiResource | null {
  if (!block || typeof block !== 'object') return null;
  const record = block as Record<string, any>;
  if (record.type === 'text') return fromText(record.text);
  if (record.type !== 'resource') return null;
  const resource = record.resource;
  if (!resource || typeof resource !== 'object') return null;
  const { uri, mimeType, text } = resource as Record<string, unknown>;
  if (typeof uri !== 'string' || !UI_SCHEME.test(uri)) return null;
  if (mimeType !== 'text/html' || typeof text !== 'string') return null;
  return withinLimit(uri, text);
}

function fromText(text: unknown): ParsedUiResource | null {
  if (typeof text !== 'string') return null;
  const match = FLATTENED.exec(text);
  if (!match) return null;
  const [, uri, html] = match;
  if (!UI_SCHEME.test(uri) || !html.trim()) return null;
  return withinLimit(uri, html);
}

function withinLimit(uri: string, html: string): ParsedUiResource | null {
  return Buffer.byteLength(html, 'utf8') <= MAX_HTML_BYTES ? { uri, html } : null;
}

/**
 * Cache one resource's HTML and return the reference the chat message carries.
 *
 * The id is content-addressed over uri + html, which makes the write
 * idempotent: replaying the same transcript (a reload, a second reader) lands
 * on the same file instead of accumulating copies, and an edited page gets a
 * new id rather than being served stale.
 */
export function cacheUiResource({ uri, html }: ParsedUiResource): McpUiRef | null {
  const id = crypto.createHash('sha256').update(`${uri}\n${html}`).digest('hex').slice(0, 32);
  try {
    fs.mkdirSync(MCP_UI_CACHE_DIR, { recursive: true, mode: 0o700 });
    const file = path.join(MCP_UI_CACHE_DIR, `${id}.html`);
    if (!fs.existsSync(file)) fs.writeFileSync(file, html, { mode: 0o600 });
    fs.writeFileSync(uriPointerFile(uri), id, { mode: 0o600 });
    return { id, uri };
  } catch {
    // A cache that cannot be written costs the visualization, nothing else —
    // the tool's text result is unaffected, so this never fails a turn.
    return null;
  }
}

/** Parse + cache in one step: the first UI resource in a tool result, if any. */
export function uiRefFromToolResult(content: unknown): McpUiRef | null {
  const [first] = parseUiResources(content);
  return first ? cacheUiResource(first) : null;
}

/** The newest page cached for a uri. The name fails readCachedUi's id check, so
 * a pointer can never be served as a page. */
function uriPointerFile(uri: string): string {
  const key = crypto.createHash('sha256').update(uri).digest('hex').slice(0, 32);
  return path.join(MCP_UI_CACHE_DIR, `uri-${key}.ref`);
}

/**
 * A page recovered from a transcript. Beyond a whole resource this accepts
 * `{ type: 'mcp_ui_cached', uri }`, written by the Codex parser when printed
 * output kept the uri but cut the HTML. It only ever points at this machine's
 * own cache, and stays out of uiRefFromToolResult so a live MCP result cannot
 * ask for another server's page.
 */
export function uiRefFromTranscriptFact(content: unknown): McpUiRef | null {
  const whole = uiRefFromToolResult(content);
  if (whole || !Array.isArray(content)) return whole;
  const cached = content.find((block) => block?.type === 'mcp_ui_cached');
  if (typeof cached?.uri !== 'string' || !UI_SCHEME.test(cached.uri)) return null;
  try {
    const id = fs.readFileSync(uriPointerFile(cached.uri), 'utf8');
    return readCachedUi(id) === null ? null : { id, uri: cached.uri };
  } catch {
    return null;
  }
}

/** Read a cached page back. Returns null for an unknown or malformed id —
 * the id is used as a filename, so anything that is not a plain hex digest is
 * rejected before it reaches the filesystem. */
export function readCachedUi(id: string): string | null {
  if (!/^[0-9a-f]{32}$/.test(id)) return null;
  try {
    return fs.readFileSync(path.join(MCP_UI_CACHE_DIR, `${id}.html`), 'utf8');
  } catch {
    return null;
  }
}
