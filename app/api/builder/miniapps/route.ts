import { NextResponse } from 'next/server';
import { exactObject, isUserInterfaceRequest, jsonBody, withBuilder } from '@/lib/builder/guard';
import { adoptMiniApp, createMiniApp, listMiniAppSources, parseMiniAppCreateInput } from '@/lib/builder/mini-apps';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return withBuilder(async () => ({ sources: listMiniAppSources() }));
}

// Creates a folder in the user's Documents, so only a click in the Mini app
// studio may call it, never another page on this origin's port. The studio
// then opens a Cortex chat in that folder with the returned prompt.
export async function POST(req: Request) {
  if (!isUserInterfaceRequest(req)) {
    return NextResponse.json({ error: 'Creating a mini app needs the Builder studio', code: 'MINI_APP_REQUIRES_STUDIO' }, { status: 403 });
  }
  return withBuilder(async () => {
    const body = exactObject<{ action?: unknown; path?: unknown; origin?: unknown; template?: unknown; idea?: unknown }>(await jsonBody(req), ['action', 'path', 'origin', 'template', 'idea']);
    if (body.action === 'adopt') return adoptMiniApp(body.path, body.origin);
    return createMiniApp(parseMiniAppCreateInput(body));
  });
}
