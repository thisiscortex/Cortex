import { getScopedSessionSettings } from '@/lib/session-settings';
import { sessionCatalogHomeIdentity } from '@/lib/session-catalog/service';
import { slugToCwd } from '@/lib/sessions';
import { cortexBuilderEnabledForCwd } from '@/lib/cortex-builder-mcp';
import { targetForWorkspace } from '@/lib/builder/targets';
import { activeBuilderTarget } from '@/lib/builder/workspace';
import { targetWorkspacePath } from '@/lib/cortex-develop-source';
import { developRunOwnsPid } from '@/lib/builder/develop-run';
import { PRODUCT_PROFILES } from '@/lib/product/profile';
import type { EngineKind } from '@/lib/engines/types';
import { pointerContextEnabled } from './settings';
import { PointerContextHostError, presentPointerContext, requestElectronPointerContext } from './host';

export interface PointerContextTurn {
  provider: EngineKind;
  slug?: string;
  sessionId: string;
  startedAt: number;
}

export interface PointerContextArguments {
  fresh: boolean;
  includeWindowImage: boolean;
}

export function parsePointerContextArguments(value: unknown): PointerContextArguments {
  if (value === undefined || value === null) return { fresh: false, includeWindowImage: true };
  if (typeof value !== 'object' || Array.isArray(value)) throw new PointerContextHostError('invalid_arguments', 'Body must be an object.', 400);
  const input = value as Record<string, unknown>;
  if (Object.keys(input).some((key) => key !== 'fresh' && key !== 'includeWindowImage')) {
    throw new PointerContextHostError('invalid_arguments', 'Only fresh and includeWindowImage are accepted.', 400);
  }
  for (const key of ['fresh', 'includeWindowImage'] as const) {
    if (input[key] !== undefined && typeof input[key] !== 'boolean') throw new PointerContextHostError('invalid_arguments', `${key} must be a boolean.`, 400);
  }
  return { fresh: input.fresh === true, includeWindowImage: input.includeWindowImage !== false };
}

export function turnIsBuilderSession(turn: PointerContextTurn): boolean {
  const cwd = turn.slug ? slugToCwd(turn.slug) : null;
  const settings = getScopedSessionSettings({ provider: turn.provider, providerHomeKey: sessionCatalogHomeIdentity(turn.provider), sessionId: turn.sessionId });
  return cortexBuilderEnabledForCwd(cwd, settings.cortexBuilder);
}

/**
 * pointer_context for one turn: checks the session's switch, asks Electron for
 * the mark recorded when that turn's message was sent, and labels the window.
 */
export async function resolvePointerContextForTurn(turn: PointerContextTurn, args: PointerContextArguments) {
  const cwd = turn.slug ? slugToCwd(turn.slug) : null;
  const settings = getScopedSessionSettings({ provider: turn.provider, providerHomeKey: sessionCatalogHomeIdentity(turn.provider), sessionId: turn.sessionId });
  const builderSession = cortexBuilderEnabledForCwd(cwd, settings.cortexBuilder);
  if (!pointerContextEnabled(settings.pointerContext)) {
    throw new PointerContextHostError('disabled',
      'Pointer context is off for this session. The user can turn it back on in the composer\'s Tools menu (Pointer context / Contexte du pointeur); it applies from their next message.');
  }
  if (process.platform !== 'darwin') {
    throw new PointerContextHostError('unsupported_platform', 'Pointer context is available on macOS only.');
  }
  const context = await requestElectronPointerContext({ turnStartedAt: turn.startedAt, ...args });
  const target = builderSession ? (targetForWorkspace(cwd) ?? activeBuilderTarget()) : null;
  const presented = presentPointerContext(context, {
    ownBundleIds: Object.values(PRODUCT_PROFILES).map((profile) => profile.appId),
    developRunOwnsPid: (pid) => (target ? developRunOwnsPid(pid, target) : false),
    builderTarget: target ? { id: target.id, displayName: target.displayName, workspace: targetWorkspacePath(target) } : null,
  });
  console.log(JSON.stringify({
    event: 'pointer_context.resolved',
    provider: turn.provider,
    source: presented.source,
    isCortex: presented.app.isCortex,
    isBuilderDevRun: presented.app.isBuilderDevRun,
    element: presented.element !== null,
    images: presented.images.length,
    warnings: presented.warnings,
  }));
  return presented;
}
