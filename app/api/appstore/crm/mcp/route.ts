import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { requestApproval } from '@/lib/approval-registry';
import { getCompCrmConfigView, loadCompCrmConfig } from '@/lib/comp-crm/config';
import { getCompCrmOpStatus, startCompCrmInstall } from '@/lib/comp-crm/installer';
import {
  isCompCrmToolName,
  isCompCrmSetupTool,
  isCompCrmWriteTool,
  requireCrmMcpTurnCapability,
} from '@/lib/comp-crm/mcp';
import {
  compCrmInternalApiUrl,
  ensureCompCrmRunning,
  getCompCrmRuntimeStatus,
} from '@/lib/comp-crm/runtime';
import { requireActiveAppStoreSubscription } from '@/lib/appstore-subscription';
import { testCompCrmModel } from '@/lib/comp-crm/model-test';
import { validateCompCrmToolArguments } from '@/lib/comp-crm/tool-validation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const MAX_BYTES = 512 * 1024;
const MAX_RESULT_BYTES = 1024 * 1024;

function digest(value: unknown): string { return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex'); }

export async function POST(request: Request) {
  const token = request.headers.get('x-cortex-crm-token') || '';
  const sessionId = request.headers.get('x-cortex-crm-session') || '';
  const turnId = request.headers.get('x-cortex-crm-turn') || '';
  try {
    const capability = requireCrmMcpTurnCapability({ token, sessionId, turnId });
    if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') || '')) {
      return NextResponse.json({ ok: false, error: 'Content-Type must be application/json.' }, { status: 415 });
    }
    const declared = Number(request.headers.get('content-length') || 0);
    if (Number.isFinite(declared) && declared > MAX_BYTES) return NextResponse.json({ ok: false, error: 'CRM MCP request is too large.' }, { status: 413 });
    const text = await request.text();
    if (Buffer.byteLength(text) > MAX_BYTES) return NextResponse.json({ ok: false, error: 'CRM MCP request is too large.' }, { status: 413 });
    const body = JSON.parse(text);
    if (!body || typeof body !== 'object' || Array.isArray(body) || typeof body.tool !== 'string'
      || !body.arguments || typeof body.arguments !== 'object' || Array.isArray(body.arguments)
      || !isCompCrmToolName(body.tool)) {
      return NextResponse.json({ ok: false, error: 'Invalid or non-allowlisted CRM MCP request.' }, { status: 400 });
    }
    body.arguments = validateCompCrmToolArguments(body.tool, body.arguments);
    if (isCompCrmWriteTool(body.tool)) {
      const signature = `comp-crm:${body.tool}:${digest(body.arguments)}`;
      const decision = await requestApproval(turnId, {
        kind: 'tool',
        title: `Allow CRM ${body.tool.replaceAll('_', ' ')}`,
        reason: 'Comp AI CRM will perform this exact record change through its validated service layer.',
        body: JSON.stringify(body.arguments, null, 2).slice(0, 8_000),
        signature,
        source: 'provider-mcp',
        scopeKey: `comp-crm:${body.tool}`,
        availableDecisions: ['allow', 'allow_always', 'deny'],
      });
      if (decision !== 'allow' && decision !== 'allow_always') {
        return NextResponse.json({ ok: false, error: 'CRM write was not approved.', code: 'approval_required' }, { status: 403 });
      }
    }
    if (isCompCrmSetupTool(body.tool)) {
      if (body.tool === 'installation_status') {
        return NextResponse.json({
          ok: true,
          result: { installed: getCompCrmConfigView().installed, operation: getCompCrmOpStatus() },
        }, { headers: { 'cache-control': 'no-store' } });
      }
      if (body.tool === 'configuration_readiness') {
        return NextResponse.json({ ok: true, result: getCompCrmConfigView() }, { headers: { 'cache-control': 'no-store' } });
      }
      if (body.tool === 'runtime_status') {
        return NextResponse.json({ ok: true, result: await getCompCrmRuntimeStatus() }, { headers: { 'cache-control': 'no-store' } });
      }
      await requireActiveAppStoreSubscription();
      if (body.tool === 'test_model') {
        return NextResponse.json({ ok: true, result: await testCompCrmModel(request.signal) }, { headers: { 'cache-control': 'no-store' } });
      }
      if (body.tool === 'install') {
        const started = startCompCrmInstall(capability.origin);
        if (!started.ok) return NextResponse.json({ ok: false, error: started.error || 'CRM installation could not start.' }, { status: 409 });
        return NextResponse.json({ ok: true, result: getCompCrmOpStatus() }, { headers: { 'cache-control': 'no-store' } });
      }
      const runtimeStatus = await ensureCompCrmRunning(capability.origin);
      return NextResponse.json({ ok: runtimeStatus.state === 'running', result: runtimeStatus }, {
        status: runtimeStatus.state === 'running' ? 200 : 503,
        headers: { 'cache-control': 'no-store' },
      });
    }
    const runtimeStatus = await ensureCompCrmRunning(capability.origin);
    if (runtimeStatus.state !== 'running') return NextResponse.json({ ok: false, error: runtimeStatus.error || 'CRM runtime unavailable.' }, { status: 503 });
    const config = loadCompCrmConfig();
    const upstream = await fetch(`${compCrmInternalApiUrl()}/rpc`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${config.cortexBridgeSecret}` },
      body: JSON.stringify({ tool: body.tool, args: body.arguments }),
      signal: request.signal,
    });
    const upstreamText = await upstream.text();
    if (Buffer.byteLength(upstreamText) > MAX_RESULT_BYTES) {
      return NextResponse.json({ ok: false, error: 'CRM returned an oversized response.' }, { status: 502 });
    }
    let payload: any = null;
    try { payload = upstreamText ? JSON.parse(upstreamText) : null; } catch {}
    if (!upstream.ok) return NextResponse.json({ ok: false, error: payload?.message || 'CRM rejected the request.' }, { status: upstream.status });
    return NextResponse.json({ ok: true, result: payload }, { headers: { 'cache-control': 'no-store' } });
  } catch (cause) {
    const code = (cause as any)?.code || 'crm_bridge_failed';
    return NextResponse.json({ ok: false, error: cause instanceof Error ? cause.message : 'CRM bridge failed.', code }, {
      status: code === 'crm_capability_invalid' ? 403 : 502,
      headers: { 'cache-control': 'no-store' },
    });
  }
}
