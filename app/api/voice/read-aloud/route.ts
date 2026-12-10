import { NextResponse } from 'next/server';
import {
  speakCodexReadAloud,
  startCodexReadAloud,
  stopCodexReadAloud,
  failCodexReadAloud,
} from '@/lib/voice/codex-read-aloud';
import { diagnosticId } from '@/lib/self-debug/schema';
import { FEATURE_DIAGNOSTIC_HEADER, FEATURE_TARGET_HEADER, type FeatureIncident } from '@/lib/self-debug/features';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BODY_BYTES = 160 * 1024;

function withDiagnosticHeaders(response: NextResponse, incident: FeatureIncident | null | undefined): NextResponse {
  if (!incident) return response;
  response.headers.set(FEATURE_DIAGNOSTIC_HEADER, incident.incidentId);
  response.headers.set(FEATURE_TARGET_HEADER, JSON.stringify(incident.target));
  return response;
}

function isLoopback(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1' || hostname === '[::1]';
}

function isSameRequestOrigin(req: Request, origin: string): boolean {
  try {
    const supplied = new URL(origin);
    const target = new URL(req.url);
    return supplied.origin === target.origin || (
      supplied.protocol === target.protocol
      && supplied.port === target.port
      && isLoopback(supplied.hostname)
      && isLoopback(target.hostname)
    );
  } catch {
    return false;
  }
}

async function readBoundedJson(req: Request): Promise<unknown> {
  const reader = req.body?.getReader();
  if (!reader) throw Object.assign(new Error('Missing body'), { status: 400 });
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel();
        throw Object.assign(new Error('Body too large'), { status: 413 });
      }
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch (error) {
    if ((error as { status?: number })?.status) throw error;
    throw Object.assign(new Error('Invalid JSON'), { status: 400 });
  }
}

/** Output-only Codex WebRTC control plane for completed-turn Read Aloud. */
export async function POST(req: Request) {
  const origin = req.headers.get('origin');
  if (origin && !isSameRequestOrigin(req, origin)) {
    return NextResponse.json({ error: 'Cross-origin Read Aloud request' }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await readBoundedJson(req);
  } catch (error) {
    const status = Number((error as { status?: number })?.status) || 400;
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Invalid request' }, { status });
  }
  const record = body && typeof body === 'object' ? body as Record<string, unknown> : {};
  const action = record.action;

  try {
    if (action === 'start') {
      const operationId = diagnosticId(record.operationId);
      if (typeof record.sdp !== 'string' || !operationId) {
        return NextResponse.json({ error: 'Missing SDP offer or Read Aloud operation identity' }, { status: 400 });
      }
      const { incident, ...result } = await startCodexReadAloud(record.sdp, operationId);
      return withDiagnosticHeaders(NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } }), incident);
    }
    if (action === 'speak') {
      if (typeof record.handle !== 'string' || typeof record.text !== 'string') {
        return NextResponse.json({ error: 'Missing Read Aloud handle or text' }, { status: 400 });
      }
      const incident = await speakCodexReadAloud(record.handle, record.text);
      return withDiagnosticHeaders(NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } }), incident);
    }
    if (action === 'stop') {
      if (typeof record.handle !== 'string' || (record.outcome !== 'complete' && record.outcome !== 'cancelled')) {
        return NextResponse.json({ error: 'Missing Read Aloud handle or stop outcome' }, { status: 400 });
      }
      const incident = await stopCodexReadAloud(record.handle, record.outcome);
      return withDiagnosticHeaders(NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } }), incident);
    }
    if (action === 'failure') {
      if (typeof record.handle !== 'string' || typeof record.code !== 'string') {
        return NextResponse.json({ error: 'Missing Read Aloud handle or failure code' }, { status: 400 });
      }
      const incident = failCodexReadAloud(record.handle, record.code);
      if (!incident) return NextResponse.json({ error: 'Invalid Read Aloud failure report' }, { status: 400 });
      return withDiagnosticHeaders(NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } }), incident);
    }
    return NextResponse.json({ error: 'Invalid Read Aloud action' }, { status: 400 });
  } catch (error) {
    const status = Math.min(599, Math.max(400, Number((error as { status?: number })?.status) || 502));
    const incident = error && typeof error === 'object'
      ? (error as { diagnosticIncident?: FeatureIncident }).diagnosticIncident
      : undefined;
    return withDiagnosticHeaders(NextResponse.json({ error: error instanceof Error ? error.message : 'Read Aloud failed' }, {
      status,
      headers: { 'Cache-Control': 'no-store' },
    }), incident);
  }
}
