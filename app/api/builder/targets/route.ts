import { BUILDER_TARGETS, builderTarget } from '@/lib/builder/targets';
import { exactObject, withBuilder } from '@/lib/builder/guard';
import { builderState, setActiveTargetId } from '@/lib/builder/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Token-free, curated summary of what Builder can clone/develop/release.
 *  Never includes anything workspace- or credential-shaped. */
function publicTarget(target: (typeof BUILDER_TARGETS)[number]) {
  return {
    id: target.id,
    displayName: target.displayName,
    productId: target.productId,
    hasDev: Boolean(target.dev),
    capabilities: target.preflight.capabilities,
  };
}

export async function GET() {
  return withBuilder(async () => ({
    targets: BUILDER_TARGETS.map(publicTarget),
    activeTargetId: builderState().activeTargetId,
  }));
}

/** Validates a target id against the compiled-in registry, then makes it the
 *  active target: the one lib/builder/workspace.ts's activeBuilderTarget()
 *  resolves to for every later call (workspace repair, develop-run, status)
 *  that doesn't name a target explicitly. The id is never taken as anything
 *  other than an exact match against the registry — never a path or URL. */
export async function POST(req: Request) {
  return withBuilder(async () => {
    const body = exactObject<{ id?: unknown }>(await req.json().catch(() => ({})), ['id']);
    const id = typeof body.id === 'string' ? body.id : '';
    const target = builderTarget(id);
    if (!target) {
      const error = new Error(`Unknown Builder target "${id}"`) as Error & { code?: string };
      error.code = 'UNKNOWN_TARGET';
      throw error;
    }
    setActiveTargetId(target.id);
    return { target: publicTarget(target), activeTargetId: target.id };
  });
}
