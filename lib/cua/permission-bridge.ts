import { mintCuaSessionKey, type CuaSessionIdentity } from '@/lib/cua/mcp-authorization';

/**
 * Next-side client for the Electron loopback bridge's macOS permission paths.
 *
 * The embedded cua-driver is a child of Cortex's Electron main process, so the
 * Accessibility / Screen Recording grants it needs belong to Cortex itself.
 * Only Electron can open the System Settings pane for that identity, so this
 * module never opens anything directly: it asks the authenticated bridge.
 */

export type MacPermissionTarget = 'accessibility' | 'screen-recording';
export type MacPermissionState = 'granted' | 'denied' | 'unknown';

export interface MacPermissionStatus {
  platform: NodeJS.Platform;
  /** `unknown` means "could not be probed" — never treat it as a denial. */
  accessibility: MacPermissionState;
  screenRecording: MacPermissionState;
}

const BRIDGE_TIMEOUT_MS = 5_000;

function bridge(): { url: string; token: string } | null {
  const url = process.env.ELECTRON_COMPUTER_CONTROL_URL;
  const token = process.env.ELECTRON_COMPUTER_CONTROL_TOKEN;
  return url && token ? { url, token } : null;
}

async function post(path: string, body: Record<string, unknown>): Promise<Record<string, unknown> | null> {
  const target = bridge();
  if (!target) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), BRIDGE_TIMEOUT_MS);
  try {
    const response = await fetch(`${target.url}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${target.token}` },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!response.ok) return null;
    return (await response.json().catch(() => null)) as Record<string, unknown> | null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Read-only probe of Cortex's own grants; works without the cua-driver installed. */
export async function readMacPermissions(identity: CuaSessionIdentity): Promise<MacPermissionStatus> {
  if (process.platform !== 'darwin') return { platform: process.platform, accessibility: 'unknown', screenRecording: 'unknown' };
  const payload = await post('/cua/permission-status', { sessionKey: mintCuaSessionKey(identity) });
  const state = (value: unknown): MacPermissionState => (value === 'granted' || value === 'denied' ? value : 'unknown');
  return { platform: process.platform, accessibility: state(payload?.accessibility), screenRecording: state(payload?.screenRecording) };
}

/** Triggers the native prompt or opens the exact Settings pane for Cortex. */
export async function revealMacPermission(identity: CuaSessionIdentity, target: MacPermissionTarget): Promise<boolean> {
  if (process.platform !== 'darwin') return false;
  const payload = await post('/cua/reveal-permission', { sessionKey: mintCuaSessionKey(identity), target });
  return payload?.opened === true;
}
