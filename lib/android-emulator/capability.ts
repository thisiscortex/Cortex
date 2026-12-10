import type { EngineKind } from '@/lib/engines/types';
import { mobileEmulatorSessionOwner } from '@/lib/mobile-emulator/owner';
import path from 'path';

const TIMEOUT_MS = 3_000;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,512}$/;

export interface AndroidEmulatorTurnCapability {
  origin: string;
  token: string;
  expiresAt: number;
  mutations: boolean;
}

function credentials(): { origin: string; launchToken: string } | null {
  const rawOrigin = process.env.ELECTRON_ANDROID_EMULATOR_URL;
  const launchToken = process.env.ELECTRON_ANDROID_EMULATOR_TOKEN;
  if (!rawOrigin && !launchToken) return null;
  if (!rawOrigin || !launchToken || !TOKEN_PATTERN.test(launchToken)) return null;
  try {
    const url = new URL(rawOrigin);
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port
      || url.pathname !== '/' || url.search || url.hash || url.username || url.password) return null;
    return { origin: url.origin, launchToken };
  } catch { return null; }
}

async function requestHost(route: '/v1/capability' | '/v1/revoke' | '/v1/approve-build', body: Record<string, unknown>): Promise<Record<string, unknown> | null> {
  const bridge = credentials();
  if (!bridge) return null;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(`${bridge.origin}${route}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${bridge.launchToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body), signal: controller.signal, redirect: 'error', cache: 'no-store',
    });
    const declared = Number(response.headers.get('content-length') || 0);
    if (declared > 64 * 1024) return null;
    const text = await response.text();
    if (Buffer.byteLength(text) > 64 * 1024) return null;
    const parsed = text ? JSON.parse(text) : {};
    return response.ok && parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch { return null; } finally { clearTimeout(timeout); }
}

export async function mintAndroidEmulatorTurnCapability(input: {
  provider: EngineKind;
  sessionId: string;
  turnId: string;
  workspaceRoot?: string;
  mutations?: boolean;
}): Promise<AndroidEmulatorTurnCapability | null> {
  if (!input.sessionId || !input.turnId) return null;
  const bridge = credentials();
  if (!bridge) return null;
  const result = await requestHost('/v1/capability', {
    owner: mobileEmulatorSessionOwner(input.provider, input.sessionId),
    turnId: input.turnId,
    workspaceRoot: typeof input.workspaceRoot === 'string' && path.isAbsolute(input.workspaceRoot) ? input.workspaceRoot : '',
    mutations: input.mutations === true,
  });
  if (result?.available !== true || typeof result.token !== 'string' || !TOKEN_PATTERN.test(result.token)
    || !Number.isSafeInteger(result.expiresAt) || (result.expiresAt as number) <= Date.now()
    || typeof result.mutations !== 'boolean') return null;
  return { origin: bridge.origin, token: result.token, expiresAt: result.expiresAt as number, mutations: result.mutations };
}

export async function approveAndroidEmulatorBuildCapability(token: string, turnId: string, workspaceRoot: string): Promise<boolean> {
  if (!TOKEN_PATTERN.test(token) || !turnId || !path.isAbsolute(workspaceRoot)) return false;
  return (await requestHost('/v1/approve-build', { token, turnId, workspaceRoot }))?.ok === true;
}

export async function revokeAndroidEmulatorTurnCapability(capability: AndroidEmulatorTurnCapability | null | undefined): Promise<void> {
  if (!capability) return;
  await requestHost('/v1/revoke', { token: capability.token });
}
