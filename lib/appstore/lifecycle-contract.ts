export const APPSTORE_LIFECYCLE_ACTIONS = ['install', 'update', 'uninstall', 'repair'] as const;
export type AppStoreLifecycleAction = typeof APPSTORE_LIFECYCLE_ACTIONS[number];
export type AppStoreLifecycleBackend = 'script' | 'flag' | 'builder' | 'ai-trader';
export type AppStoreJobState = 'awaiting_approval' | 'running' | 'succeeded' | 'failed' | 'unknown';

export interface LifecycleApp {
  id: string;
  name: string;
  available: boolean;
  installed: boolean;
  installState: string;
  version: string | null;
  backend: AppStoreLifecycleBackend;
  actions: AppStoreLifecycleAction[];
}

export interface AppStoreJob {
  diagnosticContext?: import('@/lib/self-debug/features').FeatureRecord;
  id: string;
  appId: string;
  action: AppStoreLifecycleAction;
  state: AppStoreJobState;
  progress: number;
  createdAt: number;
  updatedAt: number;
  error: { code: string; message: string } | null;
  restartRequired: boolean;
}

export class AppStoreLifecycleError extends Error {
  constructor(readonly code: string, message: string, readonly status = 400) { super(message); }
}

const PUBLIC_ERRORS: Record<string, string> = {
  subscription_required: 'An active App Store subscription is required. Open the App Store to check access.',
  subscription_unavailable: 'App Store subscription verification is unavailable. Try again later.',
  already_current: 'This app is already at the offered version.',
  unsupported_action: 'This app does not support that lifecycle action.',
  app_not_installed: 'Update requires an installed app receipt. Install the app first or repair its existing installation.',
  operation_in_progress: 'Another operation for this app is already running.',
  service_busy: 'The app has active work. Stop that work before changing its installation.',
  service_shutdown_probe_failed: 'Cortex could not safely verify whether the app can stop.',
  desktop_lifecycle_required: 'This operation requires the Cortex desktop app.',
  registry_package_incompatible: 'Update Cortex before installing this app.',
  registry_package_not_found: 'The signed registry does not contain this app.',
  registry_unavailable: 'The signed App Store registry is unavailable.',
  registry_signature_invalid: 'The App Store registry signature could not be verified.',
  operation_recovery_required: 'The app needs recovery in the App Store before another operation.',
  approval_denied: 'The App Store action was not approved.',
  turn_ended: 'The authorizing Cortex turn ended before the operation started.',
  operation_unverified: 'The installer response could not be verified. Check App Store status before retrying; the operation may still be running.',
  install_readback_failed: 'The installer finished but the expected installation state could not be confirmed.',
};

/** Never send installer stderr, paths, credentials, or arbitrary upstream messages to a model. */
export function publicLifecycleError(error: unknown): { code: string; message: string } {
  const code = (error as { code?: unknown })?.code;
  return typeof code === 'string' && Object.hasOwn(PUBLIC_ERRORS, code)
    ? { code, message: PUBLIC_ERRORS[code] }
    : { code: 'appstore_operation_failed', message: 'The App Store operation failed. Open the app card for its installation diagnostics.' };
}

export function validateAppStoreTool(value: unknown): { tool: string; args: Record<string, unknown> } {
  const fail = () => { throw new AppStoreLifecycleError('invalid_request', 'Invalid App Store tool arguments.'); };
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail();
  const body = value as Record<string, unknown>;
  if (Object.keys(body).some((key) => !['tool', 'arguments'].includes(key))) return fail();
  const names = ['appstore_list', 'appstore_status', ...APPSTORE_LIFECYCLE_ACTIONS.map((action) => `appstore_${action}`)];
  if (typeof body.tool !== 'string' || !names.includes(body.tool)) return fail();
  const args = body.arguments ?? {};
  if (!args || typeof args !== 'object' || Array.isArray(args)) return fail();
  const a = args as Record<string, unknown>;
  const allowed = body.tool === 'appstore_list' ? ['query', 'offset', 'limit']
    : body.tool === 'appstore_status' ? ['appId', 'operationId', 'waitMs', 'checkUpdates'] : ['appId'];
  if (Object.keys(a).some((key) => !allowed.includes(key))) return fail();
  if (body.tool !== 'appstore_list' && (typeof a.appId !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(a.appId))) return fail();
  if (a.query !== undefined && (typeof a.query !== 'string' || a.query.length > 120)) return fail();
  for (const [key, min, max] of [['offset', 0, 10000], ['limit', 1, 100], ['waitMs', 0, 25000]] as const) {
    if (a[key] !== undefined && (!Number.isInteger(a[key]) || Number(a[key]) < min || Number(a[key]) > max)) return fail();
  }
  if (a.operationId !== undefined && (typeof a.operationId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(a.operationId))) return fail();
  if (a.checkUpdates !== undefined && typeof a.checkUpdates !== 'boolean') return fail();
  if (a.waitMs && !a.operationId) return fail();
  if (a.waitMs && a.checkUpdates) return fail();
  return { tool: body.tool, args: a };
}
