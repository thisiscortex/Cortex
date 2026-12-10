import { NextResponse } from 'next/server';
import { normalizeEngineKind } from '@/lib/engines';
import { moveProjectPin, ProjectPinError, setProjectPinned } from '@/lib/project-pins';
import { readSessionCatalog } from '@/lib/session-catalog/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_IDENTITY_LENGTH = 512;
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

function projectSlug(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_IDENTITY_LENGTH
    || CONTROL_CHARACTERS.test(value)) {
    throw new ProjectPinError('A valid project slug is required.');
  }
  return value;
}

function errorResponse(error: unknown) {
  const status = error instanceof ProjectPinError ? error.status : 500;
  return NextResponse.json({
    error: error instanceof Error ? error.message : 'Could not update the pinned project.',
  }, { status, headers: { 'Cache-Control': 'no-store' } });
}

/** PUT { provider, slug, pinned } or { provider, slug, before } changes one visible project's display preference. */
export async function PUT(req: Request) {
  try {
    const body = await req.json().catch(() => null);
    const provider = normalizeEngineKind(body?.provider);
    if (!provider) throw new ProjectPinError('A valid local provider is required.');
    const move = body?.before !== undefined;
    if (!move && typeof body?.pinned !== 'boolean') throw new ProjectPinError('`pinned` must be a boolean.');
    const slug = projectSlug(body.slug);
    const snapshot = readSessionCatalog(provider);
    const before = move && body.before !== null ? projectSlug(body.before) : null;
    if (!snapshot?.rows.some((row) => row.slug === slug) || (before && !snapshot.rows.some((row) => row.slug === before))) {
      throw new ProjectPinError('The project is no longer available.', 404);
    }

    const target = (move ? moveProjectPin(provider, slug, before) : setProjectPinned(provider, slug, body.pinned))
      .find((pin) => pin.slug === slug);
    return NextResponse.json({
      slug,
      pinned: !!target,
      pinnedAt: target?.pinnedAt ?? null,
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return errorResponse(error);
  }
}
