import { NextResponse } from 'next/server';
import { listCoworkSessions } from '@/lib/cowork';
import { getCookies } from '@/lib/claude';
import { claudeDesktopRequiredPayload } from '@/lib/claude-desktop';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const cookies = await getCookies();
    if (!cookies.lastActiveOrg) {
      return NextResponse.json(claudeDesktopRequiredPayload(), { status: 401 });
    }
  } catch (err) {
    return NextResponse.json(
      claudeDesktopRequiredPayload(err instanceof Error ? err.message : String(err)),
      { status: 401 },
    );
  }

  // Only the client-facing fields are exposed; internal paths stay server-side.
  const sessions = listCoworkSessions().map((s) => ({
    id: s.id,
    accountId: s.accountId,
    projectId: s.projectId,
    title: s.title,
    initialMessage: s.initialMessage,
    mtime: s.mtime,
  }));
  return NextResponse.json(sessions);
}
