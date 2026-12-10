import { NextResponse } from 'next/server';
import {
  getLinkStatus,
  isLinkError,
  isPairingError,
  pair,
  sendSignal,
  sendTest,
  unpair,
  type StrategySignalInput,
} from '@/lib/dopamine-mobile-link';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const fail = (error: unknown) => {
  if (isPairingError(error)) return NextResponse.json({ error: error.message, code: error.code }, { status: 400 });
  if (isLinkError(error)) {
    const status = error.code === 'NOT_PAIRED' ? 409
      : error.code === 'INVALID_SIGNAL' ? 400
      : error.code === 'UNAUTHORIZED' ? 400
      : 502;
    return NextResponse.json({ error: error.message, code: error.code }, { status });
  }
  // Never echo unexpected error text: it could carry request details.
  return NextResponse.json({ error: 'Dopamine Mobile action failed' }, { status: 500 });
};

export async function GET() {
  return NextResponse.json(getLinkStatus());
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  try {
    if (body?.action === 'pair') {
      if (typeof body.payload !== 'string') {
        return NextResponse.json({ error: 'payload must be a string' }, { status: 400 });
      }
      return NextResponse.json(await pair(body.payload));
    }
    if (body?.action === 'test') return NextResponse.json(await sendTest());
    if (body?.action === 'send') {
      const signal = body.signal as StrategySignalInput | undefined;
      if (!signal || typeof signal !== 'object') {
        return NextResponse.json({ error: 'signal must be an object' }, { status: 400 });
      }
      return NextResponse.json(await sendSignal(signal));
    }
    if (body?.action === 'unpair') return NextResponse.json(unpair());
    return NextResponse.json({ error: 'action must be pair, test, send, or unpair' }, { status: 400 });
  } catch (error) {
    return fail(error);
  }
}
