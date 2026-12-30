import {
  CALL_INTRO_MAX_CHARS, CALL_SOUL_MAX_CHARS, CALL_TASK_MAX_CHARS,
  callIntro, callSoul, callTask, setCallIntro, setCallSoul, setCallTask,
} from '@/lib/voice/call-soul-setting';
import {
  localConciergeRendererError,
  localConciergeRendererResponse,
  requireLocalConciergeRendererRequest,
} from '@/lib/local-concierge/renderer-route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<Response> {
  try {
    requireLocalConciergeRendererRequest(request, { mutation: false });
    return localConciergeRendererResponse({ soul: callSoul(), task: callTask(), intro: callIntro() });
  } catch (error) {
    return localConciergeRendererError(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    requireLocalConciergeRendererRequest(request, { mutation: true });
    const body = await request.json().catch(() => null) as { soul?: unknown; task?: unknown; intro?: unknown } | null;
    if (typeof body?.soul === 'string' && body.soul.length <= CALL_SOUL_MAX_CHARS) {
      return localConciergeRendererResponse({ soul: setCallSoul(body.soul) });
    }
    if (typeof body?.task === 'string' && body.task.length <= CALL_TASK_MAX_CHARS) {
      return localConciergeRendererResponse({ task: setCallTask(body.task) });
    }
    if (typeof body?.intro === 'string' && body.intro.length <= CALL_INTRO_MAX_CHARS) {
      return localConciergeRendererResponse({ intro: setCallIntro(body.intro) });
    }
    return new Response(null, { status: 400 });
  } catch (error) {
    return localConciergeRendererError(error);
  }
}
