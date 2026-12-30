import fs from 'node:fs';
import path from 'node:path';
import { NextResponse } from 'next/server';
import { createReflexWorkspace } from '@/lib/reflex-workspace/create';
import { ReflexWorkspaceError } from '@/lib/reflex-workspace/roles';
import { readReflexWorkspaces, reflexRoleEntries } from '@/lib/reflex-workspace/store';
import { publishReflexEndpoint } from '@/lib/reflex-workspace/trigger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Workspaces plus the flat role list the sidebar uses to draw each session's icon. */
export async function GET(req: Request) {
  const workspaces = readReflexWorkspaces();
  // Tells other local apps (CallBot) where to trigger; never fails the sidebar.
  const host = req.headers.get('host');
  if (workspaces.length && host) {
    try { publishReflexEndpoint(`http://${host}`); } catch (error) {
      console.warn('[reflex-workspace] could not publish the trigger endpoint', error instanceof Error ? error.message : String(error));
    }
  }
  return NextResponse.json({ workspaces, roles: reflexRoleEntries(workspaces) }, { headers: { 'Cache-Control': 'no-store' } });
}

/** The folder the user picked: required, an existing absolute directory. There is no default. */
function chosenFolder(value: unknown): string {
  if (value === undefined || value === null || value === '') {
    throw new ReflexWorkspaceError('Choose a folder for the workspace.', 400, 'reflex_folder_required');
  }
  if (typeof value !== 'string' || value.length > 4096 || /\0/.test(value) || !path.isAbsolute(value)) {
    throw new ReflexWorkspaceError('Choose an absolute folder path.');
  }
  try {
    const real = fs.realpathSync(value);
    if (!fs.statSync(real).isDirectory()) throw new Error('not a directory');
    return real;
  } catch {
    throw new ReflexWorkspaceError('That folder does not exist.');
  }
}

function sameOrigin(req: Request): boolean {
  const origin = req.headers.get('origin');
  if (!origin) return true;
  try { return new URL(origin).host === req.headers.get('host'); } catch { return false; }
}

export async function POST(req: Request) {
  if (!sameOrigin(req)) {
    return NextResponse.json({ error: 'Cross-origin requests are not allowed.' }, { status: 403 });
  }
  // The loopback calls go back to the host the browser used, not to the bind address.
  const host = req.headers.get('host');
  const origin = host ? `http://${host}` : new URL(req.url).origin;
  try {
    const body = await req.json().catch(() => ({}));
    const workspace = await createReflexWorkspace({ origin, provider: body?.provider, name: body?.name, baseDir: chosenFolder(body?.folder) });
    return NextResponse.json({ workspace }, { status: 201 });
  } catch (error) {
    if (error instanceof ReflexWorkspaceError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not create the workspace.' }, { status: 500 });
  }
}
