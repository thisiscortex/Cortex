import { randomUUID } from 'crypto';
import { spawn, type ChildProcess } from 'child_process';
import { NextResponse } from 'next/server';
import { grokAuthStatus } from '@/lib/grok-cli-auth';
import { scrubLocalConciergeProviderEnvironment } from '@/lib/local-concierge/mcp';
import { findGrokBin } from '@/lib/paths';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type LoginSession = {
  id: string;
  proc: ChildProcess | null;
  output: string;
  loginUrl: string | null;
  userCode: string | null;
  status: 'running' | 'done' | 'error';
  exitCode: number | null;
  error: string | null;
  updatedAt: number;
};

declare global {
  var __cortexGrokCliLoginSessions: Map<string, LoginSession> | undefined;
}

const sessions = globalThis.__cortexGrokCliLoginSessions || new Map<string, LoginSession>();
globalThis.__cortexGrokCliLoginSessions = sessions;
const MAX_OUTPUT = 16_000;
const SESSION_TTL_MS = 20 * 60 * 1000;

function stripControls(text: string): string {
  return text.replace(/\x1b\][\s\S]*?(?:\x07|\x1b\\)/g, '').replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').replace(/\r/g, '');
}

function append(session: LoginSession, chunk: string): void {
  session.output = (session.output + stripControls(chunk)).slice(-MAX_OUTPUT);
  session.loginUrl ||= session.output.match(/https?:\/\/[^\s<>"')\x07\x1b]+/)?.[0]?.replace(/[.,)]+$/, '') || null;
  session.userCode ||= session.output.match(/\bcode(?:\s+is)?\s*[: ]+\s*([A-Z0-9]{4,}(?:-[A-Z0-9]{4,})*)\b/i)?.[1] || null;
  session.updatedAt = Date.now();
}

async function completeIfLoggedIn(session: LoginSession): Promise<void> {
  if (session.status !== 'running') return;
  const auth = await grokAuthStatus(true);
  if (!auth.loggedIn) return;
  session.status = 'done'; session.exitCode = 0; session.error = null;
  append(session, '\nGrok Build sign-in completed.\n');
  session.proc?.kill(); session.proc = null;
}

async function snapshot(session: LoginSession) {
  await completeIfLoggedIn(session);
  return { ...session, proc: undefined };
}

function cleanup(): void {
  const now = Date.now();
  for (const [id, session] of sessions) {
    if (now - session.updatedAt < SESSION_TTL_MS) continue;
    session.proc?.kill(); sessions.delete(id);
  }
}

async function startLogin(): Promise<LoginSession> {
  cleanup();
  const session: LoginSession = {
    id: randomUUID(), proc: null, output: '', loginUrl: null, userCode: null,
    status: 'running', exitCode: null, error: null, updatedAt: Date.now(),
  };
  sessions.set(session.id, session);
  const auth = await grokAuthStatus();
  if (!auth.installed) {
    session.status = 'error'; session.error = auth.error || 'Grok Build CLI is not installed.';
    return session;
  }
  if (auth.loggedIn) {
    session.status = 'done'; append(session, 'Grok Build is already signed in.\n');
    return session;
  }

  try {
    const proc = spawn(findGrokBin(), ['login', '--device-auth'], {
      env: scrubLocalConciergeProviderEnvironment({ ...process.env, GROK_DISABLE_AUTOUPDATER: '1', NO_COLOR: '1', FORCE_COLOR: '0' }),
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    session.proc = proc;
    proc.stdout?.on('data', (data) => append(session, data.toString()));
    proc.stderr?.on('data', (data) => append(session, data.toString()));
    proc.on('error', (error) => {
      session.status = 'error'; session.error = error.message; session.proc = null; append(session, `\n${error.message}\n`);
    });
    proc.on('close', async (code) => {
      if (session.status === 'done') return;
      session.exitCode = code;
      const next = await grokAuthStatus(true);
      session.status = code === 0 && next.loggedIn ? 'done' : 'error';
      if (session.status === 'error') session.error ||= next.error || `grok login exited with code ${code}`;
      session.proc = null; session.updatedAt = Date.now();
    });
  } catch (error) {
    session.status = 'error'; session.error = error instanceof Error ? error.message : 'Could not start Grok login';
  }
  return session;
}

export async function GET(req: Request) {
  cleanup();
  const id = new URL(req.url).searchParams.get('id');
  if (!id) return NextResponse.json({ error: 'Missing login session id' }, { status: 400 });
  const session = sessions.get(id);
  if (!session) return NextResponse.json({ error: 'Login session not found' }, { status: 404 });
  return NextResponse.json(await snapshot(session));
}

export async function POST(req: Request) {
  cleanup();
  const body = await req.json().catch(() => ({}));
  if ((body.action || 'start') === 'start') return NextResponse.json(await snapshot(await startLogin()));
  const session = sessions.get(typeof body.id === 'string' ? body.id : '');
  if (!session) return NextResponse.json({ error: 'Login session not found' }, { status: 404 });
  if (body.action === 'stop') {
    session.proc?.kill(); session.status = 'error'; session.error ||= 'Login cancelled'; session.updatedAt = Date.now();
    return NextResponse.json(await snapshot(session));
  }
  return NextResponse.json({ error: 'Unsupported action' }, { status: 400 });
}
