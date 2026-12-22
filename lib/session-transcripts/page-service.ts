import { createHash } from 'node:crypto';
import { recordSessionDiagnostic } from '@/lib/self-debug/server';
import fs from 'node:fs';
import path from 'node:path';
import { resolveSessionPageLifecycle, resolveSessionPageSource } from '@/lib/engines/session-directory';
import { codexSessionSlug } from '@/lib/engines/codex';
import { codexProjectForCwd } from '@/lib/engines/codex-project';
import type { EngineKind } from '@/lib/engines/types';
import { uiRefFromTranscriptFact, type McpUiRef } from '@/lib/mcp-ui';
import { cortexBuilderEnabledForCwd } from '@/lib/cortex-builder-mcp';
import { materializeScopedSessionPermissionMode } from '@/lib/session-settings';
import { sessionCatalogHomeIdentity } from '@/lib/session-catalog/service';
import { loadSettings } from '@/lib/settings';
import {
  materializeCodexAssistantText,
  materializeCodexAttachments,
  materializeCodexChangeSummary,
  materializeCodexImageUrl,
  materializeCodexUsage,
  materializeCodexUserText,
} from './codex-host-policy';
import { sessionTranscriptZstdCapability } from './zstd-capability';
import {
  SESSION_TRANSCRIPT_SOURCE_MAX_BYTES,
  SessionTranscriptWorkerClient,
  SessionTranscriptWorkerError,
  type SessionTranscriptWorkerPageFieldSuccess,
  type SessionTranscriptWorkerPageSuccess,
} from './worker-probe';
import type { SessionTranscriptPage, SessionTranscriptPageUpdate } from './page-contract';
import { fragmentSessionTranscriptPageField } from './page-fragments';
import { readCodexOpeningTail } from './open-tail-preview';
import { sessionPageParserRevision } from './page-parser-revision';

const PAGE_SCHEMA_VERSION = 1 as const;
const PAGE_RESPONSE_BYTES = 2 * 1024 * 1024;
// Source bytes are streamed in the worker. Its independent 512 MiB normalized
// cache remains the memory backstop after verbose provider records are reduced.
const PAGE_INPUT_BYTES = SESSION_TRANSCRIPT_SOURCE_MAX_BYTES;
const DEFAULT_PAGE_SIZE = 200;
const MAX_PAGE_SIZE = 500;
const CURSOR_MAX_BYTES = 1_024;
const MAX_HOST_FIELD_FACT_BYTES = 512 * 1024;

type PageProvider = Extract<EngineKind, 'codex' | 'meta' | 'local'>;
type PageDirection = 'forward' | 'backward';

interface SessionTranscriptPageCursor {
  readonly v: 1;
  readonly provider: PageProvider;
  readonly homeIdentity: string;
  readonly sessionId: string;
  readonly fileRevision: string;
  readonly parserArtifactSha256: string;
  readonly generation: string;
  readonly selector: { readonly direction: PageDirection; readonly start: number };
  readonly pageSize: number;
}

export class SessionTranscriptPageServiceError extends Error {
  constructor(
    readonly code: 'page_cursor_stale' | 'page_provider_unsupported' | 'page_not_found' | 'page_request_invalid' | 'page_response_too_large' | 'page_source_changed' | 'page_worker_unavailable',
    readonly status: 400 | 404 | 409 | 413 | 422 | 503,
    message: string,
  ) {
    super(message);
    this.name = 'SessionTranscriptPageServiceError';
  }
}

export interface ReadSessionTranscriptPageInput {
  readonly provider: EngineKind | null;
  readonly slug: string;
  readonly sessionId: string;
  readonly cursor: string | null;
  readonly limit: string | null;
  readonly direction: string | null;
  readonly preview?: string | null;
  /** Internal step timings; never included in the response body. */
  readonly timings?: Record<string, number>;
  /** Propagates navigation/request cancellation through the persistent worker client. */
  readonly signal?: AbortSignal;
}

/** Host-materialized update returned to the renderer; raw worker facts stay private. */
export interface SessionTranscriptPageMaterializedUpdate extends Omit<SessionTranscriptPageUpdate, 'hostFact'> {
  readonly materialization?: {
    readonly mcpUi: McpUiRef;
  };
}

export type SessionTranscriptPageMaterializedItem = Omit<SessionTranscriptPage['items'][number], 'hostFact'> & {
  readonly materialization?: {
    readonly hidden: true;
  };
};

