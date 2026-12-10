import { bridgeConfig } from '@/lib/observability/bridge';
import { readAppInstallState } from './state';

/**
 * Host-observed failures of an installed app's supervised processes.
 *
 * Only facts the host owns are sent: the app id and installed version from the
 * install record, the service id from the signed manifest, and an exit
 * classification. Never a log line, argument, path, port or environment value.
 * The Electron host re-applies the app policy, consent and per-app rate limit,
 * so this module is only the transport. Without the private bridge (web-only
 * Next, tests, W3I without a destination) it does nothing.
 */
export interface AppServiceReport {
  operation: 'startup' | 'process_exit' | 'process_crash' | 'health_failed';
  reason?: 'crashed' | 'killed' | 'abnormal-exit';
  exit_code?: number;
  code?: string;
  category?: 'operational';
}

export function reportAppServiceFailure(appId: string, serviceId: string, report: AppServiceReport): void {
  reportAppFailure(appId, 'app-service', report, serviceId);
}

export function reportAppMcpFailure(appId: string, code: 'mcp_startup_failed' | 'mcp_runtime_failed'): void {
  reportAppFailure(appId, 'app-mcp', {
    operation: code === 'mcp_startup_failed' ? 'startup' : 'process_exit',
    code,
  });
}

function reportAppFailure(appId: string, surface: 'app-service' | 'app-mcp', report: AppServiceReport, serviceId?: string): void {
  const bridge = bridgeConfig();
  if (!bridge) return;
  let version: string | null = null;
  try { version = readAppInstallState(appId).version; } catch { /* Report without a version. */ }
  const body = JSON.stringify({
    app_id: appId,
    ...(version ? { app_version: version } : {}),
    surface,
    ...(serviceId ? { service: serviceId } : {}),
    ...report,
  });
  void fetch(`${bridge.url}/app-event`, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(2000),
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bridge.token}` },
    body,
  }).catch(() => { /* Reporting must never affect the app's lifecycle. */ });
}
