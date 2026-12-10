import { appAgUiRuntime } from '@/lib/appstore/ag-ui/runtime';
import { createAppAgUiGateway } from '@/lib/appstore/ag-ui/transport';
import type { AppAgUiRunner } from '@/lib/appstore/ag-ui/contract';

type Gateway = ReturnType<typeof createAppAgUiGateway>;

// Next route bundles share one process but not always one module instance. Keep
// miniapp gateways on a global symbol so the shared per-app concurrency/cancel
// gate survives route recompilation just like the App Store host grants do.
const GATEWAYS_KEY = Symbol.for('cortex.installedApps.agUiGateways');
const gateways: Map<string, Gateway> = ((globalThis as Record<symbol, unknown>)[GATEWAYS_KEY]
  ??= new Map<string, Gateway>()) as Map<string, Gateway>;

export function installedAppAgUiGateway(appId: string, runner: AppAgUiRunner = appAgUiRuntime): Gateway {
  const existing = gateways.get(appId);
  if (existing) return existing;
  const gateway = createAppAgUiGateway({ appId, permissions: ['llm:invoke'] }, runner);
  gateways.set(appId, gateway);
  return gateway;
}

export function revokeInstalledAppAgUiGateway(appId: string): void {
  gateways.get(appId)?.close();
  gateways.delete(appId);
}
