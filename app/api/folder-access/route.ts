import { NextResponse } from 'next/server';
import { checkFolderAccess, PASSIVE_PROBE_TIMEOUT_MS, SEND_PROBE_TIMEOUT_MS } from '@/lib/folder-access/check';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function sameOrigin(req: Request): boolean {
  const origin = req.headers.get('origin');
  if (!origin) return true;
  try { return new URL(origin).host === req.headers.get('host'); } catch { return false; }
}

/**
 * Whether this app can read a session folder: `{ status, area }`.
 *
 * Only folders in a macOS-protected area (Desktop, Documents, Downloads,
 * iCloud, cloud storage, volumes) are probed, and only for readability; the
 * response never echoes the path or any folder contents. `wait=1` (the
 * "Check again" button) waits for an open macOS prompt like a send does; the
 * default passive check returns `pending` instead of holding the UI.
 */
export async function GET(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: 'Cross-origin requests are not accepted.' }, { status: 403 });
  const url = new URL(req.url);
  const cwd = url.searchParams.get('cwd')?.trim() || '';
  if (!cwd.startsWith('/')) return NextResponse.json({ error: 'cwd must be an absolute path.' }, { status: 400 });
  const wait = url.searchParams.get('wait') === '1';
  const result = await checkFolderAccess(cwd, { timeoutMs: wait ? SEND_PROBE_TIMEOUT_MS : PASSIVE_PROBE_TIMEOUT_MS });
  return NextResponse.json(
    { status: result.status, area: result.area },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
