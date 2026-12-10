import { NextResponse } from 'next/server';
import { validStateReference } from '@/lib/visualize/snapshot';
import { readWidgetState, writeWidgetState } from '@/lib/visualize/state';
import { visualizeRequestAllowed } from '@/lib/visualize/origin';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET(req: Request, {params}: {params:Promise<{id:string}>}) {
  const {id} = await params;
  const key = new URL(req.url).searchParams.get('key') || '';
  if (!validStateReference(id,key)) return NextResponse.json({error:'Unknown visualization'}, {status:404});
  return NextResponse.json({state:readWidgetState(key)}, {headers:{'Cache-Control':'no-store'}});
}
export async function PUT(req: Request, {params}: {params:Promise<{id:string}>}) {
  if (!visualizeRequestAllowed(req)) return NextResponse.json({error:'Forbidden'}, {status:403});
  const {id} = await params;
  const key = new URL(req.url).searchParams.get('key') || '';
  if (!validStateReference(id,key)) return NextResponse.json({error:'Unknown visualization'}, {status:404});
  try {
    const body = await req.text();
    if (Buffer.byteLength(body) > 20 * 1024) throw new Error('Widget state too large');
    writeWidgetState(key,JSON.parse(body).state);
    return NextResponse.json({ok:true});
  } catch (error) { return NextResponse.json({error:error instanceof Error ? error.message : 'State unavailable'}, {status:400}); }
}
