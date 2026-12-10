import { NextResponse } from 'next/server';
import { forgetMemory, updateRecord } from '@/lib/memory';
import { MEMORY_STATUSES, type MemoryStatus } from '@/lib/memory/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Retire or edit one belief.
 *
 * There is no DELETE here on purpose: a belief that was acted on stays on
 * record even once it stops being believed, so "why did it think that" always
 * has an answer. Retiring takes it out of recall; nothing removes the row.
 */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    const projectSlug = typeof body.projectSlug === 'string' && body.projectSlug ? body.projectSlug : undefined;

    if (body.forget === true) {
      const record = await forgetMemory(id, projectSlug);
      if (!record) return NextResponse.json({ error: `No memory with id ${id}` }, { status: 404 });
      return NextResponse.json({ ok: true, record });
    }

    const patch: Parameters<typeof updateRecord>[1] = {};
    if (typeof body.claim === 'string' && body.claim.trim()) patch.claim = body.claim.trim();
    if (typeof body.why === 'string') patch.why = body.why.trim() || undefined;
    if (isStatus(body.status)) patch.status = body.status;
    for (const key of ['importance', 'confidence', 'volatility'] as const) {
      if (typeof body[key] === 'number') patch[key] = Math.min(1, Math.max(0, body[key]));
    }
    if (!Object.keys(patch).length) {
      return NextResponse.json({ error: 'Nothing to update' }, { status: 400 });
    }

    const record = await updateRecord(id, patch, projectSlug);
    if (!record) return NextResponse.json({ error: `No memory with id ${id}` }, { status: 404 });
    return NextResponse.json({ ok: true, record });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'Could not update memory' }, { status: 500 });
  }
}

function isStatus(value: unknown): value is MemoryStatus {
  return typeof value === 'string' && (MEMORY_STATUSES as readonly string[]).includes(value);
}
