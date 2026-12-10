import { NextResponse } from 'next/server';
import {
  createProjectTag,
  deleteProjectTag,
  ProjectTagError,
  readProjectTags,
  updateProjectTag,
} from '@/lib/project-tags';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };

function errorResponse(error: unknown) {
  const status = error instanceof ProjectTagError ? error.status : 500;
  return NextResponse.json({
    error: error instanceof Error ? error.message : 'Could not update the tag.',
  }, { status, headers: NO_STORE });
}

function tagsResponse() {
  return NextResponse.json({ tags: readProjectTags() }, { headers: NO_STORE });
}

/** The tag list and how many folders use each; it names no project. */
export async function GET() {
  try { return tagsResponse(); } catch (error) { return errorResponse(error); }
}

/** POST { name, color } adds one tag. */
export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => null);
    createProjectTag({ name: body?.name, color: body?.color });
    return tagsResponse();
  } catch (error) { return errorResponse(error); }
}

/** PATCH { id, name?, color? } edits one tag. */
export async function PATCH(req: Request) {
  try {
    const body = await req.json().catch(() => null);
    updateProjectTag(body?.id, { name: body?.name, color: body?.color });
    return tagsResponse();
  } catch (error) { return errorResponse(error); }
}

/** DELETE { id } removes one tag; its folders become untagged. */
export async function DELETE(req: Request) {
  try {
    const body = await req.json().catch(() => null);
    deleteProjectTag(body?.id);
    return tagsResponse();
  } catch (error) { return errorResponse(error); }
}
