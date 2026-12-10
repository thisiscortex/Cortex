import { NextResponse } from 'next/server';
import { appProgramStatuses } from '@/lib/appstore/host-bridge/session';
import { anyInstalledAppHolds } from '@/lib/appstore/installed-permissions';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * API 1.12: the last status each installed app's long-running program reported
 * through `program.status`. A heartbeat older than its TTL reads as stopped.
 * `programCapable` says whether any installed app may report one at all, so
 * the renderer can stop polling until an install changes that.
 */
export async function GET() {
  return NextResponse.json(
    { programs: appProgramStatuses(), programCapable: anyInstalledAppHolds('program:status') },
    { headers: { 'cache-control': 'no-store' } },
  );
}
