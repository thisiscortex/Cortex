import { NextResponse } from 'next/server';
import { claudeDesktopStatus, listDesktopExtensions } from '@/lib/claude-desktop';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Local (stdio) directory servers are installed by handing off to Claude
// Desktop's native Desktop Extension installer. This reports whether Desktop is
// present and which extensions it currently has installed, so the UI can detect
// when a hand-off has completed and flip the card to "Installed".
export async function GET() {
  const status = claudeDesktopStatus();
  return NextResponse.json({
    desktopInstalled: status.installed,
    extensions: status.installed ? listDesktopExtensions() : [],
  });
}
