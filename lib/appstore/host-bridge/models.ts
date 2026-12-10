import type { AppModelDeclaration } from '../manifest-models';
import { ModelDownloadError } from '../../models/download';
import { ensureModel, isModelBusy } from '../../models/ensure';
import { buildModelInventory } from '../../models/inventory';
import { leaseOllama, releaseOllamaLeaseFor } from '../../models/ollama-service';
import { HostCallError, type HostCallContext, type HostHandlers } from './capabilities';

/**
 * App API 1.9's model boundary.
 *
 * The manifest is the allowlist: an app supplies only its short declaration
 * id, never a URL, hash, repository or store path. That keeps a permission to
 * use declared shared weights from becoming a general-purpose host downloader.
 */

function declaredModel(
  models: readonly AppModelDeclaration[],
  params: Record<string, unknown>,
): AppModelDeclaration {
  const modelId = params.modelId;
  if (typeof modelId !== 'string' || !/^[a-z0-9][a-z0-9-]{0,31}$/.test(modelId)) {
    throw new HostCallError('The model id is invalid.', 'invalid_model_id', 400);
  }
  const model = models.find((candidate) => candidate.id === modelId);
  if (!model) {
    throw new HostCallError('That model is not declared by this app.', 'model_not_declared', 404);
  }
  return model;
}

function requireLeaseId(params: Record<string, unknown>): string {
  const leaseId = params.leaseId;
  if (typeof leaseId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(leaseId)) {
    throw new HostCallError('The Ollama lease id is invalid.', 'invalid_ollama_lease', 400);
  }
  return leaseId;
}

/** Handlers bound to one app's parsed manifest and authenticated grant. */
export function appModelHandlers(appId: string, models: readonly AppModelDeclaration[]): HostHandlers {
  const consumerFor = (context: HostCallContext) => {
    if (context.appId !== appId) {
      throw new HostCallError('The app identity does not match this model declaration.', 'host_identity_mismatch', 500);
    }
    return { kind: 'app' as const, id: appId };
  };
  return {
    'models.ensure': async (params, context) => {
      const model = declaredModel(models, params);
      try {
        const result = await ensureModel(model.spec, consumerFor(context), { signal: context.signal });
        return { id: model.id, required: model.required, ...result };
      } catch (error) {
        if (error instanceof ModelDownloadError) {
          throw new HostCallError(error.message, error.code, 422);
        }
        throw error;
      }
    },

    'models.status': async (params) => {
      const model = declaredModel(models, params);
      const inventory = await buildModelInventory();
      const entry = inventory.models.find((candidate) => candidate.key === model.key);
      return {
        id: model.id,
        key: model.key,
        required: model.required,
        declaredSizeBytes: model.sizeBytes,
        busy: isModelBusy(model.key),
        present: Boolean(entry?.locations.some((location) => location.scope === 'shared')),
        path: entry?.locations.find((location) => location.scope === 'shared')?.path ?? null,
        sizeBytes: entry?.locations
          .filter((location) => location.scope === 'shared')
          .reduce((total, location) => total + location.sizeBytes, 0) ?? 0,
      };
    },

    'ollama.lease': async (_params, context) => leaseOllama(consumerFor(context)),

    'ollama.release': (params, context) => {
      const leaseId = requireLeaseId(params);
      if (!releaseOllamaLeaseFor(leaseId, consumerFor(context))) {
        throw new HostCallError('That Ollama lease is not active for this app.', 'ollama_lease_not_found', 404);
      }
      return { leaseId, released: true };
    },
  };
}
