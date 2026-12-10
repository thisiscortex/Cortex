import { NextResponse } from 'next/server';
import { claudeDesktopStatus } from '@/lib/claude-desktop';
import { getCookies } from '@/lib/claude';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const status = claudeDesktopStatus();

  try {
    const cookies = await getCookies();
    return NextResponse.json({
      ...status,
      hasCookies: !!cookies.lastActiveOrg,
      loggedIn: !!cookies.lastActiveOrg,
    });
  } catch (err) {
    return NextResponse.json({
      ...status,
      hasCookies: false,
      loggedIn: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}
