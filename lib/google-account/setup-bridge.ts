/**
 * Drives the desktop Google setup on an Internal Browser tab through the native
 * browser bridge. The wizard runs in Electron main: credential values never
 * pass through here, only the coarse phase the renderer also sees.
 */
export type GoogleSetupState = {
  phase: 'idle' | 'preparing' | 'sign-in' | 'terms' | 'assist' | 'choose-project' | 'ready' | 'error';
  progress: number;
  reason?: string;
  account?: string;
  projects?: { id: string; name: string }[];
};

export async function googleSetupBridge(
  operation: 'start' | 'status' | 'choose-project' | 'cancel' | 'open-consent',
  extra: { projectId?: string; url?: string } = {},
): Promise<GoogleSetupState> {
  const url = process.env.ELECTRON_INTERNAL_BROWSER_URL;
  const token = process.env.ELECTRON_WEB_CONVERSATION_TOKEN;
  if (!url || !token) throw new Error('google_setup_needs_desktop_app');
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-cortex-app-browser-token': token },
    body: JSON.stringify({ action: 'google-setup', operation, ...extra }),
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    // The bridge's own short message; it never carries page or credential text.
    const failure = await response.json().catch(() => null) as { error?: unknown } | null;
    console.warn('[google-setup] bridge refused', operation, response.status, String(failure?.error ?? '').slice(0, 200));
    throw new Error('google_setup_unavailable');
  }
  return await response.json() as GoogleSetupState;
}
