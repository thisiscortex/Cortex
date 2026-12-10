import { NextResponse } from 'next/server';
import {
  cancelCliUpdate,
  CLI_UPDATE_PROVIDERS,
  CliUpdateRequestError,
  getCliUpdateOperation,
  getCliUpdateOverview,
  isCliUpdateProvider,
  isCliUpdateRunningForProvider,
  startCliUpdate,
  type CliUpdateAction,
} from '@/lib/cli-update-manager';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const CHECK_INTENT_HEADER = 'x-cortex-cli-check';
const MUTATION_INTENT_HEADER = 'x-cortex-cli-update';

function isLoopbackOrigin(url: URL): boolean {
  const host = url.hostname.toLowerCase();
  return url.protocol === 'http:' && (host === '127.0.0.1' || host === 'localhost' || host === '[::1]' || host === '::1');
}

function loopbackOriginFromHostHeader(host: string | null): string | null {
  if (!host) return null;
  const normalized = host.trim().toLowerCase();
  const isLoopback = /^(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(normalized)
    || /^\[::1\](?::\d+)?$/.test(normalized);
  if (!isLoopback) return null;
  try {
    return new URL(`http://${normalized}`).origin;
  } catch {
    return null;
  }
}

function isTrustedCliRequest(req: Request, intentHeader: string, requireOrigin: boolean): boolean {
  // The custom intent header prevents a cross-origin simple request. We do not
  // enable CORS for this loopback route, so a browser cannot preflight and send
  // it from another site. Never derive trust from an arbitrary Host header:
  // DNS rebinding could otherwise make attacker.example look same-origin. The
  // route itself, raw Host header, and any supplied Origin must be HTTP
  // loopback origins.
  if (req.headers.get(intentHeader) !== '1') return false;
  const hostOrigin = loopbackOriginFromHostHeader(req.headers.get('host'));
  if (!hostOrigin) return false;
  let routeUrl: URL;
  try {
    routeUrl = new URL(req.url);
  } catch {
    return false;
  }
  if (!isLoopbackOrigin(routeUrl)) return false;
  const origin = req.headers.get('origin');
  if (!origin) return !requireOrigin;
  try {
    const originUrl = new URL(origin);
    // Next may canonicalize req.url to localhost even when Electron loaded the
    // renderer from 127.0.0.1. The raw Host is preserved, already validated as
    // loopback above, and therefore is the request origin the renderer sees.
    return isLoopbackOrigin(originUrl) && originUrl.origin === hostOrigin;
  } catch {
    return false;
  }
}

/**
 * GET /api/cli-updates?busy=1       which providers currently have a CLI
 *                                    update running, from this app or from the
 *                                    platform installer. Local reads only — no
 *                                    vendor request — so the composer can poll
 *                                    it to disable itself while a CLI is being
 *                                    replaced.
 * GET /api/cli-updates?refresh=1    read current/local versions and explicitly
 *                                    recheck vendor release channels.
 * GET /api/cli-updates?operation=id poll an update job without another network
 *                                    check.
 * POST                              start a user-confirmed install/update job.
 */
export async function GET(req: Request) {
  if (!isTrustedCliRequest(req, CHECK_INTENT_HEADER, false)) {
    return NextResponse.json({ error: 'CLI update status must be requested by Cortex.' }, { status: 403 });
  }
  const url = new URL(req.url);
  if (url.searchParams.get('busy') === '1') {
    return NextResponse.json({
      busy: CLI_UPDATE_PROVIDERS.filter((provider) => isCliUpdateRunningForProvider(provider)),
    });
  }
  const operationId = url.searchParams.get('operation');
  if (operationId) {
    const operation = getCliUpdateOperation(operationId);
    if (!operation) return NextResponse.json({ error: 'CLI update operation not found.' }, { status: 404 });
    return NextResponse.json({ operation });
  }
  const refresh = url.searchParams.get('refresh') === '1';
  return NextResponse.json(await getCliUpdateOverview(refresh));
}

export async function POST(req: Request) {
  if (!isTrustedCliRequest(req, MUTATION_INTENT_HEADER, true)) {
    return NextResponse.json({ error: 'CLI updates must be requested by Cortex.' }, { status: 403 });
  }
  if (!req.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
    return NextResponse.json({ error: 'CLI update requests must use application/json.' }, { status: 415 });
  }
  const body = await req.json().catch(() => ({}));
  const action = typeof body?.action === 'string' ? body.action : '';

  if (action === 'stop') {
    const id = typeof body?.id === 'string' ? body.id : '';
    if (!id) return NextResponse.json({ error: 'A CLI update operation id is required.' }, { status: 400 });
    const operation = cancelCliUpdate(id);
    if (!operation) return NextResponse.json({ error: 'CLI update operation not found.' }, { status: 404 });
    return NextResponse.json({ operation });
  }

  if (action !== 'install' && action !== 'update') {
    return NextResponse.json({ error: 'action must be install or update.' }, { status: 400 });
  }
  if (!isCliUpdateProvider(body?.provider)) {
    return NextResponse.json({ error: 'provider must be claude, codex, meta, antigravity, grok, or kimi.' }, { status: 400 });
  }

  try {
    const operation = await startCliUpdate(body.provider, action as CliUpdateAction);
    return NextResponse.json({ operation }, { status: 202 });
  } catch (error) {
    if (error instanceof CliUpdateRequestError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Could not start CLI update.' },
      { status: 500 },
    );
  }
}
