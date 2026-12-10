import { randomUUID } from 'node:crypto';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import os from 'node:os';
import { scrubLocalConciergeProviderEnvironment } from '@/lib/local-concierge/mcp';
import { invalidateAgentModelCatalog } from '@/lib/agent-models';
import { scrubMetaApiSecrets } from './config';
import { closeMuseCodeHosts, findMuseCodeBin } from './muse-code-host';

export interface MuseLoginSnapshot {
  id: string;
  status: 'running' | 'done' | 'error' | 'cancelled';
  loginUrl: string | null;
  deviceCode: string | null;
  error: string | null;
}

interface LoginSession extends MuseLoginSnapshot {
  child: ChildProcessWithoutNullStreams | null;
  output: string;
  createdAt: number;
  expiry?: ReturnType<typeof setTimeout>;
  killTimer?: ReturnType<typeof setTimeout>;
}

declare global {
  var __cortexMuseCodeLogins: Map<string, LoginSession> | undefined;
}
const sessions = globalThis.__cortexMuseCodeLogins ??= new Map();
const LOGIN_TTL_MS = 15 * 60 * 1000;

/** Accept only the first-party device URL; never open arbitrary CLI output. */
export function parseMuseLoginChallenge(output: string): { loginUrl: string; deviceCode: string } | null {
  const plain = output.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '');
  for (const match of plain.matchAll(/https:\/\/[^\s<>"']+(?=[\s<>"'])/g)) {
    try {
      const url = new URL(match[0].replace(/[.,)]+$/, ''));
      const code = url.searchParams.get('code');
      if (url.hostname !== 'auth.meta.com' || url.port || url.username || url.password
        || url.pathname !== '/oauth/device/' || !code || !/^[A-Z0-9]{4}-[A-Z0-9]{4,6}$/.test(code)) continue;
      return { loginUrl: `https://auth.meta.com/oauth/device/?code=${encodeURIComponent(code)}`, deviceCode: code };
    } catch { /* Wait for a complete, valid challenge. */ }
  }
  return null;
}

function snapshot(session: LoginSession): MuseLoginSnapshot {
  const { id, status, loginUrl, deviceCode, error } = session;
  return { id, status, loginUrl, deviceCode, error };
}

function signalChild(session: LoginSession, signal: NodeJS.Signals): void {
  const child = session.child;
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
  try {
    if (process.platform === 'win32') child.kill(signal);
    else process.kill(-child.pid, signal);
  } catch { /* A concurrent provider exit already ended the process. */ }
}

function finish(session: LoginSession, status: MuseLoginSnapshot['status'], error: string | null): void {
  session.status = status;
  session.error = error;
  session.output = '';
  // The device challenge is ephemeral and is no longer useful after completion.
  session.loginUrl = null;
  session.deviceCode = null;
  if (session.expiry) clearTimeout(session.expiry);
}

function stop(session: LoginSession, status: 'cancelled' | 'error', error: string): void {
  if (session.status !== 'running') return;
  finish(session, status, error);
  signalChild(session, 'SIGTERM');
  session.killTimer = setTimeout(() => signalChild(session, 'SIGKILL'), 2_000);
  session.killTimer.unref();
}

export function startMuseLogin(): MuseLoginSnapshot {
  for (const [id, session] of sessions) {
    if (session.status === 'running') return snapshot(session);
    if (session.child) throw Object.assign(new Error('The previous sign-in is closing. Try again in a moment.'), { status: 409 });
    if (!session.child && Date.now() - session.createdAt > LOGIN_TTL_MS) sessions.delete(id);
  }
  while (sessions.size >= 8) sessions.delete(sessions.keys().next().value!);
  const bin = findMuseCodeBin();
  if (!bin) throw Object.assign(new Error('Install Muse Code to sign in with Meta.'), { status: 409, code: 'muse_not_installed' });
  const session: LoginSession = {
    id: randomUUID(), status: 'running', loginUrl: null, deviceCode: null,
    error: null, child: null, output: '', createdAt: Date.now(),
  };
  sessions.set(session.id, session);
  const env: NodeJS.ProcessEnv = scrubMetaApiSecrets(scrubLocalConciergeProviderEnvironment({
    ...process.env, FORCE_COLOR: '0', NO_COLOR: '1',
    BROWSER: process.platform === 'win32' ? 'cmd /c exit 0' : '/usr/bin/true',
  }));
  delete env.CORTEX_META_PROXY_TOKEN;
  // Muse's non-TTY login prints a device URL and polls without invoking the
  // system browser. Cortex owns opening that URL in its Internal Browser.
  const child = spawn(bin, ['login'], {
    cwd: os.tmpdir(), env, stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32',
  });
  session.child = child;
  child.stdin.on('error', () => { /* Closing/cancelling may race stdin teardown. */ });
  const append = (data: Buffer) => {
    if (session.status !== 'running') return;
    session.output = (session.output + data.toString('utf8')).slice(-16_384);
    const challenge = parseMuseLoginChallenge(session.output);
    if (challenge) Object.assign(session, challenge);
  };
  child.stdout.on('data', append);
  child.stderr.on('data', append);
  child.once('error', () => finish(session, 'error', 'Could not start Meta sign-in. Check Muse Code is installed, then try again.'));
  child.once('close', (code) => {
    session.child = null;
    if (session.killTimer) clearTimeout(session.killTimer);
    if (session.status !== 'running') return;
    const error = /expired|timed out/i.test(session.output)
      ? 'This sign-in code expired. Start sign-in again.'
      : /denied|declined|cancelled/i.test(session.output)
        ? 'Meta sign-in was not completed. Try again when ready.'
        : 'Meta sign-in could not finish. Check your connection and try again.';
    finish(session, code === 0 ? 'done' : 'error', code === 0 ? null : error);
    if (code === 0) {
      invalidateAgentModelCatalog('meta');
      // Warm hosts were started under the previous sign-in.
      void closeMuseCodeHosts();
    }
  });
  session.expiry = setTimeout(() => stop(session, 'error', 'This sign-in code expired. Start sign-in again.'), LOGIN_TTL_MS);
  session.expiry.unref();
  return snapshot(session);
}

export function getMuseLogin(id: string): MuseLoginSnapshot | null {
  const session = sessions.get(id);
  return session ? snapshot(session) : null;
}

export async function cancelMuseLogin(id: string): Promise<MuseLoginSnapshot | null> {
  const session = sessions.get(id);
  if (!session) return null;
  const child = session.child;
  stop(session, 'cancelled', 'Sign-in cancelled.');
  if (child && session.child) {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(Object.assign(new Error('Meta sign-in is still closing. Try again shortly.'), { status: 503 })), 5_000);
      child.once('close', () => { clearTimeout(timer); resolve(); });
    });
  }
  return snapshot(session);
}
