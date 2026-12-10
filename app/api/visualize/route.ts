import { NextResponse } from 'next/server';
import { registerVisualization, visualizationStateKey } from '@/lib/visualize/snapshot';
import { visualizeRequestAllowed } from '@/lib/visualize/origin';
export const runtime = 'nodejs';
export async function POST(req: Request) {
  if (!visualizeRequestAllowed(req)) return NextResponse.json({error:'Forbidden'}, {status:403});
  try {
    const body = await req.text();
    if (Buffer.byteLength(body) > 16 * 1024) throw new Error('Registration too large');
    const { path, sessionCwd, messageId } = JSON.parse(body);
    if (typeof path !== 'string' || typeof messageId !== 'string' || !messageId || messageId.length > 4096 || (sessionCwd != null && typeof sessionCwd !== 'string')) throw new Error('Invalid visualization registration');
    const identity = JSON.stringify([sessionCwd || '', messageId]);
    const id = registerVisualization(path, identity);
    return NextResponse.json({id, stateKey:visualizationStateKey(path, identity)});
  } catch (error) {
    return NextResponse.json({error:error instanceof Error ? error.message : 'Visualization unavailable',code:'visualize_unavailable'}, {status:400});
  }
}
