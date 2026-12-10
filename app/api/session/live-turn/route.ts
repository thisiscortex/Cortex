import { NextResponse } from 'next/server';
import { normalizeEngineKind } from '@/lib/engines';
import {
  snapshotBySession,
  subscribeToLiveTurn,
  type LiveTurnEnvelope,
} from '@/lib/live-turn-broker';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_IDENTITY_LENGTH = 512;

function isBoundedNonEmptyString(value: string | null): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_IDENTITY_LENGTH;
}

/**
 * Same-origin observer for the plans/cortex-chat-hud broker
 * (03-target-architecture.md §2). This route carries no bearer capability:
 * its identity fields only select a session the renderer could already read
 * through the ordinary transcript route, and disconnecting an observer never
 * calls Stop, aborts the owner request, or resolves approvals — it only
 * drops that one subscription.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const provider = normalizeEngineKind(url.searchParams.get('provider'));
  const slug = url.searchParams.get('slug');
  const sessionId = url.searchParams.get('sessionId');

  if (!provider || !isBoundedNonEmptyString(slug) || !isBoundedNonEmptyString(sessionId)) {
    return NextResponse.json({ error: 'provider, slug, and sessionId are required' }, { status: 400 });
  }

  const wantsStream = req.headers.get('accept') === 'application/x-ndjson';

  if (!wantsStream) {
    const snapshot = snapshotBySession(provider, slug, sessionId);
    if (!snapshot) {
      return NextResponse.json({ active: false }, { headers: { 'Cache-Control': 'no-store' } });
    }
    return NextResponse.json(snapshot, { headers: { 'Cache-Control': 'no-store' } });
  }

  const snapshot = snapshotBySession(provider, slug, sessionId);
  if (!snapshot) {
    return NextResponse.json({ error: 'turn_not_found' }, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  }
  const expectedTurn = url.searchParams.get('turnId');
  if (expectedTurn && expectedTurn !== snapshot.turnId) {
    return NextResponse.json({ error: 'turn_changed' }, { status: 409, headers: { 'Cache-Control': 'no-store' } });
  }

  const fromParam = url.searchParams.get('from');
  const cursor: number | 'oldest' | 'latest' =
    fromParam === 'latest' ? 'latest' : fromParam === null || fromParam === 'oldest' ? 'oldest' : Number(fromParam);

  if (typeof cursor === 'number' && !Number.isFinite(cursor)) {
    return NextResponse.json({ error: 'invalid_cursor' }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
  }

  const encoder = new TextEncoder();
  let gapResponse: { oldestSeq: number; newestSeq: number } | null = null;

  let unsubscribe = () => {};
  let closeReader = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const write = (obj: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(JSON.stringify(obj) + '\n'));
        } catch {
          closed = true;
        }
      };
      const close = () => {
        if (closed) return;
        closed = true;
        unsubscribe();
        try {
          controller.close();
        } catch {
          // Observer already disconnected.
        }
      };
      closeReader = close;

      const handle = subscribeToLiveTurn(
        snapshot.turnId,
        cursor,
        (envelope: LiveTurnEnvelope) => {
          write(envelope);
          if (envelope.event.type === 'turn_finished') {
            close();
          }
        },
        (gap) => {
          gapResponse = gap;
          close();
        },
      );
      unsubscribe = handle.unsubscribe;

      req.signal.addEventListener(
        'abort',
        () => {
          // Disconnecting an observer only removes this subscription. It must
          // never call Stop, abort the owner request, or resolve approvals.
          handle.unsubscribe();
          close();
        },
        { once: true },
      );

      if (!snapshot.active) {
        // Terminal tail: replay whatever is retained, then close — there is no live tail to follow.
        close();
      }
      if (closed) handle.unsubscribe();
    },
    cancel() { unsubscribe(); closeReader(); },
  });

  if (gapResponse) {
    const gap: { oldestSeq: number; newestSeq: number } = gapResponse;
    return NextResponse.json(
      { error: 'replay_gap', oldestSeq: gap.oldestSeq, newestSeq: gap.newestSeq },
      { status: 409, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  return new Response(stream, {
    headers: {
      'Content-Type': 'application/x-ndjson',
      'Cache-Control': 'no-store',
    },
  });
}