export type SessionTranscriptPageMaterializedFragment = Omit<SessionTranscriptPage['fragments'][number], 'hostFact'>;

/** A host-reconciled representation which can change without a transcript generation change. */
export interface SessionTranscriptPageConversation {
  readonly cwd: string;
  readonly lifecycle: {
    readonly status: 'active' | 'inactive' | 'unavailable';
    readonly persistedActiveTurn: boolean;
  };
  readonly title: { readonly status: 'available'; readonly value: string } | { readonly status: 'unavailable' };
  readonly representationRevision: string;
}

export interface ReadSessionTranscriptPageResult {
  readonly schemaVersion: typeof PAGE_SCHEMA_VERSION;
  readonly provider: PageProvider;
  readonly sessionId: string;
  readonly items: readonly SessionTranscriptPageMaterializedItem[];
  readonly fragments: readonly SessionTranscriptPageMaterializedFragment[];
  readonly operations: readonly SessionTranscriptPageMaterializedUpdate[];
  readonly pagination: {
    readonly direction: PageDirection;
    readonly pageSize: number;
    readonly totalItems: number;
    readonly totalEntries: number;
    readonly start: number;
    readonly end: number;
    readonly nextCursor: string | null;
  };
  readonly revision: {
    readonly fileRevision: string;
    readonly parserArtifactSha256: string;
  };
  readonly generation: string;
  readonly metrics: SessionTranscriptWorkerPageSuccess['metrics'];
  readonly settings: ReturnType<typeof effectiveSessionSettings>;
  readonly conversation: SessionTranscriptPageConversation;
}

let worker: SessionTranscriptWorkerClient | null = null;
let workerParserRevision: string | null = null;

export interface SessionTranscriptPageValidationFacts {
  readonly cwd: string;
  readonly persistedActiveTurn: boolean;
  readonly openTurnIds: readonly string[];
  readonly fileRevision: string;
  readonly fingerprint: string;
}
const validationFacts = new WeakMap<ReadSessionTranscriptPageResult, SessionTranscriptPageValidationFacts>();
const serializedPages = new WeakMap<ReadSessionTranscriptPageResult, string>();

/** Reuse the exact serialization already checked against the byte budget. */
export function sessionTranscriptPageBody(page: ReadSessionTranscriptPageResult): string {
  return serializedPages.get(page) ?? JSON.stringify(page);
}

export function sessionTranscriptPageValidationFacts(page: ReadSessionTranscriptPageResult) {
  return validationFacts.get(page);
}

/** Recheck authority and host state without a transcript parse or worker round trip. */
export function sessionTranscriptPageValidation(input: ReadSessionTranscriptPageInput, facts?: SessionTranscriptPageValidationFacts): string | null {
  const provider = pageProvider(input.provider);
  if (!validRouteValue(input.slug) || !validRouteValue(input.sessionId)) throw new SessionTranscriptPageServiceError('page_request_invalid', 400, 'The transcript page identity is invalid.');
  const cursor = input.cursor === null ? null : decodeCursor(input.cursor);
  const size = input.limit === null ? null : pageSize(input.limit);
  const direction = input.direction === null ? null : pageDirection(input.direction);
  if (cursor && (size !== null && size !== cursor.pageSize || direction !== null && direction !== cursor.selector.direction)) staleCursor();
  const source = resolvePageFile(provider, input.slug, input.sessionId);
  const parser = sessionPageParserRevision();
  if (cursor && (cursor.provider !== provider || cursor.homeIdentity !== source.homeIdentity || cursor.sessionId !== input.sessionId || cursor.fileRevision !== source.fileRevision || cursor.parserArtifactSha256 !== parser)) staleCursor();
  if (!facts || facts.fileRevision !== source.fileRevision || source.cwd !== null && source.cwd !== facts.cwd) return null;
  const lifecycle = resolveSessionPageLifecycle(provider, { ...source, ...facts, sessionId: input.sessionId });
  if (!lifecycle || lifecycle.retrySource) return null;
  return pageFingerprint(input, provider, source, pageAuthority(source), parser, facts.cwd, lifecycle,
    effectiveSessionSettings(provider, input.sessionId, facts.cwd));
}

function pageAuthority(source: { sessionsDir: string; filePath: string }) {
  return [source.sessionsDir, source.filePath].map(file => {
    const stat = fs.lstatSync(file, { bigint: true });
    return [file, stat.dev.toString(), stat.ino.toString(), stat.size.toString(), stat.mtimeNs.toString(), stat.ctimeNs.toString()];
  });
}

