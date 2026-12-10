import { NextResponse } from 'next/server';
import { readBrainPreferences, writeBrainPreferences } from '@/lib/perspectives/preferences';
import { isTrustedPerspectiveMutation } from '@/lib/perspectives/request-security';
import { deletePerspective, isBuiltInPerspective, readPerspective } from '@/lib/perspectives/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const perspective = readPerspective(id);
  if (!perspective) return NextResponse.json({ error: 'Brain not found.' }, { status: 404 });
  return NextResponse.json(perspective, { headers: { 'Cache-Control': 'no-store' } });
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isTrustedPerspectiveMutation(req)) return NextResponse.json({ error: 'Brain changes must come from Cortex.' }, { status: 403 });
  const { id } = await params;
  if (isBuiltInPerspective(id)) return NextResponse.json({ error: 'Default Brains cannot be deleted.' }, { status: 409 });
  if (!deletePerspective(id)) return NextResponse.json({ error: 'Brain not found.' }, { status: 404 });
  const preferences = readBrainPreferences();
  writeBrainPreferences({ pinnedIds: preferences.pinnedIds.filter((pinnedId) => pinnedId !== id) });
  return NextResponse.json({ deleted: true });
}
