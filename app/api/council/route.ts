import fs from 'fs';
import os from 'os';
import path from 'path';
import { NextResponse } from 'next/server';
import { resolveCouncilRoster, type CouncilSelection } from '@/lib/council/config';
import { cleanupCouncilSessions, runFullCouncil, type CouncilRunContext } from '@/lib/council/run';
import type { CouncilStreamEvent } from '@/lib/council/types';
import { normalizeEngineKind } from '@/lib/engines';
import {
  isTrustedMetaModelApiRequest,
  MAX_COUNCIL_BODY_BYTES,
  readBoundedJsonObject,
} from '@/lib/meta-model-api/request-security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// GET /api/council — roster preview so the UI can show members before a run.
export async function GET(req: Request) {
  // The saved/default roster can contain Meta and therefore refresh its live
  // catalog while resolving the preview. Keep that quota-spending GET behind
  // Cortex's loopback intent boundary.
  if (!isTrustedMetaModelApiRequest(req)) {
    return NextResponse.json({
      code: 'council_request_forbidden',
      error: 'Council previews must be requested from Cortex.',
    }, { status: 403 });
  }
  try {
    const roster = await resolveCouncilRoster();
    return NextResponse.json({
      members: roster.members.map((m) => ({ id: m.id, provider: m.provider, model: m.model })),
      chairman: { id: roster.chairman.id, provider: roster.chairman.provider, model: roster.chairman.model },
    });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'Failed to resolve council roster.' }, { status: 400 });
  }
}

// POST /api/council — run the 3-stage council, streaming NDJSON CouncilStreamEvents.
export async function POST(req: Request) {
  if (!isTrustedMetaModelApiRequest(req)) {
    return NextResponse.json({
      code: 'council_request_forbidden',
      error: 'Council runs must be requested from Cortex.',
    }, { status: 403 });
  }
  let body: any;
  try {
    body = await readBoundedJsonObject(req, MAX_COUNCIL_BODY_BYTES, 'Council');
  } catch (error: any) {
    return NextResponse.json({
      code: error?.status === 415 ? 'council_content_type_invalid' : error?.status === 413 ? 'council_request_too_large' : 'council_json_invalid',
      error: error?.message || 'Invalid JSON body.',
    }, { status: error?.status || 400 });
  }
  const query = typeof body?.query === 'string' ? body.query.trim() : '';
  if (!query) {
    return NextResponse.json({ error: 'A non-empty "query" is required.' }, { status: 400 });
  }

  const selection = parseSelection(body?.selection);

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      let streamClosed = false;
      const send = (event: CouncilStreamEvent) => {
        if (streamClosed) return;
        try {
          controller.enqueue(encoder.encode(JSON.stringify(event) + '\n'));
        } catch {
          streamClosed = true;
        }
      };
      const close = () => {
        if (streamClosed) return;
        streamClosed = true;
        try { controller.close(); } catch { /* client may have disconnected */ }
      };

      // A client disconnect (or explicit stop) aborts every in-flight runTurn.
      const abort = new AbortController();
      const onAbort = () => abort.abort();
      req.signal.addEventListener('abort', onAbort, { once: true });

      // Isolated, private working directory so member turns never touch the
      // user's project; removed when the run ends.
      const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-council-'));
      try { fs.chmodSync(cwd, 0o700); } catch { /* best effort */ }

      const ctx: CouncilRunContext = { cwd, signal: abort.signal, emit: send, createdSessions: [] };

      try {
        const roster = await resolveCouncilRoster(selection);
        await runFullCouncil(query, roster, ctx);
        send({ type: 'done' });
      } catch (e: any) {
        send({ type: 'error', error: e?.message || 'Council run failed.' });
      } finally {
        req.signal.removeEventListener('abort', onAbort);
        // Remove the throwaway provider sessions this run persisted, then the
        // private working directory, so the council leaves nothing behind.
        cleanupCouncilSessions(ctx.createdSessions);
        try { fs.rmSync(cwd, { recursive: true, force: true }); } catch { /* best effort */ }
        close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
    },
  });
}

// Validate the client-sent roster: keep only real EngineKinds, dedupe is handled
// downstream. Returns undefined when nothing valid was sent, so the run falls
// back to the saved/default roster.
function parseSelection(raw: unknown): CouncilSelection | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as { members?: unknown; chairman?: unknown };
  const membersRaw = Array.isArray(obj.members) ? obj.members : [];
  const members: CouncilSelection['members'] = [];
  for (const entry of membersRaw) {
    if (!entry || typeof entry !== 'object') continue;
    const provider = normalizeEngineKind((entry as any).provider);
    if (!provider) continue;
    const model = typeof (entry as any).model === 'string' && (entry as any).model.trim()
      ? (entry as any).model.trim().slice(0, 200)
      : undefined;
    members.push({ provider, model });
  }
  if (!members.length) return undefined;
  const chairman = normalizeEngineKind(typeof obj.chairman === 'string' ? obj.chairman : null) ?? null;
  return { members, chairman };
}
