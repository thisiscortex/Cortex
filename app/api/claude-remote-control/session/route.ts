import { NextResponse } from 'next/server';
import {
  answerSessionRemoteControl,
  getSessionRemoteControl,
  startSessionRemoteControl,
  stopSessionRemoteControl,
} from '@/lib/claude-remote-control/session-manager';
import { findClaudeSessionOwner } from '@/lib/claude-remote-control/session-owner';
import { getEngine } from '@/lib/engines';
import { resolveSessionDirectory } from '@/lib/engines/session-directory';
import { hasActiveTurnForSession } from '@/lib/turn-control-registry';
import { chatLockForTarget, readChatLockConversation } from '@/lib/chat-lock/service';
import { releaseHeldClaudeSession } from '@/lib/engines/claude-held-sessions';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Claude session ids are UUIDs; slugs are Claude project directory names.
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG = /^[A-Za-z0-9._-]{1,255}$/;

function readIds(source: { slug?: unknown; sessionId?: unknown }): { slug: string; sessionId: string } | null {
  const slug = typeof source.slug === 'string' ? source.slug : '';
  const sessionId = typeof source.sessionId === 'string' ? source.sessionId : '';
  return SLUG.test(slug) && SESSION_ID.test(sessionId) ? { slug, sessionId } : null;
}

function chatLockGate(ids: { slug: string; sessionId: string }): NextResponse | null {
  try {
    if (chatLockForTarget({ provider: 'claude', ...ids })) readChatLockConversation({ provider: 'claude', ...ids });
    return null;
  } catch (error) {
    const status = typeof (error as { status?: unknown })?.status === 'number' ? (error as { status: number }).status : 503;
    return NextResponse.json({ error: error instanceof Error ? error.message : 'This conversation is locked.' }, { status });
  }
}

/**
 * Why the session cannot be resumed with Remote Control right now, or null.
 * One process owns a session at a time: a second `claude --resume` beside a
 * running Cortex turn, Claude Desktop, a terminal `claude` or a session the
 * folder server spawned would interleave two writers in one transcript.
 */
function ownerConflict(sessionId: string): string | null {
  if (hasActiveTurnForSession('claude', sessionId)) {
    return 'Cortex is running a turn in this session. Turn on Remote Control after it finishes.';
  }
  const owner = findClaudeSessionOwner(sessionId);
  if (!owner) return null;
  const where = owner.entrypoint === 'claude-desktop' ? 'Claude Desktop' : `another Claude Code process (pid ${owner.pid})`;
  return `This session is open in ${where}. Close it there before turning on Remote Control here.`;
}

function sessionCwd(slug: string, sessionId: string): string | null {
  const directory = resolveSessionDirectory('claude', slug, sessionId);
  if (directory.supported) return directory.cwd;
  return getEngine('claude').getProjectDirectory?.(slug) ?? null;
}

/** GET ?slug=&sessionId= — Remote Control status of one Claude session. */
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const ids = readIds({ slug: params.get('slug'), sessionId: params.get('sessionId') });
  if (!ids) return NextResponse.json({ error: 'A Claude slug and sessionId are required' }, { status: 400 });
  const locked = chatLockGate(ids); if (locked) return locked;
  return NextResponse.json(getSessionRemoteControl(ids.sessionId));
}

/**
 * POST { slug, sessionId, action } with action:
 *  - `start` (optional `title`, shown on claude.ai) — resume the session with Remote Control;
 *  - `stop`;
 *  - `answer` with `yes: boolean` — answer the CLI's open yes/no question.
 */
export async function POST(req: Request) {
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  const ids = body ? readIds(body) : null;
  if (!ids) return NextResponse.json({ error: 'A Claude slug and sessionId are required' }, { status: 400 });
  const locked = chatLockGate(ids); if (locked) return locked;
  const action = typeof body?.action === 'string' ? body.action : '';

  if (action === 'start') {
    // Already ours (running or stopping): its own CLI is listed as an owner.
    const current = getSessionRemoteControl(ids.sessionId);
    if (current.phase !== 'off' && current.phase !== 'error') return NextResponse.json(current);
    // A held CLI is Cortex's own idle process, not a conflict: it gives the session up.
    await releaseHeldClaudeSession(ids.sessionId, 'remote_control');
    const conflict = ownerConflict(ids.sessionId);
    if (conflict) return NextResponse.json({ error: conflict, code: 'session_owned_elsewhere' }, { status: 409 });
    const cwd = sessionCwd(ids.slug, ids.sessionId);
    if (!cwd) return NextResponse.json({ error: 'Cannot resolve this session’s folder' }, { status: 404 });
    const title = typeof body?.title === 'string' ? body.title : '';
    return NextResponse.json(startSessionRemoteControl({ sessionId: ids.sessionId, cwd, name: title }));
  }
  if (action === 'stop') return NextResponse.json(stopSessionRemoteControl(ids.sessionId));
  if (action === 'answer') {
    if (typeof body?.yes !== 'boolean') return NextResponse.json({ error: 'yes must be a boolean' }, { status: 400 });
    if (!answerSessionRemoteControl(ids.sessionId, body.yes)) {
      return NextResponse.json({ error: 'No question is waiting for an answer' }, { status: 409 });
    }
    return NextResponse.json(getSessionRemoteControl(ids.sessionId));
  }
  return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
}
