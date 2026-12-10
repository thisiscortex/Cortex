import { NextResponse } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { resolveApprovalUiDecision } from '@/lib/approval-registry';
import {
  consumeSessionNotificationAction,
  readSessionNotifications,
  resolveNotificationDraft,
} from '@/lib/session-completion-feed';
import { ensureDotsWatcher } from '@/lib/dots/watcher';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function parseAfter(url: URL): number | null {
  const values = url.searchParams.getAll('after');
  if (values.length === 0) return null;
  if (values.length !== 1 || !/^(?:0|[1-9]\d*)$/.test(values[0])) throw new Error('after must be one non-negative integer');
  const after = Number(values[0]);
  if (!Number.isSafeInteger(after)) throw new Error('after must be one non-negative integer');
  return after;
}

function authorized(req: Request): boolean {
  const expected = process.env.ELECTRON_TASK_NOTIFICATION_TOKEN || '';
  if (!expected) return true;
  const supplied = req.headers.get('x-cortex-task-notification-token') || '';
  const left = Buffer.from(expected);
  const right = Buffer.from(supplied);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** Read-only Electron bridge for bounded native task and attention notifications. */
export async function GET(req: Request) {
  if (!authorized(req)) return NextResponse.json({ error: 'Forbidden' }, { status: 403, headers: { 'Cache-Control': 'no-store' } });
  try {
    const url = new URL(req.url);
    if (url.searchParams.has('resolveDraft')) {
      const ids = url.searchParams.getAll('resolveDraft');
      if (ids.length !== 1 || url.searchParams.has('after') || !/^[a-f0-9-]{36}$/i.test(ids[0])) throw new Error('Invalid draft');
      return NextResponse.json({ activation: resolveNotificationDraft(ids[0]) }, { headers: { 'Cache-Control': 'no-store' } });
    }
    // Electron polls this feed for the app's whole life, so it is what keeps
    // the ChatGPT dot watcher running even before any Dots panel was opened.
    // Only the desktop app's own poll starts it, never a script or a test.
    if (process.env.ELECTRON_TASK_NOTIFICATION_TOKEN) ensureDotsWatcher();
    return NextResponse.json(readSessionNotifications(parseAfter(url)), {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch {
    return NextResponse.json(
      { error: 'after must be one non-negative integer' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}


/** Electron-main-only one-use Allow once action from a native notification. */
export async function POST(req: Request) {
  if (!authorized(req)) return NextResponse.json({ error: 'Forbidden' }, { status: 403, headers: { 'Cache-Control': 'no-store' } });
  const parsed = await req.json().catch(() => null);
  const token = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>).token
    : null;
  const approvalId = consumeSessionNotificationAction(token);
  if (!approvalId) return NextResponse.json({ ok: false }, { status: 409, headers: { 'Cache-Control': 'no-store' } });
  const ok = resolveApprovalUiDecision(approvalId, 'allow');
  return NextResponse.json({ ok }, { status: ok ? 200 : 409, headers: { 'Cache-Control': 'no-store' } });
}
