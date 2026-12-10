import { NextResponse } from 'next/server';
import {
  cancelCliAnythingOperation,
  CliAnythingRequestError,
  getCliAnythingOperation,
  planCliAnythingLifecycle,
  startCliAnythingLifecycle,
} from '@/lib/cli-anything/lifecycle';
import { isTrustedCliAnythingRequest, readCliAnythingJson } from '@/lib/cli-anything/request-security';
import type { CliAnythingLifecycleAction } from '@/lib/cli-anything/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ACTIONS = new Set<CliAnythingLifecycleAction>(['install', 'update', 'repair', 'uninstall']);

export async function GET(request: Request) {
  if (!isTrustedCliAnythingRequest(request)) {
    return NextResponse.json({ error: 'CLI-Anything status must be requested by Cortex.' }, { status: 403 });
  }
  const id = new URL(request.url).searchParams.get('id') || '';
  const operation = getCliAnythingOperation(id);
  if (!operation) return NextResponse.json({ error: 'CLI-Anything operation not found.' }, { status: 404 });
  return NextResponse.json({ operation }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  if (!isTrustedCliAnythingRequest(request, true)) {
    return NextResponse.json({ error: 'CLI-Anything changes must be requested by Cortex.' }, { status: 403 });
  }
  try {
    const body = await readCliAnythingJson(request);
    const command = typeof body.command === 'string' ? body.command : '';
    if (command === 'plan') {
      const toolId = typeof body.toolId === 'string' ? body.toolId : '';
      const action = typeof body.action === 'string' ? body.action : '';
      if (!ACTIONS.has(action as CliAnythingLifecycleAction)) {
        return NextResponse.json({ error: 'action must be install, update, repair, or uninstall.' }, { status: 400 });
      }
      return NextResponse.json({ plan: planCliAnythingLifecycle(toolId, action as CliAnythingLifecycleAction) });
    }
    if (command === 'start') {
      const planId = typeof body.planId === 'string' ? body.planId : '';
      return NextResponse.json({ operation: startCliAnythingLifecycle(planId) }, { status: 202 });
    }
    if (command === 'stop') {
      const operationId = typeof body.operationId === 'string' ? body.operationId : '';
      const operation = cancelCliAnythingOperation(operationId);
      if (!operation) return NextResponse.json({ error: 'CLI-Anything operation not found.' }, { status: 404 });
      return NextResponse.json({ operation });
    }
    return NextResponse.json({ error: 'command must be plan, start, or stop.' }, { status: 400 });
  } catch (error: any) {
    if (error instanceof CliAnythingRequestError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    const status = Number.isInteger(error?.status) ? error.status : 500;
    return NextResponse.json({
      error: status >= 500 ? 'CLI-Anything could not complete the request.' : error?.message || 'Invalid request.',
      ...(typeof error?.code === 'string' ? { code: error.code } : {}),
    }, { status });
  }
}
