import { NextResponse } from 'next/server';
import { normalizeEngineKind } from '@/lib/engines';
import {
  ProjectTagError,
  projectTagSlug,
  readProjectTagAssignments,
  setProjectTagAssignment,
} from '@/lib/project-tags';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };
const MAX_QUERY_SLUGS = 5000;

function errorResponse(error: unknown) {
  const status = error instanceof ProjectTagError ? error.status : 500;
  return NextResponse.json({
    error: error instanceof Error ? error.message : 'Could not update the folder.',
  }, { status, headers: NO_STORE });
}

function requireProvider(value: unknown) {
  const provider = normalizeEngineKind(typeof value === 'string' ? value : undefined);
  if (!provider) throw new ProjectTagError('A valid local provider is required.');
  return provider;
}

/** POST { provider, slugs } reads the given folders; there is no list of every slug. */
export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => null);
    const provider = requireProvider(body?.provider);
    if (!Array.isArray(body?.slugs) || body.slugs.length > MAX_QUERY_SLUGS) throw new ProjectTagError('`slugs` must be a bounded array.');
    const assignments = readProjectTagAssignments(provider, body.slugs.map(projectTagSlug));
    return NextResponse.json({ assignments }, { headers: NO_STORE });
  } catch (error) { return errorResponse(error); }
}

/** PUT { provider, slug, tagId?, color? } changes one folder; null clears a field. */
export async function PUT(req: Request) {
  try {
    const body = await req.json().catch(() => null);
    const provider = requireProvider(body?.provider);
    const assignment = setProjectTagAssignment(provider, body?.slug, { tagId: body?.tagId, color: body?.color });
    return NextResponse.json({ assignment }, { headers: NO_STORE });
  } catch (error) { return errorResponse(error); }
}