function pageFingerprint(input: ReadSessionTranscriptPageInput, provider: PageProvider,
  source: ReturnType<typeof resolvePageFile>, authority: ReturnType<typeof pageAuthority>, parser: string,
  cwd: string, lifecycle: NonNullable<ReturnType<typeof resolveSessionPageLifecycle>>,
  settings: ReturnType<typeof effectiveSessionSettings>): string {
  return checksum(JSON.stringify([provider, input.slug, input.sessionId, input.cursor, input.limit, input.direction,
    input.preview ?? null, authority, source.fileRevision, parser, source.title, cwd, lifecycle, settings]));
}

/** Optional preview: no cursor, lifecycle, settings or Send authority. */
export async function readSessionOpeningPreview(input: {
  provider: EngineKind | null; slug: string; sessionId: string;
}) {
  if (!validRouteValue(input.slug) || !validRouteValue(input.sessionId)) return null;
  const source = resolvePageFile(pageProvider(input.provider), input.slug, input.sessionId);
  const messages = await readCodexOpeningTail({ ...source, sessionId: input.sessionId });
  return messages ? { kind: 'opening-preview' as const, messages, revision: source.fileRevision } : null;
}

function pageWorker(): SessionTranscriptWorkerClient {
  // The constructor already validates the parser. Defer the independent stat
  // guard until a subsequent read; the first result supplies its validated SHA.
  if (!worker) {
    worker = new SessionTranscriptWorkerClient();
    return worker;
  }
  if (workerParserRevision === null) return worker;
  const parser = sessionPageParserRevision();
  if (workerParserRevision !== parser) {
    void worker.close().catch(() => undefined);
    worker = new SessionTranscriptWorkerClient();
  }
  workerParserRevision = parser;
  return worker;
}

/** Test harness cleanup; production worker ownership remains process-scoped. */
export async function closeSessionTranscriptPageWorkerForTest(): Promise<void> {
  const current = worker;
  worker = null;
  workerParserRevision = null;
  await current?.close();
}

function pageProvider(value: EngineKind | null): PageProvider {
  if (value === 'codex' || value === 'meta' || value === 'local') return value;
  throw new SessionTranscriptPageServiceError('page_provider_unsupported', 422, 'Transcript pages are supported only for Codex, Meta, and Local sessions.');
}

function validRouteValue(value: string): boolean {
  return value.length > 0 && value.length <= 512 && !value.includes('\0');
}

function pageSize(value: string | null): number {
  if (value === null) return DEFAULT_PAGE_SIZE;
  if (!/^\d+$/.test(value)) throw new SessionTranscriptPageServiceError('page_request_invalid', 400, 'The transcript page size is invalid.');
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > MAX_PAGE_SIZE) {
    throw new SessionTranscriptPageServiceError('page_request_invalid', 400, 'The transcript page size is invalid.');
  }
  return parsed;
}

function pageDirection(value: string | null): PageDirection {
  if (value === null || value === 'forward') return 'forward';
  if (value === 'backward') return 'backward';
  throw new SessionTranscriptPageServiceError('page_request_invalid', 400, 'The transcript page direction is invalid.');
}

function checksum(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('base64url');
}

function encodeCursor(cursor: SessionTranscriptPageCursor): string {
  const payload = JSON.stringify(cursor);
  return `stp1.${Buffer.from(payload, 'utf8').toString('base64url')}.${checksum(payload)}`;
}

function staleCursor(message = 'The transcript page cursor is stale.'): never {
  throw new SessionTranscriptPageServiceError('page_cursor_stale', 409, message);
}

