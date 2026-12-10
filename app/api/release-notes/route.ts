import { NextResponse } from 'next/server';
import buildVersion from '@/version.json';
import { getUpdateStatus } from '@/lib/app-updater';
import { whatsNewForBuild, writeLastSeenTag } from '@/lib/release-notes';
import { normalizeTag } from '@/lib/version-tag';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET  -> release notes the user has not seen for the running build ({releases: []} when none).
 * POST -> {tag}: the user closed the popup; remember that version so it never shows again.
 */
export async function GET() {
  return NextResponse.json(whatsNewForBuild(buildVersion.tag || '', { updateRunning: getUpdateStatus().state === 'running' }));
}

export async function POST(req: Request) {
  let tag: unknown;
  try {
    tag = (await req.json() as { tag?: unknown } | null)?.tag;
  } catch { /* handled below */ }
  // Only the running build can be acknowledged, so a stale tab cannot hide a newer popup.
  const current = normalizeTag(buildVersion.tag || '');
  if (typeof tag !== 'string' || !current || normalizeTag(tag) !== current) {
    return NextResponse.json({ error: 'Unknown release tag' }, { status: 400 });
  }
  writeLastSeenTag(current);
  return NextResponse.json({ ok: true });
}
