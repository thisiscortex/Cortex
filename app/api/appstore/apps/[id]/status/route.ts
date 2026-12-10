import { getOperation } from '@/lib/appstore/engine/operations';
import { readAppInstallState } from '@/lib/appstore/state';
import { guard, json } from '../_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * What the Store card renders: the durable install state, plus the operation
 * running right now if there is one. Two different lifetimes, so two fields
 * rather than one merged status that would have to lie about one of them.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const checked = await guard(id);
  if (checked.failed) return checked.response;

  const { manifest } = checked.app;
  return json({
    id,
    name: manifest.name,
    kind: manifest.kind,
    version: manifest.version,
    trust: checked.app.trust,
    install: readAppInstallState(id),
    operation: getOperation(id),
  });
}
