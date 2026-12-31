import { NextResponse } from 'next/server';
import { isActiveAuthorizedTurn, realtimeCallSessionId } from '@/lib/cortex-turn-authority';
import { internalBrowserCapabilitySessionId } from '@/lib/internal-browser-capability';
import { AppStoreLifecycleError, validateAppStoreTool, type AppStoreLifecycleAction } from '@/lib/appstore/lifecycle-contract';
import { lifecycleStatus, listLifecycleApps, startLifecycleAction } from '@/lib/appstore/lifecycle-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const MAX_REQUEST_BYTES = 4096;

async function boundedBody(request: Request): Promise<unknown> {
  if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') || '')) throw new AppStoreLifecycleError('invalid_content_type', 'Content-Type must be application/json.', 415);
  const reader = request.body?.getReader();
  if (!reader) throw new AppStoreLifecycleError('invalid_request', 'A JSON body is required.');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_REQUEST_BYTES) { await reader.cancel(); throw new AppStoreLifecycleError('request_too_large', 'App Store tool request is too large.', 413); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new AppStoreLifecycleError('invalid_json', 'Invalid JSON request.'); }
}

export async function POST(request: Request) {
  const turnId = request.headers.get('X-Cortex-Turn-Id') || '';
  const capability = request.headers.get('X-Cortex-Capability') || '';
  const origin = new URL(request.url).origin;
  const isActive = () => {
    const owner = internalBrowserCapabilitySessionId(capability, origin);
    // A voice call opened on a new chat moves to the provider's session; its worker keeps the earlier capability.
    const sessionId = (owner && realtimeCallSessionId(turnId, owner)) || owner;
    return !!sessionId && isActiveAuthorizedTurn(turnId, sessionId, { allowSubagent: true });
  };
  const headers = { 'Cache-Control': 'no-store' };
  if (!isActive()) return NextResponse.json({ ok: false, code: 'appstore_capability_invalid', error: 'App Store tools require an active, authorized Cortex turn.' }, { status: 403, headers });
  try {
    const { tool, args } = validateAppStoreTool(await boundedBody(request));
    const authority = { origin, turnId, isActive };
    const result = tool === 'appstore_list' ? await listLifecycleApps(args)
      : tool === 'appstore_status' ? await lifecycleStatus(authority, args)
        : await startLifecycleAction(authority, String(args.appId), tool.slice('appstore_'.length) as AppStoreLifecycleAction);
    return NextResponse.json({ ok: true, ...result }, { headers });
  } catch (error) {
    return error instanceof AppStoreLifecycleError
      ? NextResponse.json({ ok: false, code: error.code, error: error.message }, { status: error.status, headers })
      : NextResponse.json({ ok: false, code: 'appstore_tool_failed', error: 'The App Store request could not be completed.' }, { status: 502, headers });
  }
}
