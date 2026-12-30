import { getCookies } from '@/lib/claude';
import { loadSettings } from '@/lib/settings';
import { callTaskFolder, setCallTaskWrite } from '@/lib/voice/call-voice-setting';
import {
  localConciergeRendererError,
  localConciergeRendererResponse,
  requireLocalConciergeRendererRequest,
} from '@/lib/local-concierge/renderer-route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// A call cannot wait on a Keychain prompt nobody is looking at.
const COOKIE_TIMEOUT_MS = 8_000;

async function claudeReady(): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const cookies = await Promise.race([
    getCookies().catch(() => null),
    new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), COOKIE_TIMEOUT_MS); }),
  ]);
  clearTimeout(timer);
  return Boolean(cookies?.sessionKey && cookies.lastActiveOrg);
}

/** `engine` is what the next call will use: Claude only when its login is readable. */
async function state() {
  // Calls speak with the voice chosen in Cortex Settings.
  const voice = loadSettings().voiceProvider;
  const ready = await claudeReady();
  return { voice, tasks: callTaskFolder(), claudeReady: ready, engine: voice === 'claude' && ready ? 'claude' : 'codex' };
}

export async function GET(request: Request): Promise<Response> {
  try {
    requireLocalConciergeRendererRequest(request, { mutation: false });
    return localConciergeRendererResponse(await state());
  } catch (error) {
    return localConciergeRendererError(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    requireLocalConciergeRendererRequest(request, { mutation: true });
    const body = await request.json().catch(() => null) as { allowWrite?: unknown } | null;
    if (typeof body?.allowWrite !== 'boolean') return new Response(null, { status: 400 });
    setCallTaskWrite(body.allowWrite);
    return localConciergeRendererResponse(await state());
  } catch (error) {
    return localConciergeRendererError(error);
  }
}
