/*
 * What both OpenBot surfaces share.
 *
 * The dashboard and the settings page are separate routes — settings outlived
 * being a tab, because turning the full OpenBot app on takes the window and
 * the tab with it. Neither owns these, so they live here rather than being
 * declared twice and drifting.
 */

export type ConfigView = {
  installed: boolean;
  supervisorPort: number;
  supervisorUrl: string;
  containerCap: number;
  memoryBytes: number;
  namespace: string;
  appPort: number;
  /** Which product this deployment is. `null` until the first-run screen is answered. */
  surface: 'cortex' | 'copilot' | null;
  tokens: { configured: boolean };
  intelligence: {
    apiUrl: string;
    gatewayWsUrl: string;
    apiKeyConfigured: boolean;
    licenseTokenConfigured: boolean;
    modelApiKeyConfigured: boolean;
    modelBaseUrl: string;
    available: boolean;
    appUrl: string;
  };
  agUi: { url: string; tokenConfigured: boolean };
};

export type OpStatus = {
  op: string | null;
  state: 'idle' | 'running' | 'success' | 'error';
  progress: number;
  phase: string;
  error: string | null;
};

/** Progress of the guided CopilotKit sign-in. Carries no key, only whether one arrived. */
export type ConnectStatus = {
  state: 'idle' | 'signing-in' | 'fetching' | 'success' | 'warning' | 'error';
  authUrl: string | null;
  phase: string;
  error: string | null;
  gotApiKey: boolean;
  gotLicense: boolean;
  needsProject: boolean;
  keyAlreadySet: boolean;
  log: string[];
};

export type CopilotkitProject = { id: string; name: string; slug: string; createdAt: string };

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: { ...(init?.headers ?? {}), ...(init?.body ? { 'content-type': 'application/json' } : {}) },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    /*
     * `result.error` before `error`, because an action that reached the bot and
     * failed there reports through the former and it is the only one that says
     * anything useful. A mistyped host came back as "That request failed (502)"
     * while `net::ERR_NAME_NOT_RESOLVED` sat one field away — a message that
     * tells somebody to check the network when the answer was a typo.
     */
    const detail = body?.result?.error || body?.error || body?.decision?.reason;
    throw new Error(detail || `That request failed (${response.status}).`);
  }
  return body as T;
}