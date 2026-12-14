import { SweetDashboardError } from '@/lib/sweet-wallet-dashboard/client';

async function callBridgeRaw(verb: string, payload?: Record<string, string>, timeoutMs = 15_000): Promise<{ ok?: boolean; open?: boolean; error?: string; alchemy?: AlchemyConnectionState }> {
  const origin = process.env.ELECTRON_SWEET_DASHBOARD_BRIDGE_URL;
  const token = process.env.ELECTRON_SWEET_DASHBOARD_BRIDGE_TOKEN;
  if (!origin || !/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) || !token) {
    throw new SweetDashboardError('SWEET_DASHBOARD_DESKTOP_REQUIRED', 'Opening the dashboard requires the W3I desktop app.', 503);
  }
  let response: Response;
  try {
    response = await fetch(`${origin}/${verb}`, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
      headers: { authorization: `Bearer ${token}`, ...(payload ? { 'content-type': 'application/json' } : {}) },
      ...(payload ? { body: JSON.stringify(payload) } : {}),
    });
  } catch {
    throw new SweetDashboardError('SWEET_DASHBOARD_DESKTOP_UNAVAILABLE', 'The W3I desktop app did not answer.', 503);
  }
  const body = await response.json().catch(() => null) as { ok?: boolean; open?: boolean; error?: string; alchemy?: AlchemyConnectionState } | null;
  if (!response.ok || !body?.ok) {
    throw new SweetDashboardError('SWEET_DASHBOARD_OPEN_FAILED', body?.error || 'Could not open Web3Intelligence Earning Dashboard.', 502);
  }
  return body;
}

async function callBridge(verb: 'open' | 'sign-in', payload?: Record<string, string>, timeoutMs = 15_000): Promise<{ opened: boolean }> {
  const body = await callBridgeRaw(verb, payload, timeoutMs);
  return { opened: body.open === true };
}

/** State of the user's Alchemy connection. Never carries the key itself. */
export interface AlchemyConnectionState {
  connected: boolean;
  source?: 'auto' | 'existing' | 'manual';
  phase: 'idle' | 'sign-in' | 'preparing' | 'fallback' | 'ready' | 'error';
  reason?: string;
  /** Managed networks the connected key cannot use (not enabled in the user's Alchemy app). */
  missingNetworks?: string[]
  /** Stage of the automatic flow while preparing (a fixed label from the desktop app). */
  step?: string;
}

/** Ask Electron main to run, poll, cancel or disconnect the user's Alchemy sign-in. */
export async function callAlchemyBridge(verb: 'start' | 'status' | 'cancel' | 'disconnect' | 'recheck'): Promise<AlchemyConnectionState> {
  const body = await callBridgeRaw(`alchemy/${verb}`, undefined, 30_000);
  if (!body.alchemy) throw new SweetDashboardError('SWEET_DASHBOARD_OPEN_FAILED', 'Alchemy connection returned no state.', 502);
  return body.alchemy;
}

/** Ask Electron main to open (or focus) the Web3Intelligence Earning Dashboard window. */
export function openSweetWalletDashboardWindow(): Promise<{ opened: boolean }> {
  return callBridge('open');
}

/** Ask Electron main to show the dashboard and open a one-time sign-in start path in the system browser. */
export function openSweetWalletDashboardSignIn(startPath: string): Promise<{ opened: boolean }> {
  return callBridge('sign-in', { path: startPath });
}

/** Best-effort focus after verified persistence. Desktop absence or failure must
 * never turn a successful provider callback into a failed sign-in. */
export async function returnToSweetDashboardAfterSignIn(): Promise<void> {
  try { await callBridge('open', undefined, 1_500); } catch { /* polling still reconciles */ }
}
