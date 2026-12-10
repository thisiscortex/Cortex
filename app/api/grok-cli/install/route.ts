import { randomUUID } from 'crypto';
import os from 'os';
import path from 'path';
import { spawn, type ChildProcess } from 'child_process';
import { NextResponse } from 'next/server';
import { grokAuthStatus } from '@/lib/grok-cli-auth';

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
  var __cortexGrokCliInstallSessions: Map<string, InstallSession> | undefined;
}

const sessions = globalThis.__cortexGrokCliInstallSessions || new Map<string, InstallSession>();
globalThis.__cortexGrokCliInstallSessions = sessions;
const MAX_OUTPUT = 16_000;
const SESSION_TTL_MS = 20 * 60 * 1000;

function append(session: InstallSession, chunk: string): void {
  session.output = (session.output + chunk.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')).slice(-MAX_OUTPUT);
  session.updatedAt = Date.now();
}

async function snapshot(session: InstallSession) {
  return { ...session, proc: undefined, auth: await grokAuthStatus(session.status !== 'running') };
}

function cleanup(): void {
  const now = Date.now();
  for (const [id, session] of sessions) {
    if (now - session.updatedAt < SESSION_TTL_MS) continue;
    session.proc?.kill();
    sessions.delete(id);
  }
}

function installCommand(): { command: string; args: string[] } {
  if (process.platform === 'win32') {
    return {
      command: 'powershell.exe',
      args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', 'irm https://x.ai/cli/install.ps1 | iex'],
    };
  }
  return {
    command: '/bin/bash',
    args: ['-lc', 'set -o pipefail; curl -fsSL https://x.ai/cli/install.sh | bash'],
  };
}

async function startInstall(): Promise<InstallSession> {
  cleanup();
  const session: InstallSession = {
    id: randomUUID(), proc: null, output: '', status: 'running', exitCode: null, error: null, updatedAt: Date.now(),
  };
  sessions.set(session.id, session);
  const existing = await grokAuthStatus();
  if (existing.installed) {
    session.status = 'done';
    append(session, 'Grok Build CLI is already installed.\n');
    return session;
  }

  const { command, args } = installCommand();
  try {
    append(session, 'Installing Grok Build with the official xAI installer…\n');
    const grokBin = path.join(os.homedir(), '.grok', 'bin');
    const proc = spawn(command, args, {
      env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0', PATH: `${grokBin}${path.delimiter}${process.env.PATH || ''}` },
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
      session.exitCode = code;
      const auth = await grokAuthStatus(true);
      session.status = code === 0 && auth.installed ? 'done' : 'error';
      if (session.status === 'done') append(session, '\nGrok Build CLI installed successfully.\n');
      else session.error ||= auth.error || `Grok installer exited with code ${code}`;
      session.proc = null; session.updatedAt = Date.now();
    });
  } catch (error) {
    session.status = 'error'; session.error = error instanceof Error ? error.message : 'Could not start Grok installer';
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
    session.proc?.kill(); session.status = 'error'; session.error ||= 'Install cancelled'; session.updatedAt = Date.now();
    return NextResponse.json(await snapshot(session));
  }
  return NextResponse.json({ error: 'Unsupported action' }, { status: 400 });
}
