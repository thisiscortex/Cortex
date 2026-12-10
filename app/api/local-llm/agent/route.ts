import { NextResponse } from 'next/server';
import {
  cancelLocalLlmInstall,
  confirmLocalLlmInstall,
  getLocalLlmInstallStatus,
  planLocalLlmInstall,
  type LocalLlmInstallRequest,
} from '@/lib/local-llm-install';
import { validateInternalBrowserCapability } from '@/lib/internal-browser-capability';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Narrow loopback-only host boundary for Cortex's Local LLM MCP tools. The
 * existing UI install route remains separate and keeps its current behavior.
 * MCP names local_llm_plan_install/local_llm_confirm_install/... map to the
 * bounded action values below.
 */
export async function POST(req: Request) {
  const origin = new URL(req.url).origin;
  const capability = req.headers.get('X-Cortex-Capability') || '';
  const sessionId = req.headers.get('X-Cortex-Capability-Session') || '';
  if (!validateInternalBrowserCapability(capability, origin) || !isSafeSessionId(sessionId)) {
    return NextResponse.json({ error: 'A valid Cortex capability and session binding are required.' }, { status: 403 });
  }

  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const action = typeof body.action === 'string' ? body.action : '';
  if (action === 'plan') {
    const result = await planLocalLlmInstall({
      model: body.model as LocalLlmInstallRequest['model'],
      runtime: body.runtime as LocalLlmInstallRequest['runtime'],
      quantization: body.quantization as LocalLlmInstallRequest['quantization'],
      activate: body.activate === true,
      sourceUrl: typeof body.sourceUrl === 'string' ? body.sourceUrl : undefined,
    }, sessionId);
    return NextResponse.json(result);
  }

  if (action === 'confirm') {
    if (body.confirmed !== true) {
      return NextResponse.json({ error: 'Explicit confirmation is required before starting a model download.', code: 'confirmation-required' }, { status: 400 });
    }
    const planId = typeof body.planId === 'string' ? body.planId.trim() : '';
    if (!/^[a-f0-9-]{20,80}$/i.test(planId)) {
      return NextResponse.json({ error: 'planId is required.', code: 'invalid-plan' }, { status: 400 });
    }
    const result = confirmLocalLlmInstall(planId, sessionId);
    if ('error' in result) return NextResponse.json(result, { status: 409 });
    return NextResponse.json(result, { status: 202 });
  }

  if (action === 'status') {
    const jobId = typeof body.jobId === 'string' ? body.jobId.trim() : '';
    if (!/^[a-f0-9-]{20,80}$/i.test(jobId)) {
      return NextResponse.json({ error: 'jobId is required.', code: 'invalid-job' }, { status: 400 });
    }
    const result = await getLocalLlmInstallStatus(jobId, sessionId);
    if (!result) return NextResponse.json({ error: 'Install job not found.', code: 'job-not-found' }, { status: 404 });
    return NextResponse.json(result);
  }

  if (action === 'cancel') {
    const jobId = typeof body.jobId === 'string' ? body.jobId.trim() : '';
    if (!/^[a-f0-9-]{20,80}$/i.test(jobId)) {
      return NextResponse.json({ error: 'jobId is required.', code: 'invalid-job' }, { status: 400 });
    }
    const result = cancelLocalLlmInstall(jobId, sessionId);
    if ('error' in result) return NextResponse.json(result, { status: 404 });
    return NextResponse.json(result);
  }

  return NextResponse.json({ error: 'Unknown Local LLM agent action.' }, { status: 400 });
}

function isSafeSessionId(value: string): boolean {
  return value.length >= 1 && value.length <= 512 && /^[a-zA-Z0-9._:-]+$/.test(value);
}
