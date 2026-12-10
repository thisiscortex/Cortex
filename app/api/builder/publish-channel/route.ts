import { builderPublishChannel } from '@/lib/builder/product-channel';
import { setUseOwnBuild } from '@/lib/builder/store';
import { builderTarget } from '@/lib/builder/targets';
import { exactObject, withBuilder } from '@/lib/builder/guard';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  return withBuilder(async () => {
    const productId = new URL(req.url).searchParams.get('productId') || '';
    if (!/^[a-z][a-z0-9-]{0,63}$/.test(productId)) {
      throw new Error('A valid productId query parameter is required');
    }
    return { channel: builderPublishChannel(productId) };
  });
}

/** Explicit opt-in only. The renderer, not an agent, is the only intended
 *  caller — a Builder target existing must never redirect an install by
 *  itself, and MCP-driven toggles would blur that line. */
export async function POST(req: Request) {
  return withBuilder(async () => {
    const body = exactObject<{ targetId?: unknown; useOwnBuild?: unknown }>(
      await req.json().catch(() => ({})),
      ['targetId', 'useOwnBuild'],
    );
    const target = builderTarget(typeof body.targetId === 'string' ? body.targetId : '');
    if (!target) throw new Error(`Unknown Builder target "${String(body.targetId)}"`);
    const useOwnBuild = body.useOwnBuild === true;
    setUseOwnBuild(target.id, useOwnBuild);
    return { targetId: target.id, useOwnBuild };
  });
}
