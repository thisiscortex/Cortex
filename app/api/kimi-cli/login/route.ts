import { randomUUID } from 'crypto';
import { spawn, type ChildProcess } from 'child_process';
import { NextResponse } from 'next/server';
import {
  KIMI_CLI_LOGIN_REQUIRED_MESSAGE,
  KIMI_CLI_PURCHASE_REQUIRED_MESSAGE,
  kimiAuthStatus,
} from '@/lib/kimi-cli-auth';
import { isolatedProviderEnv } from '@/lib/ai-trader-inference/process';
import { findKimiBin } from '@/lib/paths';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type LoginSession = {
  id: string;
  proc: ChildProcess | null;
  output: string;
  lineBuffer: string;
  loginUrl: string | null;
  userCode: string | null;
  status: 'running' | 'done' | 'error';
  exitCode: number | null;
  error: string | null;
  purchaseRequired: boolean;
  updatedAt: number;
  lastAuthCheckAt: number;
};

declare global {
  var __cortexKimiCliLoginSessions: Map<string, LoginSession> | undefined;
}

const sessions = globalThis.__cortexKimiCliLoginSessions || new Map<string, LoginSession>();
globalThis.__cortexKimiCliLoginSessions = sessions;
const MAX_OUTPUT = 16_000;
const SESSION_TTL_MS = 20 * 60 * 1000;
const AUTH_POLL_MS = 2_000;

async function payload(force = false) {
  const status = await kimiAuthStatus(force);
  return {
    ...status,
    command: 'kimi login',
    instructions: status.loggedIn
      ? null
      : status.purchaseRequired
        ? KIMI_CLI_PURCHASE_REQUIRED_MESSAGE
      : 'Click Sign in to Kimi in Cortex, finish the browser authorization, and Cortex will recheck automatically.',
    message: status.loggedIn ? null : status.error || KIMI_CLI_LOGIN_REQUIRED_MESSAGE,
  };
}

function stripControls(text: string): string {
  return text
    .replace(/\x1b\][\s\S]*?(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\r/g, '');
}

function trimTrailingPunctuation(url: string): string {
  return url.replace(/[.,)]+$/, '');
}

