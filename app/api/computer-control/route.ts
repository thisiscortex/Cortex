import { NextResponse } from 'next/server';
import { executeComputerControlAction } from '@/lib/computer-control-actions';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  let body: { name?: string; args?: any } = {};
  try {
    body = await req.json();
  } catch {}
  if (!body.name) {
    return NextResponse.json({ error: 'name is required' }, { status: 400 });
  }
  if (process.env.ELECTRON_COMPUTER_CONTROL_URL) {
    try {
      const res = await fetch(process.env.ELECTRON_COMPUTER_CONTROL_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      const payload = await res.json().catch(() => ({}));
      return NextResponse.json(payload, { status: res.status });
    } catch (e: any) {
      return NextResponse.json({ error: e?.message || 'computer-control bridge unavailable' }, { status: 502 });
    }
  }
  try {
    return NextResponse.json(await executeComputerControlAction(body.name, body.args || {}));
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'computer-control action failed' }, { status: 500 });
  }
}
