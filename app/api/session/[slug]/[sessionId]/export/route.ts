import fs from 'fs';
import { NextResponse } from 'next/server';
import { getEngine, normalizeEngineKind } from '@/lib/engines';
import {
  buildSessionTranscriptExport,
  renderSessionTranscriptMarkdown,
} from '@/lib/session-export';
import { listSubagents } from '@/lib/subagents';
import { isSubagentProvider } from '@/lib/subagent-support';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(
  req: Request,
  { params }: { params: Promise<{ slug: string; sessionId: string }> },
) {
  const { slug, sessionId } = await params;
  const url = new URL(req.url);
  const provider = normalizeEngineKind(url.searchParams.get('provider'));
  if (!provider) {
    return NextResponse.json({ error: 'A supported local provider is required.' }, { status: 400 });
  }
  const rawTurn = url.searchParams.get('turn');
  const turnIndex = rawTurn === null ? undefined : /^\d+$/.test(rawTurn) ? Number(rawTurn) : NaN;
  if (turnIndex !== undefined && !Number.isSafeInteger(turnIndex)) {
    return NextResponse.json({ error: 'turn must be a non-negative integer.' }, { status: 400 });
  }
  const turnTimestamp = url.searchParams.get('turnTimestamp')?.trim() || undefined;
  const format = url.searchParams.get('format') || 'markdown';
  if (format !== 'markdown' && format !== 'json' && format !== 'jsonl') {
    return NextResponse.json({ error: 'format must be markdown, json or jsonl.' }, { status: 400 });
  }
  if (format === 'jsonl') {
    try {
      return sessionJsonlResponse(provider, slug, sessionId);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not export the session transcript.';
      return NextResponse.json({ error: message }, { status: error instanceof RangeError ? 404 : 500 });
    }
  }

  try {
    const conversation = getEngine(provider).readSession(slug, sessionId, { full: true });
    if (isSubagentProvider(provider)) conversation.subagents = listSubagents(provider, slug, sessionId);
    const document = buildSessionTranscriptExport({
      conversation,
      provider,
      projectSlug: slug,
      sessionId,
      turnIndex,
      turnTimestamp,
    });
    const selectedIndex = document.scope.kind === 'turn' ? document.scope.turnIndex : undefined;
    const suffix = selectedIndex === undefined ? '' : `-turn-${selectedIndex + 1}`;
    const extension = format === 'json' ? 'json' : 'md';
    const filename = `cortex-session-${safeFilenamePart(sessionId)}${suffix}.${extension}`;
    const headers = new Headers({
      'Cache-Control': 'no-store',
      'Content-Disposition': `attachment; filename="${filename}"`,
    });
    if (format === 'json') {
      headers.set('Content-Type', 'application/json; charset=utf-8');
      return new Response(`${JSON.stringify(document, null, 2)}\n`, { headers });
    }
    headers.set('Content-Type', 'text/markdown; charset=utf-8');
    return new Response(renderSessionTranscriptMarkdown(document), { headers });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not export the session transcript.';
    const status = error && typeof error === 'object' && 'status' in error ? Number(error.status) : error instanceof RangeError ? 404 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}

// Matches the per-file attachment cap in /api/session/new, so the export can
// always be attached to a new session's first turn.
const MAX_RAW_JSONL_BYTES = 25 * 1024 * 1024;

/**
 * The provider's own JSONL transcript when it has one small enough to attach;
 * otherwise one normalized message per line, which every engine can produce.
 */
function sessionJsonlResponse(provider: NonNullable<ReturnType<typeof normalizeEngineKind>>, slug: string, sessionId: string): Response {
  const engine = getEngine(provider);
  const filename = `cortex-session-${safeFilenamePart(sessionId)}.jsonl`;
  const headers = new Headers({
    'Cache-Control': 'no-store',
    'Content-Disposition': `attachment; filename="${filename}"`,
    'Content-Type': 'application/x-ndjson; charset=utf-8',
  });
  const rawPath = (engine.getSessionExportFilePath
    ? engine.getSessionExportFilePath(slug, sessionId)
    : engine.getSessionFilePath?.(slug, sessionId)) ?? null;
  if (rawPath && rawPath.endsWith('.jsonl')) {
    const stat = fs.statSync(rawPath, { throwIfNoEntry: false });
    if (stat?.isFile() && stat.size <= MAX_RAW_JSONL_BYTES) {
      headers.set('X-Cortex-Transcript-Kind', 'provider');
      return new Response(fs.readFileSync(rawPath), { headers });
    }
  }
  const conversation = engine.readSession(slug, sessionId, { full: true });
  const lines = conversation.messages.map((message) => JSON.stringify({
    role: message.role,
    text: message.text,
    ...(message.timestamp ? { timestamp: message.timestamp } : {}),
  }));
  headers.set('X-Cortex-Transcript-Kind', 'normalized');
  return new Response(lines.length ? `${lines.join('\n')}\n` : '', { headers });
}

function safeFilenamePart(value: string): string {
  return value.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 96) || 'session';
}