function decodeCursor(value: string): SessionTranscriptPageCursor {
  if (value.length < 12 || value.length > CURSOR_MAX_BYTES) staleCursor();
  const parts = value.split('.');
  if (parts.length !== 3 || parts[0] !== 'stp1' || !parts[1] || !parts[2]) staleCursor();
  let payload: string;
  try {
    payload = Buffer.from(parts[1], 'base64url').toString('utf8');
  } catch {
    staleCursor();
  }
  if (Buffer.byteLength(payload!, 'utf8') > CURSOR_MAX_BYTES || checksum(payload!) !== parts[2]) staleCursor();
  let decoded: unknown;
  try {
    decoded = JSON.parse(payload!);
  } catch {
    staleCursor();
  }
  if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) staleCursor();
  const cursor = decoded as Record<string, unknown>;
  const selector = cursor.selector;
  const valid = Object.keys(cursor).length === 9
    && cursor.v === 1
    && (cursor.provider === 'codex' || cursor.provider === 'meta' || cursor.provider === 'local')
    && [cursor.homeIdentity, cursor.sessionId, cursor.fileRevision, cursor.parserArtifactSha256, cursor.generation].every((entry) => (
      typeof entry === 'string' && entry.length > 0 && entry.length <= 512
    ))
    && /^[a-f0-9]{64}$/.test(cursor.parserArtifactSha256 as string)
    && selector && typeof selector === 'object' && !Array.isArray(selector)
    && Object.keys(selector).length === 2
    && ((selector as Record<string, unknown>).direction === 'forward' || (selector as Record<string, unknown>).direction === 'backward')
    && Number.isSafeInteger((selector as Record<string, unknown>).start) && ((selector as Record<string, unknown>).start as number) >= 0
    && Number.isSafeInteger(cursor.pageSize) && (cursor.pageSize as number) >= 1 && (cursor.pageSize as number) <= MAX_PAGE_SIZE;
  if (!valid) staleCursor();
  return cursor as unknown as SessionTranscriptPageCursor;
}

function isPathWithin(root: string, filePath: string): boolean {
  const relative = path.relative(root, filePath);
  return relative !== '' && !relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative);
}

function resolvePageFile(provider: PageProvider, slug: string, sessionId: string): {
  readonly filePath: string;
  readonly sessionsDir: string;
  /** The root the worker may read below: the provider root, or Cortex's effective-history root. */
  readonly readRoot: string;
  readonly cwd: string | null;
  readonly title: string | null;
  readonly fileRevision: string;
  readonly mtimeMs: number;
  readonly homeIdentity: string;
} {
  const resolution = resolveSessionPageSource(provider, slug, sessionId);
  const source = resolution.supported ? resolution.source : null;
  if (provider === 'codex') {
    const resolvedSlug = codexSessionSlug(sessionId);
    recordSessionDiagnostic('rollout_identity', {
      requestedSlug: slug,
      resolvedSlug: resolvedSlug ?? undefined,
      sessionIdMatches: resolvedSlug !== null,
      sourceAvailable: source !== null,
    });
  }
  if (!source) throw new SessionTranscriptPageServiceError('page_not_found', 404, 'The requested session page was not found.');
  try {
    const rootLeaf = fs.lstatSync(source.sessionsDir);
    if (!rootLeaf.isDirectory() || rootLeaf.isSymbolicLink()) throw new Error('The session root is invalid.');
    const sessionsDir = fs.realpathSync(source.sessionsDir);
    let readRoot = sessionsDir;
    if (source.readRoot) {
      const readRootLeaf = fs.lstatSync(source.readRoot);
      if (!readRootLeaf.isDirectory() || readRootLeaf.isSymbolicLink()) throw new Error('The session root is invalid.');
      readRoot = fs.realpathSync(source.readRoot);
    }
    const fileLeaf = fs.lstatSync(source.filePath);
    if (!fileLeaf.isFile() || fileLeaf.isSymbolicLink()) throw new Error('The session transcript is not page-readable.');
    const filePath = fs.realpathSync(source.filePath);
    if (!isPathWithin(readRoot, filePath)) throw new Error('The session transcript escaped its provider root.');
    if (filePath.endsWith('.zst') && !sessionTranscriptZstdCapability().available) {
      throw new SessionTranscriptPageServiceError('page_worker_unavailable', 503, 'This runtime cannot decode compressed transcript pages.');
    }
    const homeIdentity = `h1_${createHash('sha256').update(`session-page-home-v1\0${sessionsDir}`, 'utf8').digest('base64url')}`;
    return {
      filePath,
      sessionsDir,
      readRoot,
      cwd: source.cwd,
      title: source.title,
      fileRevision: source.fileRevision,
      mtimeMs: source.mtimeMs,
      homeIdentity,
    };
  } catch (error) {
    if (error instanceof SessionTranscriptPageServiceError) throw error;
    const message = error instanceof Error ? error.message : 'The session transcript is unavailable.';
    throw new SessionTranscriptPageServiceError('page_not_found', 404, message);
  }
}

