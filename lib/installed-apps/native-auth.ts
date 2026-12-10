import crypto from 'node:crypto';
import { NextResponse } from 'next/server';

const HEADER = 'x-cortex-installed-app-host';

function expectedToken(): string {
  return process.env.ELECTRON_INSTALLED_APPS_TOKEN || '';
}

export function installedAppsHostAuthorized(req: Request): boolean {
  const expected = expectedToken();
  const supplied = req.headers.get(HEADER) || '';
  if (!/^[a-f0-9]{64}$/.test(expected) || supplied.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(expected));
}

export function requireInstalledAppsHost(req: Request): NextResponse | null {
  return installedAppsHostAuthorized(req)
    ? null
    : NextResponse.json({ error: 'Installed app host authentication is required.', code: 'installed_app_host_forbidden' }, { status: 403 });
}

export const INSTALLED_APPS_HOST_HEADER = HEADER;
