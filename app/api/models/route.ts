import { NextResponse } from 'next/server';
import { deleteModel, ModelInUseError } from '@/lib/models/delete';
import { ModelDownloadError } from '@/lib/models/download';
import { buildModelInventory } from '@/lib/models/inventory';
import { invalidateStorageUsage } from '@/lib/storage/scan';
import { isTrustedModelsMutation } from '@/lib/models/request-security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const STATUS_BY_CODE: Record<string, number> = {
  spec_invalid: 400,
  delete_path_rejected: 403,
  model_not_found: 404,
  model_in_use: 409,
  model_busy: 409,
  delete_nothing_shared: 409,
  ollama_unavailable: 503,
};

/** Read-only inventory of every local model on this machine (shared stores + app-private copies). */
export async function GET() {
  try {
    return NextResponse.json(await buildModelInventory());
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'Could not scan local models' }, { status: 500 });
  }
}

/**
 * Delete one model from the shared stores. Body: `{ key, force? }`. A model
 * that is still claimed answers 409 with its consumers; the renderer shows
 * them and retries with `force` only after the user confirms again.
 */
export async function DELETE(req: Request) {
  if (!isTrustedModelsMutation(req)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  const body = await req.json().catch(() => null);
  if (!body || typeof body.key !== 'string') {
    return NextResponse.json({ error: 'key is required', code: 'spec_invalid' }, { status: 400 });
  }
  try {
    const result = await deleteModel(body.key, { force: body.force === true });
    invalidateStorageUsage();
    return NextResponse.json(result);
  } catch (e) {
    if (e instanceof ModelInUseError) {
      return NextResponse.json({ error: e.message, code: e.code, consumers: e.consumers }, { status: 409 });
    }
    if (e instanceof ModelDownloadError) {
      return NextResponse.json({ error: e.message, code: e.code }, { status: STATUS_BY_CODE[e.code] ?? 500 });
    }
    console.error('[models] delete failed', { key: body.key, error: e instanceof Error ? e.message : String(e) });
    return NextResponse.json({ error: 'Could not delete the model' }, { status: 500 });
  }
}
