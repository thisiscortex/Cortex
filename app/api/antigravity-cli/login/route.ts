import { randomUUID } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { IPty } from 'node-pty';
import { NextResponse } from 'next/server';
import { agyAuthStatus } from '@/lib/antigravity-cli-auth';
import { scrubLocalConciergeProviderEnvironment } from '@/lib/local-concierge/mcp';
import { ensureNodePtySpawnHelperExecutable, loadNodePty } from '@/lib/node-pty-runtime';
import { AGY_NO_AUTO_UPDATE_ENV, findAgyBin } from '@/lib/paths';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type LoginSession = {
  id: string;
  proc: IPty | null;
  output: string;
  rawOutput: string;
  loginUrl: string | null;
  status: 'running' | 'done' | 'error';
  exitCode: number | null;
  error: string | null;
  selectedGoogle: boolean;
  submittedCode: boolean;
  createdAt: number;
  updatedAt: number;
};

declare global {
  var __cortexAntigravityCliLoginSessions: Map<string, LoginSession> | undefined;
}

const sessions = globalThis.__cortexAntigravityCliLoginSessions || new Map<string, LoginSession>();
globalThis.__cortexAntigravityCliLoginSessions = sessions;
const MAX_OUTPUT = 16000;
const SESSION_TTL_MS = 20 * 60 * 1000;

function stripTerminalControls(text: string): string {
  return text
    .replace(/\x1b\][\s\S]*?(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\r/g, '');
}

function trimTrailingPunctuation(url: string): string {
  return url.replace(/[.,)]+$/, '');
}

function extractUrl(text: string): string | null {
  const google = text.match(/https:\/\/accounts\.google\.com\/o\/oauth2\/auth\?[^\s\x07\x1b]+/);
  if (google) return trimTrailingPunctuation(google[0]);
  const any = text.match(/https?:\/\/[^\s<>"')\x07\x1b]+/);
  return any ? trimTrailingPunctuation(any[0]) : null;
}

function append(session: LoginSession, chunk: string): void {
  session.rawOutput = (session.rawOutput + chunk).slice(-MAX_OUTPUT);
  session.loginUrl = session.loginUrl || extractUrl(session.rawOutput);
  session.output = (session.output + stripTerminalControls(chunk)).slice(-MAX_OUTPUT);
  session.updatedAt = Date.now();

  if (!session.selectedGoogle && /Select login method/i.test(session.output)) {
    session.selectedGoogle = true;
    session.proc?.write('\r');
  }
}

async function snapshot(session: LoginSession) {
  await completeIfLoggedIn(session);
  return {
    id: session.id,
    output: session.output,
    loginUrl: session.loginUrl,
    status: session.status,
    exitCode: session.exitCode,
    error: session.error,
  };
}

async function completeIfLoggedIn(session: LoginSession): Promise<void> {
  if (session.status !== 'running') return;
  if (!session.submittedCode) return;
  const auth = await agyAuthStatus(true);
  if (!auth.loggedIn) return;
  session.status = 'done';
  session.exitCode = 0;
  session.error = null;
  append(session, '\nAntigravity CLI sign-in completed.\n');
  try {
    session.proc?.kill();
  } catch {
    // Already gone.
  }
  session.proc = null;
  session.updatedAt = Date.now();
}

function cleanup(): void {
  const now = Date.now();
  for (const [id, session] of sessions) {
    if (session.status === 'running' && now - session.updatedAt < SESSION_TTL_MS) continue;
    if (now - session.updatedAt < SESSION_TTL_MS) continue;
    try {
      session.proc?.kill();
    } catch {
      // Already gone.
    }
    sessions.delete(id);
  }
}

async function startLogin(): Promise<LoginSession> {
  cleanup();

  const id = randomUUID();
  const session: LoginSession = {
    id,
    proc: null,
    output: '',
    rawOutput: '',
    loginUrl: null,
    status: 'running',
    exitCode: null,
    error: null,
    selectedGoogle: false,
    submittedCode: false,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  sessions.set(id, session);

  try {
    const auth = await agyAuthStatus();
    if (!auth.installed) {
      session.status = 'error';
      session.error = auth.error || 'Antigravity CLI (agy) is not installed.';
      session.proc = null;
      session.updatedAt = Date.now();
      return session;
    }

    ensureNodePtySpawnHelperExecutable();
    const pty = loadNodePty();
    const cwd = path.join(os.homedir(), 'cortex-antigravity');
    fs.mkdirSync(cwd, { recursive: true });
    const proc = pty.spawn(findAgyBin(), [], {
      name: 'xterm-256color',
      cols: 120,
      rows: 32,
      cwd,
      env: scrubLocalConciergeProviderEnvironment({
        ...process.env,
        ...AGY_NO_AUTO_UPDATE_ENV,
        FORCE_COLOR: '0',
        NO_COLOR: '1',
        BROWSER: process.platform === 'win32' ? 'cmd /c exit 0' : '/usr/bin/true',
      }),
    });
    session.proc = proc;

    proc.onData((data) => append(session, data));
    proc.onExit(async ({ exitCode }) => {
      if (session.status === 'done') {
        session.proc = null;
        session.updatedAt = Date.now();
        return;
      }
      session.exitCode = exitCode;
      const auth = await agyAuthStatus(true);
      session.status = exitCode === 0 && auth.loggedIn ? 'done' : 'error';
      if (session.status === 'error' && !session.error) {
        session.error = auth.error || `agy exited with code ${exitCode}`;
      }
      session.proc = null;
      session.updatedAt = Date.now();
    });
  } catch (error) {
    session.status = 'error';
    session.error = error instanceof Error ? error.message : 'Could not start Antigravity login';
    session.proc = null;
    session.updatedAt = Date.now();
  }

  return session;
}

export async function GET(req: Request) {
  cleanup();
  const id = new URL(req.url).searchParams.get('id');
  if (!id) {
    return NextResponse.json({ error: 'Missing login session id' }, { status: 400 });
  }
  const session = sessions.get(id);
  if (!session) {
    return NextResponse.json({ error: 'Login session not found' }, { status: 404 });
  }
  return NextResponse.json(await snapshot(session));
}

export async function POST(req: Request) {
  cleanup();
  const body = await req.json().catch(() => ({}));
  const action = typeof body.action === 'string' ? body.action : 'start';

  if (action === 'start') {
    return NextResponse.json(await snapshot(await startLogin()));
  }

  const id = typeof body.id === 'string' ? body.id : '';
  const session = sessions.get(id);
  if (!session) {
    return NextResponse.json({ error: 'Login session not found' }, { status: 404 });
  }

  if (action === 'input') {
    const input = typeof body.input === 'string' ? body.input.trim() : '';
    if (!input) {
      return NextResponse.json({ error: 'Input is required' }, { status: 400 });
    }
    if (!session.proc || session.status !== 'running') {
      return NextResponse.json({ error: 'Login session is not running' }, { status: 409 });
    }
    if (!session.submittedCode) {
      session.submittedCode = true;
      session.proc.write(`${input}\r`);
      session.updatedAt = Date.now();
    }
    return NextResponse.json(await snapshot(session));
  }

  if (action === 'stop') {
    try {
      session.proc?.kill();
    } catch {
      // Already gone.
    }
    session.status = session.status === 'running' ? 'error' : session.status;
    session.error = session.error || 'Login cancelled';
    session.updatedAt = Date.now();
    return NextResponse.json(await snapshot(session));
  }

  return NextResponse.json({ error: 'Unsupported action' }, { status: 400 });
}
