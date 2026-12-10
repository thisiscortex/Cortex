import { NextResponse } from 'next/server';
import { isTrustedLoopbackIntentRequest } from '@/lib/meta-model-api/request-security';
import {
  APP_UNINSTALL_INTENT_HEADER,
  APP_UNINSTALL_INTENT_VALUE,
  readAppUninstallInfo,
  startAppUninstall,
} from '@/lib/app-uninstall';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const NO_STORE = { 'Cache-Control': 'no-store' };

/** Whether this build can uninstall itself, and what the confirmation shows. */
export async function GET() {
  try {
    return NextResponse.json(readAppUninstallInfo(), { headers: NO_STORE });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Could not read the uninstall state.' },
      { status: 500, headers: NO_STORE },
    );
  }
}

/**
 * Starts the bundled uninstaller, which quits this app. Body: { keepData: boolean }.
 * keepData must be explicit so a malformed request can never mean "delete everything".
 */
export async function POST(request: Request) {
  if (!isTrustedLoopbackIntentRequest(request, APP_UNINSTALL_INTENT_HEADER, APP_UNINSTALL_INTENT_VALUE)) {
    return NextResponse.json({ error: 'Uninstall must be requested from Cortex.' }, { status: 403, headers: NO_STORE });
  }
  const body = await request.json().catch(() => null) as { keepData?: unknown } | null;
  if (!body || typeof body.keepData !== 'boolean') {
    return NextResponse.json({ error: 'keepData must be true or false.' }, { status: 400, headers: NO_STORE });
  }
  try {
    return NextResponse.json(startAppUninstall({ keepData: body.keepData }), { headers: NO_STORE });
  } catch (error) {
    const status = (error as { status?: number }).status ?? 500;
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Could not start the uninstaller.' },
      { status, headers: NO_STORE },
    );
  }
}
