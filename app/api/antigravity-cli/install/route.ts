import { randomUUID } from 'crypto';
import os from 'os';
import path from 'path';
import { spawn, type ChildProcess } from 'child_process';
import { NextResponse } from 'next/server';
import { agyAuthStatus } from '@/lib/antigravity-cli-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type InstallSession = {
  id: string;
  proc: ChildProcess | null;
  output: string;
  status: 'running' | 'done' | 'error';
  exitCode: number | null;
  error: string | null;
  createdAt: number;
  updatedAt: number;
};

declare global {
  var __cortexAntigravityCliInstallSessions: Map<string, InstallSession> | undefined;
}

const sessions = globalThis.__cortexAntigravityCliInstallSessions || new Map<string, InstallSession>();
globalThis.__cortexAntigravityCliInstallSessions = sessions;

const MAX_OUTPUT = 16_000;
const SESSION_TTL_MS = 20 * 60 * 1000;
const INSTALL_SH_URL = 'https://antigravity.google/cli/install.sh';
const INSTALL_PS1_URL = 'https://antigravity.google/cli/install.ps1';

function stripAnsi(text: string): string {
  return text.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '');
}

function append(session: InstallSession, chunk: string): void {
  session.output = (session.output + stripAnsi(chunk)).slice(-MAX_OUTPUT);
  session.updatedAt = Date.now();
}

async function snapshot(session: InstallSession) {
  return {
    id: session.id,
    output: session.output,
    status: session.status,
    exitCode: session.exitCode,
    error: session.error,
    auth: await agyAuthStatus(),
  };
}

function cleanup(): void {
  const now = Date.now();
  for (const [id, session] of sessions) {
    if (session.status === 'running' && now - session.updatedAt < SESSION_TTL_MS) continue;
    if (now - session.updatedAt < SESSION_TTL_MS) continue;
    session.proc?.kill();
    sessions.delete(id);
  }
}

function installCommand(): { command: string; args: string[] } {
  if (process.platform === 'win32') {
    return {
      command: 'powershell.exe',
      args: [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-Command',
        `irm ${INSTALL_PS1_URL} | iex`,
      ],
    };
  }
  return {
    command: '/bin/bash',
    args: ['-lc', `set -o pipefail; curl -fsSL ${INSTALL_SH_URL} | bash`],
  };
}

function installEnv(): NodeJS.ProcessEnv {
  const localBin = process.platform === 'win32'
    ? path.join(os.homedir(), 'AppData', 'Local', 'agy', 'bin')
    : path.join(os.homedir(), '.local', 'bin');
  return {
    ...process.env,
    FORCE_COLOR: '0',
    NO_COLOR: '1',
    PATH: `${localBin}${path.delimiter}${process.env.PATH || ''}`,
  };
}

async function startInstall(): Promise<InstallSession> {
  cleanup();
  const id = randomUUID();
  const session: InstallSession = {
    id,
    proc: null,
    output: '',
    status: 'running',
    exitCode: null,
    error: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  sessions.set(id, session);

  const existing = await agyAuthStatus();
  if (existing.installed) {
    session.status = 'done';
    append(session, 'Antigravity CLI (agy) is already installed.\n');
    return session;
  }

  const { command, args } = installCommand();
  try {
    append(session, `Installing Antigravity CLI with the official installer...\n`);
    const proc = spawn(command, args, {
      env: installEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    session.proc = proc;

    proc.stdout.on('data', (data) => append(session, data.toString()));
    proc.stderr.on('data', (data) => append(session, data.toString()));
    proc.on('error', (error) => {
      session.status = 'error';
      session.error = error.message;
      append(session, `\n${error.message}\n`);
      session.proc = null;
      session.updatedAt = Date.now();
    });
    proc.on('close', async (code) => {
      session.exitCode = code;
      const auth = await agyAuthStatus(true);
      session.status = code === 0 && auth.installed ? 'done' : 'error';
      if (session.status === 'done') {
        append(session, '\nAntigravity CLI (agy) installed successfully.\n');
      } else if (!session.error) {
        session.error = auth.error || `Antigravity CLI installer exited with code ${code}`;
      }
      session.proc = null;
      session.updatedAt = Date.now();
    });
  } catch (error) {
    session.status = 'error';
    session.error = error instanceof Error ? error.message : 'Could not start Antigravity CLI installer';
    session.proc = null;
    session.updatedAt = Date.now();
  }

  return session;
}

export async function GET(req: Request) {
  cleanup();
  const id = new URL(req.url).searchParams.get('id');
  if (!id) {
    return NextResponse.json({ error: 'Missing install session id' }, { status: 400 });
  }
  const session = sessions.get(id);
  if (!session) {
    return NextResponse.json({ error: 'Install session not found' }, { status: 404 });
  }
  return NextResponse.json(await snapshot(session));
}

export async function POST(req: Request) {
  cleanup();
  const body = await req.json().catch(() => ({}));
  const action = typeof body.action === 'string' ? body.action : 'start';

  if (action === 'start') {
    return NextResponse.json(await snapshot(await startInstall()));
  }

  const id = typeof body.id === 'string' ? body.id : '';
  const session = sessions.get(id);
  if (!session) {
    return NextResponse.json({ error: 'Install session not found' }, { status: 404 });
  }

  if (action === 'stop') {
    session.proc?.kill();
    session.status = session.status === 'running' ? 'error' : session.status;
    session.error = session.error || 'Install cancelled';
    session.updatedAt = Date.now();
    return NextResponse.json(await snapshot(session));
  }

  return NextResponse.json({ error: 'Unsupported action' }, { status: 400 });
}
