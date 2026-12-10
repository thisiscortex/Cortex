import { NextResponse } from 'next/server';
import { readBrainPreferences, writeBrainPreferences } from '@/lib/perspectives/preferences';
import { isTrustedPerspectiveMutation } from '@/lib/perspectives/request-security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try { return NextResponse.json(readBrainPreferences(), { headers: { 'Cache-Control': 'no-store' } }); }
  catch { return NextResponse.json({ error: 'Could not read Brain preferences.' }, { status: 500 }); }
}

export async function PUT(request: Request) {
  if (!isTrustedPerspectiveMutation(request)) return NextResponse.json({ error: 'Brain changes must come from Cortex.' }, { status: 403 });
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body) || (body.migrateOnly !== undefined && typeof body.migrateOnly !== 'boolean')) return NextResponse.json({ error: 'Invalid Brain preferences.' }, { status: 400 });
  const { migrateOnly, ...patch } = body;
  try { return NextResponse.json(writeBrainPreferences(patch, migrateOnly === true), { headers: { 'Cache-Control': 'no-store' } }); }
  catch { return NextResponse.json({ error: 'Could not update Brain preferences. Check IDs and view.' }, { status: 400 }); }
}
