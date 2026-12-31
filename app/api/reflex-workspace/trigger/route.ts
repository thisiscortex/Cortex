import { NextResponse } from 'next/server';
import { loadSettings } from '@/lib/settings';
import { isReflexEvent, normalizeNumber, readReflexAccess, reflexLevel, workspacesFor } from '@/lib/reflex-workspace/access';
import { fireReflexEvent } from '@/lib/reflex-workspace/events';
import { askPublicReflex, publicReflexes } from '@/lib/reflex-workspace/gate';
import { ReflexWorkspaceError } from '@/lib/reflex-workspace/roles';
import { readReflexWorkspaces, type ReflexWorkspaceRecord } from '@/lib/reflex-workspace/store';
import { REFLEX_TOKEN_HEADER, isReflexToken, triggerReflexWorkspace } from '@/lib/reflex-workspace/trigger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const forbidden = () => NextResponse.json({ error: 'Not allowed.' }, { status: 403 });

/**
 * Names only: the caller never needs session ids or folders. A channel says who
 * is asking and the gate decides the level; naming no channel means public.
 */
export async function GET(req: Request) {
  if (!isReflexToken(req.headers.get(REFLEX_TOKEN_HEADER))) return forbidden();
  const query = new URL(req.url).searchParams;
  const access = readReflexAccess();
  const level = reflexLevel(query.get('channel'), query.get('from'), access);
  const enabled = loadSettings().resumeSubscriberProviders;
  const workspaces = level === 'trusted'
    ? workspacesFor(level, readReflexWorkspaces(), access)
      .filter((workspace) => enabled[workspace.provider] === true)
      .map(({ id, name }) => ({ id, name }))
    : publicReflexes().map(({ workspace, fields }) => ({ id: workspace.id, name: workspace.name, fields }));
  // `configured` lets a channel know whether Cortex has anyone to trust yet.
  return NextResponse.json(
    { level, configured: access.trustedNumbers.length > 0, workspaces },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

/** A stranger never reaches a workspace session: see lib/reflex-workspace/public-turn.ts. */
async function publicTurn(workspace: ReflexWorkspaceRecord, body: { from?: unknown; fields?: unknown }) {
  try {
    const reply = await askPublicReflex(workspace, normalizeNumber(body.from) || 'unknown', body.fields);
    return NextResponse.json({ accepted: true, name: workspace.name, reply });
  } catch (error) {
    const status = error instanceof ReflexWorkspaceError ? error.status : 500;
    return NextResponse.json({ error: error instanceof ReflexWorkspaceError ? error.message : 'Could not answer.' }, { status });
  }
}

export async function POST(req: Request) {
  if (!isReflexToken(req.headers.get(REFLEX_TOKEN_HEADER))) return forbidden();
  const body = await req.json().catch(() => ({}));
  const host = req.headers.get('host');
  const origin = host ? `http://${host}` : new URL(req.url).origin;
  // Something happened on a channel: only Reflexes connected to it are woken.
  if (body?.event !== undefined) {
    if (!isReflexEvent(body.event)) return NextResponse.json({ error: 'Unknown event.' }, { status: 400 });
    const fired = await fireReflexEvent({ event: body.event, from: body.from, name: body.name, text: body.text }, origin);
    return NextResponse.json({ accepted: true, fired }, { status: 202 });
  }
  const access = readReflexAccess();
  const level = reflexLevel(body?.channel, body?.from, access);
  const workspace = workspacesFor(level, readReflexWorkspaces(), access).find((item) => item.id === body?.workspaceId);
  // The same answer for "missing" and "not yours", so ids cannot be probed.
  if (!workspace) return NextResponse.json({ error: 'No such Reflex workspace.' }, { status: 404 });
  if (loadSettings().resumeSubscriberProviders[workspace.provider] !== true) {
    return NextResponse.json({ error: `Cortex Reflex is off for ${workspace.provider}.` }, { status: 409 });
  }
  if (level === 'public') return publicTurn(workspace, body);
  try {
    const result = await triggerReflexWorkspace({
      origin,
      workspace,
      instruction: body?.instruction,
    });
    return NextResponse.json({ accepted: true, name: workspace.name, ...result }, { status: 202 });
  } catch (error) {
    const status = error instanceof ReflexWorkspaceError ? error.status : 500;
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not trigger the Reflex.' }, { status });
  }
}
