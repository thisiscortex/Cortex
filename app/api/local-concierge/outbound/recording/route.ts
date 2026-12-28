import fs from 'node:fs';
import {
  MAX_CALL_RECORDING_BYTES,
  callRecordingEnabled,
  callRecordingPath,
  saveCallRecording,
  setCallRecordingEnabled,
} from '@/lib/local-concierge/call-recordings';
import {
  campaignIdFromParam,
  localConciergeRendererError,
  localConciergeRendererResponse,
  requireLocalConciergeRendererRequest,
} from '@/lib/local-concierge/renderer-route';
import { localConciergeRuntime } from '@/lib/local-concierge/runtime';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const param = (url: URL, name: string): string | null => {
  const value = url.searchParams.get(name);
  return value === null ? null : campaignIdFromParam(value);
};

/** `?id=` returns one recording's audio; without it, the on/off setting. */
export async function GET(request: Request): Promise<Response> {
  try {
    const url = requireLocalConciergeRendererRequest(request, { mutation: false });
    const id = param(url, 'id');
    if (id === null) return localConciergeRendererResponse({ enabled: callRecordingEnabled() });
    const file = callRecordingPath(id);
    if (!fs.existsSync(file)) return new Response(null, { status: 404 });
    return new Response(new Uint8Array(fs.readFileSync(file)), {
      headers: { 'Content-Type': 'audio/webm', 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    return localConciergeRendererError(error);
  }
}

/** `?campaignId=` stores that call's audio; a JSON body switches recording. */
export async function POST(request: Request): Promise<Response> {
  try {
    const url = requireLocalConciergeRendererRequest(request, { mutation: true });
    const campaignId = param(url, 'campaignId');
    if (campaignId === null) {
      const body = await request.json().catch(() => null) as { enabled?: unknown } | null;
      if (typeof body?.enabled !== 'boolean') return new Response(null, { status: 400 });
      setCallRecordingEnabled(body.enabled);
      return localConciergeRendererResponse({ enabled: body.enabled });
    }
    const campaign = localConciergeRuntime().store.read(campaignId);
    const attempt = campaign?.targetKind === 'direct_number' ? campaign.attempts.at(-1) : undefined;
    if (!attempt) return new Response(null, { status: 404 });
    if (Number(request.headers.get('content-length') ?? 0) > MAX_CALL_RECORDING_BYTES) {
      return new Response(null, { status: 413 });
    }
    saveCallRecording(attempt.id, new Uint8Array(await request.arrayBuffer()));
    return localConciergeRendererResponse({ saved: true });
  } catch (error) {
    return localConciergeRendererError(error);
  }
}

export async function DELETE(request: Request): Promise<Response> {
  try {
    const url = requireLocalConciergeRendererRequest(request, { mutation: true });
    const id = param(url, 'id');
    if (id === null) return new Response(null, { status: 400 });
    fs.rmSync(callRecordingPath(id), { force: true });
    return localConciergeRendererResponse({ deleted: true });
  } catch (error) {
    return localConciergeRendererError(error);
  }
}
