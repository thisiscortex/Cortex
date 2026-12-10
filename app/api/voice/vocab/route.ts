import fs from 'fs';
import path from 'path';
import { NextResponse } from 'next/server';
import { buildVoiceLexicon } from '@/lib/voice/vocab-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const cwd = new URL(req.url).searchParams.get('cwd');
  if (!cwd) return NextResponse.json({ entries: [] }, { headers: { 'Cache-Control': 'no-store' } });
  const root = path.resolve(cwd.replace(/^~(?=$|\/)/, process.env.HOME || ''));
  try {
    const stat = fs.statSync(root);
    if (!stat.isDirectory()) return NextResponse.json({ entries: [] }, { headers: { 'Cache-Control': 'no-store' } });
    return NextResponse.json({ entries: buildVoiceLexicon(root) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ entries: [] }, { headers: { 'Cache-Control': 'no-store' } });
  }
}