function extractUrl(text: string): string | null {
  const kimi = text.match(/https:\/\/(?:www\.)?kimi\.com\/code\/authorize_device\?[^\s<>"')\x07\x1b]+/i);
  if (kimi) return trimTrailingPunctuation(kimi[0]);
  const any = text.match(/https?:\/\/[^\s<>"')\x07\x1b]+/);
  return any ? trimTrailingPunctuation(any[0]) : null;
}

function updateLoginHints(session: LoginSession, value: string): void {
  session.loginUrl ||= extractUrl(value);
  session.userCode ||= value.match(/\b[A-Z0-9]{4}-[A-Z0-9]{4}\b/)?.[0] || null;
}

function appendLine(session: LoginSession, line: string): void {
  const text = line.trim();
  if (!text) return;

  let rendered = text;
  try {
    const parsed = JSON.parse(text) as {
      type?: unknown;
      message?: unknown;
      data?: { verification_url?: unknown; user_code?: unknown };
    };
    if (parsed.data && typeof parsed.data === 'object') {
      if (typeof parsed.data.verification_url === 'string' && parsed.data.verification_url) {
        session.loginUrl ||= parsed.data.verification_url;
      }
      if (typeof parsed.data.user_code === 'string' && parsed.data.user_code) {
        session.userCode ||= parsed.data.user_code;
      }
    }
    if (typeof parsed.message === 'string' && parsed.message.trim()) {
      rendered = parsed.message.trim();
    }
  } catch {
    // Non-JSON output is still useful diagnostic text.
  }

  updateLoginHints(session, text);
  session.output = `${session.output}${rendered}\n`.slice(-MAX_OUTPUT);
  session.updatedAt = Date.now();
}

function append(session: LoginSession, chunk: string): void {
  session.lineBuffer += stripControls(chunk);
  const lines = session.lineBuffer.split(/\r?\n/);
  session.lineBuffer = lines.pop() || '';
  for (const line of lines) appendLine(session, line);
  if (session.lineBuffer) updateLoginHints(session, session.lineBuffer);
}

async function completeIfLoggedIn(session: LoginSession): Promise<void> {
  if (session.status !== 'running') return;
  const now = Date.now();
  if (now - session.lastAuthCheckAt < AUTH_POLL_MS) return;
  session.lastAuthCheckAt = now;
  const auth = await kimiAuthStatus(true);
  if (auth.purchaseRequired) {
    finishPurchaseRequired(session);
    return;
  }
  if (!auth.loggedIn) return;
  session.status = 'done';
  session.exitCode = 0;
  session.error = null;
  appendLine(session, 'Kimi Code sign-in completed.');
  session.proc?.kill();
  session.proc = null;
}

function finishPurchaseRequired(session: LoginSession): void {
  session.status = 'error';
  session.purchaseRequired = true;
  session.error = KIMI_CLI_PURCHASE_REQUIRED_MESSAGE;
  session.lineBuffer = '';
  session.updatedAt = Date.now();
  session.proc?.kill();
  session.proc = null;
}

async function snapshot(session: LoginSession) {
  await completeIfLoggedIn(session);
  return {
    id: session.id,
    output: session.output,
    loginUrl: session.loginUrl,
    userCode: session.userCode,
    status: session.status,
    exitCode: session.exitCode,
    error: session.error,
    purchaseRequired: session.purchaseRequired,
  };
}

function cleanup(): void {
  const now = Date.now();
  for (const [id, session] of sessions) {
    if (now - session.updatedAt < SESSION_TTL_MS) continue;
    session.proc?.kill();
    sessions.delete(id);
  }
}

async function startLogin(): Promise<LoginSession> {
  cleanup();
  const session: LoginSession = {
    id: randomUUID(),
    proc: null,
    output: '',
    lineBuffer: '',
    loginUrl: null,
    userCode: null,
    status: 'running',
    exitCode: null,
    error: null,
    purchaseRequired: false,
    updatedAt: Date.now(),
    lastAuthCheckAt: 0,
  };
  sessions.set(session.id, session);

  const auth = await kimiAuthStatus(true);
  session.lastAuthCheckAt = Date.now();
  if (auth.purchaseRequired) {
    finishPurchaseRequired(session);
    return session;
  }
  if (!auth.installed) {
    session.status = 'error';
    session.error = auth.error || 'Kimi Code CLI is not installed.';
    appendLine(session, session.error);
    return session;
  }
  if (auth.loggedIn) {
    session.status = 'done';
    appendLine(session, 'Kimi Code is already signed in.');
    return session;
  }

  try {
    const proc = spawn(findKimiBin(), ['login', '--json'], {
      env: isolatedProviderEnv({
        KIMI_CLI_NO_AUTO_UPDATE: '1',
        FORCE_COLOR: '0',
        NO_COLOR: '1',
        BROWSER: process.platform === 'win32' ? 'cmd /c exit 0' : 'true',
      }),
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
      appendLine(session, error.message);
    });
    proc.on('close', async (code) => {
      if (session.lineBuffer.trim()) {
        appendLine(session, session.lineBuffer);
        session.lineBuffer = '';
      }
      if (session.status !== 'running') {
        session.proc = null;
        session.updatedAt = Date.now();
        return;
      }
      session.exitCode = code;
      const next = await kimiAuthStatus(true);
      if (next.purchaseRequired) {
        finishPurchaseRequired(session);
        return;
      }
      session.status = code === 0 && next.loggedIn ? 'done' : 'error';
      if (session.status === 'error') {
        session.error ||= next.error || `kimi login exited with code ${code}`;
      } else {
        session.error = null;
        appendLine(session, 'Kimi Code sign-in completed.');
      }
      session.proc = null;
      session.updatedAt = Date.now();
    });
  } catch (error) {
    session.status = 'error';
    session.error = error instanceof Error ? error.message : 'Could not start Kimi login';
    appendLine(session, session.error);
  }
  return session;
}

export async function GET(req: Request) {
  cleanup();
  const id = new URL(req.url).searchParams.get('id');
  if (id) {
    const session = sessions.get(id);
    if (!session) return NextResponse.json({ error: 'Login session not found' }, { status: 404 });
    return NextResponse.json(await snapshot(session));
  }
  const status = await payload();
  return NextResponse.json(status, { status: status.error && !status.purchaseRequired ? 500 : 200 });
}

export async function POST(req: Request) {
  cleanup();
  const body = await req.json().catch(() => null);
  const action = body && typeof body.action === 'string' ? body.action : '';

  if (!action) {
    const status = await payload(true);
    return NextResponse.json(status, { status: status.error && !status.purchaseRequired ? 500 : 200 });
  }
  if (action === 'start') {
    return NextResponse.json(await snapshot(await startLogin()));
  }

  const id = body && typeof body.id === 'string' ? body.id : '';
  const session = sessions.get(id);
  if (!session) return NextResponse.json({ error: 'Login session not found' }, { status: 404 });

  if (action === 'stop') {
    session.proc?.kill();
    session.status = session.status === 'running' ? 'error' : session.status;
    session.error ||= 'Login cancelled';
    session.updatedAt = Date.now();
    return NextResponse.json(await snapshot(session));
  }

  return NextResponse.json({ error: 'Unsupported action' }, { status: 400 });
}