function asPage(value: SessionTranscriptWorkerPageSuccess): SessionTranscriptPage {
  return value.page as unknown as SessionTranscriptPage;
}

function effectiveSessionSettings(provider: PageProvider, sessionId: string, cwd: string | null) {
  const settings = materializeScopedSessionPermissionMode({ provider, providerHomeKey: sessionCatalogHomeIdentity(provider), sessionId }, loadSettings().permissionMode);
  return {
    ...settings,
    cortexBuilder: cortexBuilderEnabledForCwd(cwd, settings.cortexBuilder),
  };
}

function representationRevision(value: Omit<SessionTranscriptPageConversation, 'representationRevision'> & {
  readonly settings: ReturnType<typeof effectiveSessionSettings>;
  readonly fileRevision: string;
}): string {
  return createHash('sha256').update(JSON.stringify(value), 'utf8').digest('base64url');
}

function materializePageOperations(
  operations: SessionTranscriptPage['operations'],
): readonly SessionTranscriptPageMaterializedUpdate[] {
  return operations.map(({ hostFact, ...operation }) => {
    if (hostFact?.type !== 'mcp_ui') return operation;
    const mcpUi = uiRefFromTranscriptFact(hostFact.content);
    return mcpUi ? { ...operation, materialization: { mcpUi } } : operation;
  });
}

type PageFieldFact = Extract<NonNullable<SessionTranscriptWorkerPageFieldSuccess['fieldFact']>, { readonly type: 'field' }>;

function pageFieldKey(itemId: string, field: 'text' | 'image_url'): string {
  return `${itemId}:${field}`;
}

function materializePageFragments(
  fragments: SessionTranscriptPage['fragments'],
  facts: ReadonlyMap<string, PageFieldFact>,
): readonly SessionTranscriptPageMaterializedFragment[] {
  return fragments.flatMap((fragment) => {
    if (fragment.field !== 'text' && fragment.field !== 'image_url') return fragment;
    const hostFact = facts.get(pageFieldKey(fragment.itemId, fragment.field));
    if (!hostFact) return fragment;
    // A selected fact represents the entire source field. Publish its
    // transformed representation once, at the source field's first fragment;
    // later source fragments still advance the cursor but never repeat or leak
    // raw bytes. A backward traversal therefore stays incomplete until it
    // reaches this first source fragment, which the client/poll reducer already
    // stages rather than mixing with the last-good generation.
    if (fragment.offsetBytes !== 0) return [];
    if (hostFact.field === 'image_url') {
      const text = materializeCodexImageUrl(hostFact.value);
      return fragmentSessionTranscriptPageField(fragment.itemId, 'image_url', text, 64 * 1024, fragment.fieldIndex)
        .map((value) => ({ ...value, position: fragment.position }));
    }
    if (hostFact.field !== 'text') return fragment;
    const visible = hostFact.role === 'user'
      ? materializeCodexUserText(hostFact.value)
      : materializeCodexAssistantText(hostFact.value);
    const text = hostFact.role === 'user' && visible !== null
      ? materializeCodexAttachments(visible).text
      : visible ?? '';
    return fragmentSessionTranscriptPageField(fragment.itemId, 'text', text, 64 * 1024)
      .map((value) => ({ ...value, position: fragment.position }));
  });
}

function materializePageItems(
  items: SessionTranscriptPage['items'],
  cwd: string | null,
  facts: ReadonlyMap<string, PageFieldFact>,
): readonly SessionTranscriptPageMaterializedItem[] {
  return items.map((item) => {
    const { hostFact, ...pageItem } = item;
    const textFact = facts.get(pageFieldKey(item.itemId, 'text')) || null;
    const textFragmented = item.fragmentedFields.some((field) => field.field === 'text') && !textFact;
    const images = item.message.images?.map((image, index) => (
      item.fragmentedFields.some((field) => field.field === 'image_url' && field.fieldIndex === index)
        ? image
        : { ...image, ...(image.url === undefined ? {} : { url: materializeCodexImageUrl(image.url) }) }
    ));
    if (item.message.role === 'user' && !textFragmented) {
      const visible = materializeCodexUserText(textFact?.value || item.message.text || '');
      if (visible === null) {
        return { ...pageItem, message: { ...item.message, text: '', images: undefined }, materialization: { hidden: true } };
      }
      const attachments = materializeCodexAttachments(visible);
      const mergedImages = [...(images || []), ...(attachments.images || [])];
      const dedupedImages = mergedImages.filter((image, index, all) => all.findIndex((candidate) => candidate.url === image.url) === index);
      return {
        ...pageItem,
        message: {
          ...item.message,
          text: attachments.text,
          ...(dedupedImages.length ? { images: dedupedImages } : { images: undefined }),
          ...(attachments.files ? { files: attachments.files } : {}),
        },
      };
    }
    const text = item.message.role === 'assistant' && !textFragmented
      ? materializeCodexAssistantText(item.message.text || '')
      : item.message.text;
    const usage = materializeCodexUsage(item.message.usage);
    const changeSummary = hostFact?.type === 'change_summary'
      ? materializeCodexChangeSummary({ text: item.message.text || '', timestamp: item.message.timestamp }, hostFact.toolUses, cwd)
      : undefined;
    const message = {
      ...item.message,
      ...(text === undefined ? {} : { text }),
      ...(images ? { images } : {}),
      ...(usage ? { usage } : {}),
      ...(changeSummary ? { changeSummary } : {}),
    };
    return { ...pageItem, message };
  });
}

