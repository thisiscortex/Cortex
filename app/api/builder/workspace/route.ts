import { CORTEX_BUILDER_PRODUCT_ID } from '@/lib/appstore';
import { exactObject, jsonBody, withBuilder, withBuilderSetup } from '@/lib/builder/guard';
import { appendInstallLog, withInstallLog } from '@/lib/install-log';
import { syncTargetWorkspace } from '@/lib/cortex-develop-source';
import { activeBuilderTarget, developWorkspaceState } from '@/lib/builder/workspace';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 600;

export async function GET() {
  return withBuilder(async () => ({ workspace: await developWorkspaceState() }));
}

export async function POST(req: Request) {
  return withBuilderSetup(async () => {
    const body = exactObject<{ action?: string }>(await jsonBody(req), ['action']);
    if (body.action !== 'repair') throw new Error('Unknown workspace action');
    // Downloads the active target's source on first use and otherwise
    // fast-forwards it. Local edits and local commits are never discarded —
    // the sync reports the state it found and stops.
    const log: string[] = [];
    const target = activeBuilderTarget();
    const result = await withInstallLog(CORTEX_BUILDER_PRODUCT_ID, 'install', () => syncTargetWorkspace(target, (line) => {
      log.push(line);
      appendInstallLog(CORTEX_BUILDER_PRODUCT_ID, 'install', line);
    }));
    return { result, log: log.slice(-40), workspace: await developWorkspaceState(target) };
  });
}
