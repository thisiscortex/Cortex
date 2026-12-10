import { NextResponse } from 'next/server';
import {
  CleanupBusyError,
  CleanupPreviewExpiredError,
  isCleanupWindow,
} from '@/lib/storage/claude-cleanup';
import { cleanupFor } from '@/lib/storage/cleanup-providers';
import { previewTempCleanup, runTempCleanup } from '@/lib/storage/temp-files';
import { isCleanupProvider, isTempCleanupWindow } from '@/lib/storage/types';
import { getStorageUsage } from '@/lib/storage/scan';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function sameOrigin(req: Request): boolean {
  const origin = req.headers.get('origin');
  if (!origin) return true;
  try { return new URL(origin).host === req.headers.get('host'); } catch { return false; }
}

const noStore = { 'Cache-Control': 'no-store' };
const reject = () => NextResponse.json({ error: 'Cross-origin requests are not accepted.' }, { status: 403 });

/** Disk usage by group (`StorageUsage`). `?refresh=1` skips the one-minute cache. Never contains a path. */
export async function GET(req: Request) {
  if (!sameOrigin(req)) return reject();
  try {
    const refresh = new URL(req.url).searchParams.get('refresh') === '1';
    return NextResponse.json(await getStorageUsage({ refresh }), { headers: noStore });
  } catch {
    return NextResponse.json({ error: 'Storage scan failed.' }, { status: 500, headers: noStore });
  }
}

/**
 * Session cleanup for one provider (`provider`, default 'claude'; see CLEANUP_PROVIDERS),
 * or Cortex's leftovers in the system temp folders (`target:'temp'`, windows 1/7/30 days).
 * `{action:'preview', olderThanDays}` lists what would go; `{action:'run', token}`
 * removes exactly that list. The body never names a path, and a provider outside that list is refused.
 */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return reject();
  const body = await req.json().catch(() => null) as { action?: unknown; provider?: unknown; target?: unknown; olderThanDays?: unknown; token?: unknown } | null;
  if (body?.target !== undefined) {
    if (body.target !== 'temp') return NextResponse.json({ error: 'target is not supported.' }, { status: 400, headers: noStore });
    return tempCleanup(body);
  }
  const provider = body?.provider === undefined ? 'claude' : body.provider;
  if (!isCleanupProvider(provider)) {
    return NextResponse.json({ error: 'provider is not supported.' }, { status: 400, headers: noStore });
  }
  const { preview, run } = cleanupFor(provider);
  try {
    if (body?.action === 'preview') {
      if (!isCleanupWindow(body.olderThanDays)) {
        return NextResponse.json({ error: 'olderThanDays must be 30, 60 or 90.' }, { status: 400, headers: noStore });
      }
      return NextResponse.json(await preview(body.olderThanDays), { headers: noStore });
    }
    if (body?.action === 'run') {
      if (typeof body.token !== 'string' || body.token.length > 64) {
        return NextResponse.json({ error: 'token is required.' }, { status: 400, headers: noStore });
      }
      return NextResponse.json(await run(body.token), { headers: noStore });
    }
    return NextResponse.json({ error: 'Unknown action.' }, { status: 400, headers: noStore });
  } catch (error) {
    return failure(error);
  }
}

/** The temp group: the same preview -> token -> run shape, with its own shorter windows. */
async function tempCleanup(body: { action?: unknown; olderThanDays?: unknown; token?: unknown }) {
  try {
    if (body.action === 'preview') {
      if (!isTempCleanupWindow(body.olderThanDays)) {
        return NextResponse.json({ error: 'olderThanDays must be 1, 7 or 30.' }, { status: 400, headers: noStore });
      }
      return NextResponse.json(await previewTempCleanup(body.olderThanDays), { headers: noStore });
    }
    if (body.action === 'run') {
      if (typeof body.token !== 'string' || body.token.length > 64) {
        return NextResponse.json({ error: 'token is required.' }, { status: 400, headers: noStore });
      }
      return NextResponse.json(await runTempCleanup(body.token), { headers: noStore });
    }
    return NextResponse.json({ error: 'Unknown action.' }, { status: 400, headers: noStore });
  } catch (error) {
    return failure(error);
  }
}

function failure(error: unknown) {
  if (error instanceof CleanupPreviewExpiredError) return NextResponse.json({ error: error.message, code: 'preview_expired' }, { status: 409, headers: noStore });
  if (error instanceof CleanupBusyError) return NextResponse.json({ error: error.message, code: 'busy' }, { status: 409, headers: noStore });
  return NextResponse.json({ error: 'Storage cleanup failed.' }, { status: 500, headers: noStore });
}
