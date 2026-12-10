import { NextResponse } from 'next/server';
import { exactObject, isMcpRequest, isUserInterfaceRequest, jsonBody, withBuilder } from '@/lib/builder/guard';
import { readAppBranding, updateAppBranding } from '@/lib/builder/app-branding';
import { developWorkspaceState } from '@/lib/builder/workspace';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

export async function GET() {
  return withBuilder(async () => ({ branding: readAppBranding() }));
}

// Rewrites files in the user's source, so only the release studio (a click) or
// the Builder agent may call it — never another page on this origin's port.
export async function POST(req: Request) {
  if (!isUserInterfaceRequest(req) && !isMcpRequest(req)) {
    return NextResponse.json({ error: 'Changing the app name and logo needs the release studio', code: 'BRANDING_REQUIRES_STUDIO' }, { status: 403 });
  }
  return withBuilder(async () => {
    // A file path is only accepted from the Builder agent; the studio sends the
    // image it read itself, so a page can never make the server read a path.
    const allowed = isMcpRequest(req) ? ['name', 'logo', 'logoPath'] : ['name', 'logo'];
    const body = exactObject<{ name?: unknown; logo?: unknown; logoPath?: unknown }>(await jsonBody(req), allowed);
    const result = await updateAppBranding(body);
    return { ...result, workspace: await developWorkspaceState() };
  });
}
