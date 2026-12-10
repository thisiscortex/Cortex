import { isMessengerApp } from '../messengers/runtime';
import { requestMandatoryApproval } from '../approval-registry';
import { requireActiveAppStoreSubscription } from '../appstore-subscription';
import { appStoreLifecycleCatalog, findLifecycleApp } from './lifecycle-catalog';
import { checkLifecycleUpdate, performLifecycleAction, readLifecycleBackend } from './lifecycle-backend';
import { createLifecycleJob, failLifecycleJob, readLifecycleJob, updateLifecycleJob, waitForLifecycleJob } from './lifecycle-jobs';
import { AppStoreLifecycleError, type AppStoreLifecycleAction, type AppStoreJob } from './lifecycle-contract';

export interface AppStoreTurnAuthority { origin: string; turnId: string; isActive: () => boolean }

export async function listLifecycleApps(args: Record<string, unknown>) {
  const catalog = await appStoreLifecycleCatalog();
  const query = String(args.query || '').toLowerCase();
  const matched = catalog.apps.filter((app) => `${app.id} ${app.name}`.toLowerCase().includes(query));
  const offset = Number(args.offset || 0);
  const limit = Number(args.limit || 50);
  return { apps: matched.slice(offset, offset + limit), total: matched.length, nextOffset: offset + limit < matched.length ? offset + limit : null, catalogUnavailable: catalog.catalogUnavailable };
}

export async function lifecycleStatus(authority: AppStoreTurnAuthority, args: Record<string, unknown>) {
  const appId = String(args.appId);
  const operationId = typeof args.operationId === 'string' ? args.operationId : undefined;
  // Validate the operation identity before any potentially slow catalog read.
  const operation = readLifecycleJob(appId, operationId);
  if (operationId && args.waitMs) await waitForLifecycleJob(appId, operationId, Number(args.waitMs));
  let app;
  try { app = await findLifecycleApp(appId); }
  catch (error) {
    if (!operation || !(error instanceof AppStoreLifecycleError) || error.code !== 'app_not_found') throw error;
    // A successfully removed app can disappear from an offline catalog. Its
    // exact operation still remains readable; absence alone is not success.
    return { app: { id: appId, catalogUnavailable: true }, operation: readLifecycleJob(appId, operationId) };
  }
  const state = await readLifecycleBackend(authority.origin, app);
  return { app: { ...app, ...state }, operation: readLifecycleJob(appId, operationId),
    ...(args.checkUpdates === true ? { update: await checkLifecycleUpdate(authority.origin, appId) } : {}) };
}

export async function startLifecycleAction(authority: AppStoreTurnAuthority, appId: string, action: AppStoreLifecycleAction) {
  const app = await findLifecycleApp(appId);
  if (!app.actions.includes(action)) throw new AppStoreLifecycleError('unsupported_action', 'This app does not support that action. Use the actions returned by appstore_list.', 409);
  if (!app.available && !app.installed) throw new AppStoreLifecycleError('app_unavailable', 'This app is not available for installation.', 409);
  if (!authority.isActive()) throw new AppStoreLifecycleError('turn_ended', 'The authorizing turn has ended.', 403);
  if (action === 'update' && app.installState !== 'installed') throw new AppStoreLifecycleError('app_not_installed', 'Update requires an installed app receipt. Use install for a new app.', 409);
  const operation = createLifecycleJob(appId, action);
  // The approval and installer outlive this HTTP response, not their owning
  // turn authority. Once started, the existing installer owns safe completion.
  void (async () => {
    try {
      if (action !== 'uninstall') await requireActiveAppStoreSubscription();
      if (!authority.isActive()) throw new AppStoreLifecycleError('turn_ended', 'The authorizing turn has ended.', 403);
      const destructive = action === 'uninstall' && app.backend !== 'flag' && app.backend !== 'builder';
      const decision = await requestMandatoryApproval(authority.turnId, {
        kind: 'tool', title: `${action[0].toUpperCase() + action.slice(1)} ${app.name}?`,
        command: `cortex.appstore_${action} ${app.id}`,
        reason: isMessengerApp(app.id)
          ? 'Cortex will stop the messenger before changing its runtime. Uninstall disables auto-reply and retains login, persona and workspaces; use Unlink to remove login.'
          : destructive
          ? 'The existing uninstaller may permanently delete the app’s managed data, accounts, settings and credentials. Shared downloaded models are retained.'
          : 'Cortex will run this app’s existing App Store lifecycle and entitlement checks.',
        body: `App: ${app.name} (${app.id})\nAction: ${action}\n${action === 'update' || action === 'repair' ? 'The existing installer controls data preservation and rollback.' : ''}`,
        signature: `appstore:${operation.id}`, source: 'provider-mcp',
      });
      if (decision !== 'allow') throw new AppStoreLifecycleError('approval_denied', 'Not approved.', 403);
      if (!authority.isActive()) throw new AppStoreLifecycleError('turn_ended', 'The authorizing turn has ended.', 403);
      updateLifecycleJob(operation, { state: 'running' });
      await performLifecycleAction(authority.origin, app, action, (progress, restartRequired) => {
        updateLifecycleJob(operation, { progress, ...(restartRequired ? { restartRequired: true } : {}) });
      });
      updateLifecycleJob(operation, { state: 'succeeded', progress: 100 });
    } catch (error) { failLifecycleJob(operation, error); }
  })();
  return { app, operation: readLifecycleJob(appId, operation.id) as AppStoreJob,
    message: 'The action is queued for approval. Use appstore_status with this operation id; only succeeded confirms completion.' };
}
