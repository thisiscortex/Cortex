import { NextResponse } from 'next/server';
import { readSnapshot, validStateReference } from '@/lib/visualize/snapshot';
import { assembleVisualization, FRAME_CSP } from '@/lib/visualize/kit';
import { readWidgetState } from '@/lib/visualize/state';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET(req: Request, {params}: {params:Promise<{id:string}>}) {
  const {id} = await params;
  const fragment = readSnapshot(id);
  if (fragment === null) return NextResponse.json({error:'Unknown visualization'}, {status:404});
  const query = new URL(req.url).searchParams;
  const key = query.get('stateKey') || '';
  const state = validStateReference(id, key) ? readWidgetState(key) : null;
  return new NextResponse(assembleVisualization(fragment, {theme:query.get('theme') || 'dark',mode:query.get('mode') || 'regular',state,fontSize:Number(query.get('fontSize'))}), {headers:{
    'Content-Type':'text/html; charset=utf-8',
    'Content-Security-Policy': FRAME_CSP + "; frame-ancestors 'self'; sandbox allow-scripts",
    'X-Content-Type-Options':'nosniff',
    // Widget state is mutable and the installed host kit can update independently.
    'Cache-Control':'private, no-store',
  }});
}
