import { randomUUID } from 'crypto';
import os from 'os';
import { NextResponse } from 'next/server';
import { AppServerClient, initializeClient } from '@/lib/engines/codex-app-server';
import { scrubLocalConciergeProviderEnvironment } from '@/lib/local-concierge/mcp';
import { findCodexBin } from '@/lib/paths';
import type { ClaudeCliLoginBrowserMode } from '@/lib/claude-cli-login-browser';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// `browser` is ChatGPT's ordinary OAuth sign-in (PKCE, loopback callback on
// localhost:1455). `deviceCode` is the one-time-code flow, which only works
// once the user has enabled "device code sign-in" in ChatGPT's security
// settings — so it is the fallback, not the default.
type LoginMethod = 'browser' | 'deviceCode';

type LoginSession = {
  id: string;
  client: AppServerClient | null;
  loginId: string | null;
  method: LoginMethod;
  loginUrl: string | null;
  deviceCode: string | null;
  browserMode: ClaudeCliLoginBrowserMode;
  status: 'running' | 'done' | 'error';
  error: string | null;
  createdAt: number;
  updatedAt: number;
};

declare global {
  var __cortexCodexCliLoginSessions: Map<string, LoginSession> | undefined;
}

const sessions = globalThis.__cortexCodexCliLoginSessions || new Map<string, LoginSession>();
globalThis.__cortexCodexCliLoginSessions = sessions;
const SESSION_TTL_MS = 20 * 60 * 1000;
const START_TIMEOUT_MS = 20_000;

// Codex always signs in through the system browser: embedded browsers are
// rejected by Google/Apple sign-in on some hosts, and the loopback callback
// (localhost:1455) reaches app-server from any browser on this machine, so
// nothing is lost by leaving Cortex. CORTEX_LOGIN_BROWSER=internal is a debug
// override for exercising the embedded flow.
function codexLoginBrowserMode(): ClaudeCliLoginBrowserMode {
  return process.env.CORTEX_LOGIN_BROWSER === 'internal' ? 'internal' : 'external';
}

// We drive `codex app-server`'s `account/login/*` API instead of `codex login`.
// `codex login` (browser flow) opens the system browser itself via the OS and
// Cortex cannot suppress that (it ignores $BROWSER on macOS); `codex login
// --device-auth` opens nothing but requires the ChatGPT device-code setting.
// app-server's `chatgpt` login returns the authorization URL and opens nothing,
// so Cortex opens it in the system browser and app-server — listening on the
// loopback callback — writes auth.json and reports completion.
function loginParams(method: LoginMethod) {
  return method === 'browser' ? { type: 'chatgpt' } : { type: 'chatgptDeviceCode' };
}

// The URL comes from a CLI process; only ever hand an OpenAI HTTPS page to a browser.
function trustedOpenAiUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && url.hostname === 'auth.openai.com' ? url.href : null;
  } catch {
    return null;
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function snapshot(session: LoginSession) {
  return {
    id: session.id,
    method: session.method,
    loginUrl: session.loginUrl,
    deviceCode: session.deviceCode,
    browserMode: session.browserMode,
    status: session.status,
    error: session.error,
  };
}

function finish(session: LoginSession, status: 'done' | 'error', error: string | null = null): void {
  if (session.status !== 'running') return;
  session.status = status;
  session.error = error;
  session.updatedAt = Date.now();
  session.client?.close();
  session.client = null;
}

function cleanup(): void {
  const now = Date.now();
  for (const [id, session] of sessions) {
    if (now - session.updatedAt < SESSION_TTL_MS) continue;
    finish(session, 'error', 'Login timed out');
    sessions.delete(id);
  }
}

// Spawns app-server and asks it to begin a login. Throws if the login could not
// be started (e.g. localhost:1455 is taken by another sign-in); the caller decides
// whether to fall back to another method.
async function beginLogin(session: LoginSession, method: LoginMethod): Promise<void> {
  // AppServerClient scrubs again; keep the provider-env boundary explicit here.
  const client = new AppServerClient(findCodexBin(), os.homedir(), undefined, {
    inheritEnv: false,
    // This process owns an explicit subscription login flow, not a normal
    // Cortex turn using the optional managed API key.
    providerApiKey: null,
    env: scrubLocalConciergeProviderEnvironment({ ...process.env }),
  });
  session.client = client;
  session.method = method;

  client.onNotification((notification, params) => {
    if (notification !== 'account/login/completed') return;
    if (params?.loginId && session.loginId && params.loginId !== session.loginId) return;
    if (params?.success) finish(session, 'done');
    else finish(session, 'error', typeof params?.error === 'string' && params.error ? params.error : 'Codex sign-in failed');
  });
  client.whenClosed().catch((error) => {
    if (session.client === client) finish(session, 'error', errorMessage(error, 'Codex sign-in process exited'));
  });

  try {
    await withTimeout(initializeClient(client), START_TIMEOUT_MS, 'Codex did not respond');
    const result = await withTimeout(
      client.request('account/login/start', loginParams(method)),
      START_TIMEOUT_MS,
      'Codex did not start sign-in',
    );
    const url = trustedOpenAiUrl(method === 'browser' ? result?.authUrl : result?.verificationUrl);
    if (!url) throw new Error('Codex returned an unexpected sign-in URL');
    session.loginId = typeof result?.loginId === 'string' ? result.loginId : null;
    session.loginUrl = url;
    session.deviceCode = method === 'deviceCode' && typeof result?.userCode === 'string' ? result.userCode : null;
    session.updatedAt = Date.now();
  } catch (error) {
    if (session.client === client) session.client = null;
    client.close();
    throw error;
  }
}

async function startLogin(requested: LoginMethod | null): Promise<LoginSession> {
  cleanup();
  const browserMode = codexLoginBrowserMode();
  const session: LoginSession = {
    id: randomUUID(),
    client: null,
    loginId: null,
    method: requested ?? 'browser',
    loginUrl: null,
    deviceCode: null,
    browserMode,
    status: 'running',
    error: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  sessions.set(session.id, session);

  try {
    await beginLogin(session, session.method);
  } catch (error) {
    // The browser flow can fail to start when its loopback port is busy; the
    // device-code flow has no local listener, so try it before giving up.
    // An explicitly requested method never silently switches.
    if (requested === null && session.method === 'browser') {
      console.warn(`[codex-cli-login] browser sign-in unavailable, falling back to device code: ${errorMessage(error, 'unknown error')}`);
      try {
        await beginLogin(session, 'deviceCode');
        return session;
      } catch (fallbackError) {
        error = fallbackError;
      }
    }
    finish(session, 'error', errorMessage(error, 'Could not start Codex login'));
  }
  return session;
}

async function stopLogin(session: LoginSession): Promise<void> {
  const { client, loginId } = session;
  if (client && loginId && session.status === 'running') {
    await withTimeout(client.request('account/login/cancel', { loginId }), 3_000, 'cancel timed out').catch(() => { });
  }
  finish(session, 'error', 'Login cancelled');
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
    const method = body.method === 'browser' || body.method === 'deviceCode' ? body.method : null;
    return NextResponse.json(snapshot(await startLogin(method)));
  }

  const id = typeof body.id === 'string' ? body.id : '';
  const session = sessions.get(id);
  if (!session) {
    return NextResponse.json({ error: 'Login session not found' }, { status: 404 });
  }

  if (action === 'stop') {
    await stopLogin(session);
    return NextResponse.json(snapshot(session));
  }

  return NextResponse.json({ error: 'Unsupported action' }, { status: 400 });
}
