import { randomUUID } from 'crypto';
import { spawn, type ChildProcess } from 'child_process';
import { NextResponse } from 'next/server';
import { kimiAuthStatus } from '@/lib/kimi-cli-auth';
import { kimiCliInstallCommand } from '@/lib/kimi-cli-installer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type InstallSession = {
  id: string;
  proc: ChildProcess | null;
  output: string;
  status: 'running' | 'done' | 'error';
  exitCode: number | null;
  error: string | null;
  updatedAt: number;
};

declare global {
  var __cortexKimiCliInstallSessions: Map<string, InstallSession> | undefined;
}

const sessions = globalThis.__cortexKimiCliInstallSessions || new Map<string, InstallSession>();
globalThis.__cortexKimiCliInstallSessions = sessions;
const MAX_OUTPUT = 16_000;
const SESSION_TTL_MS = 20 * 60 * 1000;

function append(session: InstallSession, chunk: string): void {
  session.output = (session.output + chunk.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')).slice(-MAX_OUTPUT);
  session.updatedAt = Date.now();
}

async function snapshot(session: InstallSession) {
  return { ...session, proc: undefined, auth: await kimiAuthStatus(session.status !== 'running') };
}

function cleanup(): void {
  const now = Date.now();
  for (const [id, session] of sessions) {
    if (now - session.updatedAt < SESSION_TTL_MS) continue;
    session.proc?.kill();
    sessions.delete(id);
  }
}

async function startInstall(): Promise<InstallSession> {
  cleanup();
  const session: InstallSession = {
    id: randomUUID(), proc: null, output: '', status: 'running', exitCode: null, error: null, updatedAt: Date.now(),
  };
  sessions.set(session.id, session);
  const existing = await kimiAuthStatus();
  if (existing.installed) {
    session.status = 'done';
    append(session, 'Kimi Code CLI is already installed.\n');
    return session;
  }

  const { command, args } = kimiCliInstallCommand();
  try {
    append(session, 'Installing Kimi Code CLI with the official bootstrap installer…\n');
    const proc = spawn(command, args, {
      env: { ...process.env, KIMI_CLI_NO_AUTO_UPDATE: '1', NO_COLOR: '1', FORCE_COLOR: '0' },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    session.proc = proc;
    proc.stdout?.on('data', (data) => append(session, data.toString()));
    proc.stderr?.on('data', (data) => append(session, data.toString()));
    proc.on('error', (error) => {
      session.status = 'error';
      session.error = error.message;
      session.proc = null;
      append(session, `\n${error.message}\n`);
    });
    proc.on('close', async (code) => {
      session.exitCode = code;
      const auth = await kimiAuthStatus(true);
      session.status = code === 0 && auth.installed ? 'done' : 'error';
      if (session.status === 'done') append(session, '\nKimi Code CLI installed successfully.\n');
      else session.error ||= auth.error || `Kimi installer exited with code ${code}`;
      session.proc = null;
      session.updatedAt = Date.now();
    });
  } catch (error) {
    session.status = 'error';
    session.error = error instanceof Error ? error.message : 'Could not start the Kimi installer';
  }
  return session;
}

export async function GET(req: Request) {
  cleanup();
  const id = new URL(req.url).searchParams.get('id');
  if (!id) return NextResponse.json({ error: 'Missing install session id' }, { status: 400 });
  const session = sessions.get(id);
  if (!session) return NextResponse.json({ error: 'Install session not found' }, { status: 404 });
  return NextResponse.json(await snapshot(session));
}

export async function POST(req: Request) {
  cleanup();
  const body = await req.json().catch(() => ({}));
  if ((body.action || 'start') === 'start') return NextResponse.json(await snapshot(await startInstall()));
  const session = sessions.get(typeof body.id === 'string' ? body.id : '');
  if (!session) return NextResponse.json({ error: 'Install session not found' }, { status: 404 });
  if (body.action === 'stop') {
    session.proc?.kill();
    session.status = 'error';
    session.error ||= 'Install cancelled';
    session.updatedAt = Date.now();
    return NextResponse.json(await snapshot(session));
  }
  return NextResponse.json({ error: 'Unsupported action' }, { status: 400 });
}
