import { NextResponse } from 'next/server';
import { listInstalledFilePreviewHandlers } from '@/lib/file-preview/discovery';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Which document types an installed app can display.
 *
 * The transcript polls this to decide whether a path gets an Open preview chip,
 * so it must stay cheap and must never fail the render: no network, no service
 * start, just install state on disk.
 *
 * Deliberately NOT behind `guard()` — same reasoning as
 * `app/api/appstore/apps/[id]/update/route.ts`. The guard resolves a package,
 * which can reach the registry, and this answer is read on every transcript
 * paint. It also reveals nothing an installed-apps listing does not already:
 * app ids, their titles, and the extensions they claim. Opening a document is
 * the privileged step, and that one IS guarded.
 */
export async function GET() {
  return NextResponse.json(
    { handlers: listInstalledFilePreviewHandlers() },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
