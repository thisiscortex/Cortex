import { NextResponse } from 'next/server';
import { InstalledAppError } from './errors';

export function installedAppJson(value: unknown, status = 200): NextResponse {
  return NextResponse.json(value, { status, headers: { 'Cache-Control': 'no-store' } });
}

export function installedAppRouteError(error: unknown): NextResponse {
  if (error instanceof InstalledAppError) {
    return installedAppJson({ error: error.message, code: error.code }, error.status);
  }
  console.error('[installed-apps] request failed:', error);
  return installedAppJson({ error: 'The installed app operation failed.', code: 'installed_app_internal_error' }, 500);
}

export async function installedAppBody(req: Request): Promise<Record<string, unknown>> {
  let value: unknown;
  try { value = await req.json(); } catch {
    throw new InstalledAppError('The request body is not valid JSON.', 'invalid_json');
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new InstalledAppError('The request body must be an object.', 'installed_app_request_invalid');
  }
  return value as Record<string, unknown>;
}
