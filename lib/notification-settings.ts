/**
 * Client for Electron main's notification settings bridge
 * (`electron/notification-settings-bridge-main.js`). The settings file is
 * owned by Electron main, so the Next server — and through it chat and voice —
 * reads and changes it only here.
 */

export class NotificationSettingsError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

function bridge(): { origin: string; token: string } {
  const origin = process.env.ELECTRON_NOTIFICATION_SETTINGS_URL || '';
  const token = process.env.ELECTRON_NOTIFICATION_SETTINGS_TOKEN || '';
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) || !token) {
    throw new NotificationSettingsError('The desktop notification settings service is not running. Restart the desktop app and try again; outside the desktop app these settings cannot be changed.', 503);
  }
  return { origin, token };
}

async function call(pathname: string, init: { method: 'GET' | 'POST'; body?: unknown }): Promise<Record<string, unknown>> {
  const { origin, token } = bridge();
  let response: Response;
  try {
    response = await fetch(origin + pathname, {
      method: init.method,
      redirect: 'error',
      signal: AbortSignal.timeout(5_000),
      headers: { authorization: `Bearer ${token}`, ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}) },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    });
  } catch {
    throw new NotificationSettingsError('The desktop app did not answer.', 503);
  }
  const data = await response.json().catch(() => null) as Record<string, unknown> | null;
  if (!response.ok || !data) {
    throw new NotificationSettingsError(typeof data?.error === 'string' ? data.error : 'Notification settings are unavailable.', response.status >= 400 ? response.status : 502);
  }
  return data;
}

export async function readNotificationSettings(): Promise<unknown> {
  return (await call('/preferences', { method: 'GET' })).preferences;
}

export async function updateNotificationSettings(patch: unknown): Promise<unknown> {
  return (await call('/preferences', { method: 'POST', body: patch })).preferences;
}

export async function importNotificationSound(input: { path?: unknown; name?: unknown }): Promise<unknown> {
  return (await call('/sound', { method: 'POST', body: { path: input.path, name: input.name } })).preferences;
}

export async function previewNotification(input: { title?: unknown; body?: unknown }): Promise<Record<string, unknown>> {
  return call('/preview', { method: 'POST', body: { title: input.title, body: input.body } });
}