async function readPageFieldFacts(input: {
  readonly page: SessionTranscriptPage;
  readonly provider: PageProvider;
  readonly source: ReturnType<typeof resolvePageFile>;
  readonly sessionId: string;
  readonly fileRevision: string;
  readonly parserArtifactSha256: string;
  readonly signal?: AbortSignal;
}): Promise<ReadonlyMap<string, PageFieldFact>> {
  const requested = new Map<string, { readonly itemId: string; readonly field: 'text' | 'image_url' }>();
  for (const item of input.page.items) {
    for (const field of item.fragmentedFields) {
      if (field.field === 'text' || field.field === 'image_url') requested.set(pageFieldKey(item.itemId, field.field), { itemId: item.itemId, field: field.field });
    }
  }
  for (const fragment of input.page.fragments) {
    if (fragment.field === 'text' || fragment.field === 'image_url') requested.set(pageFieldKey(fragment.itemId, fragment.field), { itemId: fragment.itemId, field: fragment.field });
  }
  const facts = new Map<string, PageFieldFact>();
  let bytes = 0;
  for (const request of requested.values()) {
    let result: SessionTranscriptWorkerPageFieldSuccess;
    try {
      result = await pageWorker().readPageField({
        filePath: input.source.filePath,
        allowedRoots: [input.source.readRoot],
        maxBytes: PAGE_INPUT_BYTES,
        signal: input.signal,
        page: { provider: input.provider, homeIdentity: input.source.homeIdentity, sessionId: input.sessionId, start: 0, limit: 1, direction: 'forward', maxResponseBytes: PAGE_RESPONSE_BYTES },
        field: request,
      });
    } catch (error) {
      if (input.signal?.aborted || error instanceof SessionTranscriptWorkerError && error.code === 'worker_cancelled') {
        throw new DOMException('The transcript page request was cancelled.', 'AbortError');
      }
      throw error;
    }
    const fact = result.fieldFact;
    if (!fact) continue;
    if (result.fileRevision !== input.fileRevision || result.parserArtifactSha256 !== input.parserArtifactSha256 || result.generation !== input.page.generation) {
      throw new SessionTranscriptPageServiceError('page_source_changed', 409, 'The transcript field changed while it was being materialized.');
    }
    if (fact.type === 'field_passthrough') continue;
    if (fact.type === 'field_too_large') {
      if (fact.role === 'user' || fact.field === 'image_url') throw new SessionTranscriptPageServiceError('page_response_too_large', 413, 'The transcript field materialization exceeded its byte budget.');
      continue;
    }
    bytes += Buffer.byteLength(fact.value, 'utf8');
    if (bytes > MAX_HOST_FIELD_FACT_BYTES) throw new SessionTranscriptPageServiceError('page_response_too_large', 413, 'The transcript field materialization exceeded its byte budget.');
    facts.set(pageFieldKey(fact.itemId, fact.field), fact);
  }
  return facts;
}

