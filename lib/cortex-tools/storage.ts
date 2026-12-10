import { deleteModel, ModelInUseError } from '@/lib/models/delete';
import { ModelDownloadError } from '@/lib/models/download';
import { buildModelInventory } from '@/lib/models/inventory';
import { cleanupFor } from '@/lib/storage/cleanup-providers';
import { CleanupBusyError, CleanupPreviewExpiredError } from '@/lib/storage/claude-cleanup';
import type { CleanupProvider } from '@/lib/storage/types';
import { getStorageUsage, invalidateStorageUsage } from '@/lib/storage/scan';
import { CortexToolError, type CortexToolArguments } from './contract';

const MAX_MODELS = 100;

/**
 * Settings > Storage for an agent. Same code paths as the panel: usage is the
 * panel's summary, session cleanup is preview -> single-use token -> run, and a
 * model delete refuses a model something still uses unless `force` is set.
 * Arguments are ids and tokens only, so nothing here can name a path.
 */
export async function controlStorage(tool: string, args: CortexToolArguments, isActive: () => boolean): Promise<Record<string, unknown>> {
  if (!isActive()) throw new CortexToolError('turn_ended', 'The authorizing turn ended.', 403);
  try {
    switch (tool) {
      case 'storage_usage':
        return { usage: await getStorageUsage({ refresh: args.refresh === true }) };
      case 'storage_models_list': {
        const inventory = await buildModelInventory();
        const models = inventory.models.slice(0, MAX_MODELS).map((model) => ({
          key: model.key,
          name: model.displayName,
          store: model.store,
          bytes: model.totalBytes,
          duplicateBytes: model.duplicateBytes,
          consumers: model.consumers,
          claim: model.claim,
        }));
        return { totals: inventory.totals, stores: inventory.stores.map(({ store, exists, totalBytes }) => ({ store, exists, totalBytes })), models, truncated: inventory.models.length > models.length };
      }
      case 'storage_session_cleanup_preview':
        return { provider: args.provider, preview: await cleanupFor(args.provider as CleanupProvider).preview(args.olderThanDays as 30 | 60 | 90) };
      case 'storage_session_cleanup_run': {
        if (!isActive()) throw new CortexToolError('turn_ended', 'The authorizing turn ended.', 403);
        return { provider: args.provider, result: await cleanupFor(args.provider as CleanupProvider).run(String(args.token)) };
      }
      case 'storage_model_delete': {
        if (!isActive()) throw new CortexToolError('turn_ended', 'The authorizing turn ended.', 403);
        const result = await deleteModel(String(args.key), { force: args.force === true });
        invalidateStorageUsage();
        return { deleted: { key: result.key, freedBytes: result.freedBytes, removedCopies: result.deletedPaths.length, skippedCopies: result.skippedPaths.length } };
      }
      default:
        throw new CortexToolError('unknown_tool', 'Unknown storage tool.');
    }
  } catch (error) {
    if (error instanceof CortexToolError) throw error;
    if (error instanceof ModelInUseError) {
      const users = error.consumers.map((c) => `${c.kind}:${c.id}`).join(', ');
      throw new CortexToolError('model_in_use', `This model is still used by ${users}. Ask the user, and retry with force only if they confirm.`, 409);
    }
    if (error instanceof ModelDownloadError) throw new CortexToolError(error.code, error.message, error.code === 'model_not_found' ? 404 : 409);
    if (error instanceof CleanupPreviewExpiredError) throw new CortexToolError('preview_expired', error.message, 409);
    if (error instanceof CleanupBusyError) throw new CortexToolError('busy', error.message, 409);
    throw error;
  }
}
