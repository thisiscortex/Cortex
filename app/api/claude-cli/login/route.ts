import { randomUUID } from 'crypto';
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import { appendFileSync, mkdirSync, renameSync, statSync, unlinkSync } from 'fs';
import path from 'path';
import { stripVTControlCharacters } from 'node:util';
import { NextResponse } from 'next/server';
import { scrubLocalConciergeProviderEnvironment } from '@/lib/local-concierge/mcp';
import { CLAUDE_NO_AUTO_UPDATE_ENV, findClaudeBin, STATE_DIR } from '@/lib/paths';
import { resolveClaudeCliLoginBrowserMode, type ClaudeCliLoginBrowserMode } from '@/lib/claude-cli-login-browser';
import { releaseAllHeldClaudeSessions } from '@/lib/engines/claude-held-sessions';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type LoginSession = {
  id: string;
  proc: ChildProcessWithoutNullStreams | null;
  rawOutput: string;
  loginUrl: string | null;
  browserMode: ClaudeCliLoginBrowserMode;
  status: 'running' | 'done' | 'error';
  exitCode: number | null;
  error: string | null;
  createdAt: number;
  updatedAt: number;
};

declare global {
  var __cortexClaudeCliLoginSessions: Map<string, LoginSession> | undefined;
}

const sessions = globalThis.__cortexClaudeCliLoginSessions || new Map<string, LoginSession>();
globalThis.__cortexClaudeCliLoginSessions = sessions;
const MAX_OUTPUT = 12000;
const SESSION_TTL_MS = 20 * 60 * 1000;
const LOGIN_LOG_PATH = path.join(STATE_DIR, 'claude-cli-login.log');
const LOGIN_LOG_MAX_BYTES = 512 * 1024;
let browserModePromise: Promise<ClaudeCliLoginBrowserMode> | undefined;

function writeLoginLog(event: string, details: Record<string, unknown> = {}): void {
  try {
    mkdirSync(STATE_DIR, { recursive: true });
    const logSize = statSync(LOGIN_LOG_PATH, { throwIfNoEntry: false })?.size || 0;
    if (logSize >= LOGIN_LOG_MAX_BYTES) {
      const previous = `${LOGIN_LOG_PATH}.1`;
      try { unlinkSync(previous); } catch { /* No previous rotation. */ }
      renameSync(LOGIN_LOG_PATH, previous);
    }
    appendFileSync(LOGIN_LOG_PATH, `${JSON.stringify({
      timestamp: new Date().toISOString(),
      source: 'claude-cli',
      event,
      ...details,
    })}\n`, { encoding: 'utf8', mode: 0o600 });
  } catch {
    // Diagnostics must never prevent login.
  }
}

function append(session: LoginSession, chunk: string): void {
  session.rawOutput = (session.rawOutput + chunk).slice(-MAX_OUTPUT);
  const previousLoginUrl = session.loginUrl;
  session.loginUrl = session.loginUrl || extractUrl(session.rawOutput);
  if (!previousLoginUrl && session.loginUrl) {
    writeLoginLog('authorization_url_detected', { sessionId: session.id });
  }
  session.updatedAt = Date.now();
}

function extractUrl(text: string): string | null {
  // OSC 8 prints the link target, BEL or ST, then the visible URL again.
  // Require a delimiter so a pipe chunk ending mid-URL can't latch a partial link.
  const match = text.match(/https?:\/\/[^\s\x00-\x1f\x7f-\x9f<>"')]+(?=[\s\x07\x1b\x9c<>"')])/);
  return match ? match[0] : null;
}

function snapshot(session: LoginSession) {
  return {
    id: session.id,
    output: stripVTControlCharacters(session.rawOutput),
    loginUrl: session.loginUrl,
    browserMode: session.browserMode || 'internal',
    status: session.status,
    exitCode: session.exitCode,
    error: session.error,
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

async function startLogin(): Promise<LoginSession> {
  cleanup();
  const browserMode = await (browserModePromise ??= resolveClaudeCliLoginBrowserMode());
  const id = randomUUID();
  const session: LoginSession = {
    id,
    proc: null,
    rawOutput: '',
    loginUrl: null,
    browserMode,
    status: 'running',
    exitCode: null,
    error: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  sessions.set(id, session);

  // A held CLI belongs to the account that was signed in when it started.
  void releaseAllHeldClaudeSessions('login');
  const proc = spawn(findClaudeBin(), ['auth', 'login'], {
    env: scrubLocalConciergeProviderEnvironment({
      ...process.env,
      ...CLAUDE_NO_AUTO_UPDATE_ENV,
      FORCE_COLOR: '0',
      NO_COLOR: '1',
      // The renderer opens the printed URL in the selected browser. Suppress
      // the CLI opener on every platform to avoid duplicate launches.
      BROWSER: process.platform === 'win32' ? 'cmd /c exit 0' : '/usr/bin/true',
    }),
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  session.proc = proc;
  writeLoginLog('login_started', { sessionId: id, pid: proc.pid, browserMode });

  proc.stdout.on('data', (data) => append(session, data.toString()));
  proc.stderr.on('data', (data) => append(session, data.toString()));
  proc.on('error', (error) => {
    session.status = 'error';
    session.error = error.message;
    writeLoginLog('login_process_error', { sessionId: id, error: error.message });
    append(session, `\n${error.message}\n`);
  });
  proc.on('close', (code) => {
    session.exitCode = code;
    session.status = code === 0 ? 'done' : 'error';
    if (code === 0) void releaseAllHeldClaudeSessions('login');
    if (code !== 0 && !session.error) session.error = `claude auth login exited with code ${code}`;
    session.proc = null;
    session.updatedAt = Date.now();
    writeLoginLog('login_process_closed', { sessionId: id, exitCode: code, status: session.status });
  });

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
  return NextResponse.json(snapshot(session));
}

export async function POST(req: Request) {
  cleanup();
  const body = await req.json().catch(() => ({}));
  const action = typeof body.action === 'string' ? body.action : 'start';

  if (action === 'start') {
    return NextResponse.json(snapshot(await startLogin()));
  }

  const id = typeof body.id === 'string' ? body.id : '';
  const session = sessions.get(id);
  if (!session) {
    return NextResponse.json({ error: 'Login session not found' }, { status: 404 });
  }

  if (action === 'input') {
    const input = typeof body.input === 'string' ? body.input : '';
    if (!input.trim()) {
      return NextResponse.json({ error: 'Input is required' }, { status: 400 });
    }
    if (!session.proc || session.status !== 'running') {
      return NextResponse.json({ error: 'Login session is not running' }, { status: 409 });
    }
    session.proc.stdin.write(`${input}\n`);
    session.updatedAt = Date.now();
    writeLoginLog('authorization_code_submitted', { sessionId: id, codeLength: input.trim().length });
    return NextResponse.json(snapshot(session));
  }

  if (action === 'stop') {
    const reason = body.reason === 'popup_unhealthy' || body.reason === 'popup_closed_without_code'
      ? body.reason
      : 'user_or_app_request';
    writeLoginLog('login_cancelled', { sessionId: id, previousStatus: session.status, reason });
    session.proc?.kill();
    session.status = session.status === 'running' ? 'error' : session.status;
    session.error = session.error || 'Login cancelled';
    session.updatedAt = Date.now();
    return NextResponse.json(snapshot(session));
  }

  return NextResponse.json({ error: 'Unsupported action' }, { status: 400 });
}