export async function readSessionTranscriptPage(input: ReadSessionTranscriptPageInput): Promise<ReadSessionTranscriptPageResult> {
  let stepStarted = performance.now();
  const mark = (name: string) => {
    const now = performance.now();
    if (input.timings) input.timings[name] = (input.timings[name] ?? 0) + now - stepStarted;
    stepStarted = now;
  };
  if (input.signal?.aborted) throw new DOMException('The transcript page request was cancelled.', 'AbortError');
  const provider = pageProvider(input.provider);
  if (!validRouteValue(input.slug) || !validRouteValue(input.sessionId)) {
    throw new SessionTranscriptPageServiceError('page_request_invalid', 400, 'The transcript page identity is invalid.');
  }
  const cursor = input.cursor === null ? null : decodeCursor(input.cursor);
  const requestedSize = input.limit === null ? null : pageSize(input.limit);
  if (cursor && requestedSize !== null && requestedSize !== cursor.pageSize) staleCursor('The transcript page size does not match its cursor.');
  const requestedDirection = input.direction === null ? null : pageDirection(input.direction);
  if (cursor && requestedDirection !== null && requestedDirection !== cursor.selector.direction) staleCursor('The transcript page direction does not match its cursor.');
  const currentPageSize = cursor?.pageSize ?? requestedSize ?? DEFAULT_PAGE_SIZE;
  const currentDirection = cursor?.selector.direction ?? requestedDirection ?? 'forward';
  // A host recovery appends a terminal event. Initial page opens can reread the
  // changed source once; cursor continuations must fail closed because their
  // generation binding belongs to the prior representation.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (input.signal?.aborted) throw new DOMException('The transcript page request was cancelled.', 'AbortError');
    const source = resolvePageFile(provider, input.slug, input.sessionId);
    mark('source');
    const authority = pageAuthority(source);
    mark('authority');
    if (cursor && (cursor.provider !== provider || cursor.homeIdentity !== source.homeIdentity || cursor.sessionId !== input.sessionId)) staleCursor();
    let result: SessionTranscriptWorkerPageSuccess;
    try {
      recordSessionDiagnostic('worker_read_start', { hasCursor: !!cursor, compressed: source.filePath.endsWith('.zst') });
      const client = pageWorker();
      mark('worker_init');
      result = await client.readPage({
        filePath: source.filePath,
        allowedRoots: [source.readRoot],
        maxBytes: PAGE_INPUT_BYTES,
        signal: input.signal,
        page: {
          provider,
          homeIdentity: source.homeIdentity,
          sessionId: input.sessionId,
          start: cursor?.selector.start ?? (currentDirection === 'backward' ? Number.MAX_SAFE_INTEGER : 0),
          limit: currentPageSize,
          direction: currentDirection,
          maxResponseBytes: PAGE_RESPONSE_BYTES,
        },
      });
    } catch (error) {
      if (input.signal?.aborted || error instanceof SessionTranscriptWorkerError && error.code === 'worker_cancelled') {
        throw new DOMException('The transcript page request was cancelled.', 'AbortError');
      }
      if (error instanceof SessionTranscriptWorkerError && error.code === 'worker_file_changed') {
        throw new SessionTranscriptPageServiceError(cursor ? 'page_cursor_stale' : 'page_source_changed', 409, 'The transcript changed while its page was being read.');
      }
      throw new SessionTranscriptPageServiceError('page_worker_unavailable', 503, error instanceof Error ? error.message : 'The transcript page worker is unavailable.');
    }
    workerParserRevision ??= result.parserArtifactSha256;
    mark('worker_read');
    const page = asPage(result);
    const resolvedCwd = result.source.cwd;
    recordSessionDiagnostic('worker_identity', { requestedSlug: input.slug,
      resolvedSlug: resolvedCwd ? codexProjectForCwd(resolvedCwd).slug : undefined,
      sessionIdMatches: result.source.sessionId === input.sessionId, parserArtifactSha256: result.parserArtifactSha256 });
    // resolvePageFile already checked the requested project identity against
    // the provider source (including immutable session-metadata aliases). A
    // thread may legitimately span working directories, so recomputing the
    // route slug from its latest parsed cwd would reject the catalog's link.
    if (!resolvedCwd || result.source.sessionId !== input.sessionId) {
      throw new SessionTranscriptPageServiceError('page_source_changed', 409, 'The transcript changed while its page was being read.');
    }
    if (source.fileRevision !== result.fileRevision || source.cwd !== null && source.cwd !== resolvedCwd) {
      if (cursor) staleCursor();
      if (attempt === 0) continue;
      throw new SessionTranscriptPageServiceError('page_source_changed', 409, 'The transcript changed while its page metadata was being reconciled.');
    }
    if (cursor && (result.fileRevision !== cursor.fileRevision
      || result.parserArtifactSha256 !== cursor.parserArtifactSha256
      || page.generation !== cursor.generation
      || page.direction !== cursor.selector.direction
      || (page.direction === 'forward'
        ? page.start !== cursor.selector.start
        : page.end - 1 !== cursor.selector.start))) {
      staleCursor();
    }

    mark('page_validation');
    const lifecycle = resolveSessionPageLifecycle(provider, {
      sessionId: input.sessionId,
      filePath: source.filePath,
      fileRevision: result.fileRevision,
      mtimeMs: source.mtimeMs,
      persistedActiveTurn: result.source.persistedActiveTurn,
      openTurnIds: result.source.openTurnIds,
    });
    if (!lifecycle || lifecycle.retrySource) {
      if (cursor) staleCursor('The transcript changed while its active-turn state was being reconciled.');
      if (attempt === 0) continue;
      throw new SessionTranscriptPageServiceError('page_source_changed', 409, 'The transcript changed while its active-turn state was being reconciled.');
    }

    mark('lifecycle');
    const settings = effectiveSessionSettings(provider, input.sessionId, resolvedCwd);
    mark('settings');
    let fieldFacts: ReadonlyMap<string, PageFieldFact>;
    try {
      fieldFacts = await readPageFieldFacts({
        page, provider, source, sessionId: input.sessionId,
        fileRevision: result.fileRevision, parserArtifactSha256: result.parserArtifactSha256,
        signal: input.signal,
      });
    } catch (error) {
      // Fields and the page must share one revision. An initial read can retry
      // once immediately; a cursor must instead be rebased by its observer.
      if (!cursor && attempt === 0 && error instanceof SessionTranscriptPageServiceError && error.code === 'page_source_changed') continue;
      throw error;
    }
    mark('fields');
    const conversationWithoutRevision: Omit<SessionTranscriptPageConversation, 'representationRevision'> = {
      cwd: resolvedCwd,
      lifecycle: {
        status: lifecycle.status,
        persistedActiveTurn: lifecycle.persistedActiveTurn,
      },
      title: source.title === null ? { status: 'unavailable' } : { status: 'available', value: source.title },
    };
    const conversation: SessionTranscriptPageConversation = {
      ...conversationWithoutRevision,
      representationRevision: representationRevision({
        ...conversationWithoutRevision,
        settings,
        fileRevision: result.fileRevision,
      }),
    };
    const nextCursor = page.nextStart === null
      ? null
      : encodeCursor({
        v: 1,
        provider,
        homeIdentity: source.homeIdentity,
        sessionId: input.sessionId,
        fileRevision: result.fileRevision,
        parserArtifactSha256: result.parserArtifactSha256,
        generation: page.generation,
        selector: { direction: page.direction, start: page.nextStart },
        pageSize: currentPageSize,
      });
    const response: ReadSessionTranscriptPageResult = {
      schemaVersion: PAGE_SCHEMA_VERSION,
      provider,
      sessionId: input.sessionId,
      items: materializePageItems(page.items, resolvedCwd, fieldFacts),
      fragments: materializePageFragments(page.fragments, fieldFacts),
      operations: materializePageOperations(page.operations),
      pagination: {
        direction: page.direction,
        pageSize: currentPageSize,
        totalItems: page.totalItems,
        totalEntries: page.totalEntries,
        start: page.start,
        end: page.end,
        nextCursor,
      },
      revision: { fileRevision: result.fileRevision, parserArtifactSha256: result.parserArtifactSha256 },
      generation: page.generation,
      metrics: result.metrics,
      settings,
      conversation,
    };
    mark('materialize');
    const body = JSON.stringify(response);
    mark('serialize');
    if (Buffer.byteLength(body, 'utf8') > PAGE_RESPONSE_BYTES) {
      throw new SessionTranscriptPageServiceError('page_response_too_large', 413, 'The transcript page response exceeded its byte budget.');
    }
    serializedPages.set(response, body);
    validationFacts.set(response, { cwd: resolvedCwd, persistedActiveTurn: result.source.persistedActiveTurn,
      openTurnIds: result.source.openTurnIds, fileRevision: result.fileRevision,
      fingerprint: pageFingerprint(input, provider, source, authority, result.parserArtifactSha256,
        resolvedCwd, lifecycle, settings) });
    mark('fingerprint');
    return response;
  }
  throw new SessionTranscriptPageServiceError('page_source_changed', 409, 'The transcript changed while its page was being read.');
}
