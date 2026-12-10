import path from 'path';
import { ACTIVE_PRODUCT_PROFILE } from '@/lib/product/profile';
import { productPortRange, type ProductPortMode } from '@/lib/product/port-policy';
import { atomicWriteJson, assertSafeAppId, readJsonFile } from './fs';
import { APPS_ROOT } from './paths';
import { EngineError } from './engine/types';

export const APP_PORT_BLOCK_SIZE = 16;
export const APP_PORT_LEASES_FILE = path.join(APPS_ROOT, 'port-leases.json');

interface PortLeaseState {
  schemaVersion: 1;
  productId: string;
  leases: Record<ProductPortMode, Record<string, number>>;
}

const RESERVED_PRODUCTION_APP_IDS = Object.freeze([
  'postiz',
  'openbot',
  'comp-crm',
  'crucix',
  'dopamine-hyperliquid',
]);

function hashAppId(value: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function reservedProductionLeases(): Record<string, number> {
  const range = productPortRange(ACTIVE_PRODUCT_PROFILE, 'appStore', 'production');
  const blockCount = Math.floor((range[1] - range[0] + 1) / APP_PORT_BLOCK_SIZE);
  const leases: Record<string, number> = {};
  const used = new Set<number>();
  for (const appId of RESERVED_PRODUCTION_APP_IDS) {
    const first = hashAppId(appId) % blockCount;
    for (let offset = 0; offset < blockCount; offset += 1) {
      const start = range[0] + ((first + offset) % blockCount) * APP_PORT_BLOCK_SIZE;
      if (used.has(start)) continue;
      leases[appId] = start;
      used.add(start);
      break;
    }
  }
  return leases;
}

function emptyState(): PortLeaseState {
  return {
    schemaVersion: 1,
    productId: ACTIVE_PRODUCT_PROFILE.id,
    leases: { development: {}, production: reservedProductionLeases() },
  };
}

function readState(filePath = APP_PORT_LEASES_FILE): PortLeaseState {
  const raw = readJsonFile<Partial<PortLeaseState>>(filePath, 256 * 1024);
  if (!raw) return emptyState();
  if (raw.schemaVersion !== 1 || raw.productId !== ACTIVE_PRODUCT_PROFILE.id) {
    throw new EngineError(
      'The App Store port lease belongs to another product or version. Restore the correct product state before installing the app.',
      'port_lease_product_mismatch',
    );
  }
  const state = emptyState();
  const rangeByMode = {
    development: productPortRange(ACTIVE_PRODUCT_PROFILE, 'appStore', 'development'),
    production: productPortRange(ACTIVE_PRODUCT_PROFILE, 'appStore', 'production'),
  } as const;
  for (const mode of ['development', 'production'] as const) {
    const range = rangeByMode[mode];
    const used = new Set<number>(Object.values(state.leases[mode]));
    const rows = raw.leases?.[mode];
    if (!rows || typeof rows !== 'object' || Array.isArray(rows)) continue;
    for (const [appId, start] of Object.entries(rows)) {
      if (state.leases[mode][appId] !== undefined) continue;
      if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(appId)
        || !Number.isInteger(start)
        || start < range[0]
        || start + APP_PORT_BLOCK_SIZE - 1 > range[1]
        || (start - range[0]) % APP_PORT_BLOCK_SIZE !== 0
        || used.has(start)) continue;
      state.leases[mode][appId] = start;
      used.add(start);
    }
  }
  return state;
}

export function appPortBlock(
  appId: string,
  mode: ProductPortMode,
  filePath = APP_PORT_LEASES_FILE,
): [number, number] {
  const id = assertSafeAppId(appId);
  const range = productPortRange(ACTIVE_PRODUCT_PROFILE, 'appStore', mode);
  const blockCount = Math.floor((range[1] - range[0] + 1) / APP_PORT_BLOCK_SIZE);
  if (blockCount < 1) {
    throw new EngineError('The product has no App Store port blocks configured.', 'no_app_port_blocks');
  }
  const state = readState(filePath);
  const existing = state.leases[mode][id];
  if (existing !== undefined) return [existing, existing + APP_PORT_BLOCK_SIZE - 1];

  const used = new Set(Object.values(state.leases[mode]));
  const first = hashAppId(id) % blockCount;
  for (let offset = 0; offset < blockCount; offset += 1) {
    const index = (first + offset) % blockCount;
    const start = range[0] + index * APP_PORT_BLOCK_SIZE;
    if (used.has(start)) continue;
    state.leases[mode][id] = start;
    atomicWriteJson(filePath, state);
    return [start, start + APP_PORT_BLOCK_SIZE - 1];
  }
  throw new EngineError(
    `Every ${ACTIVE_PRODUCT_PROFILE.marketingName} ${mode} App Store port block is reserved. Contact support before installing another managed app.`,
    'no_free_app_port_block',
  );
}

export function managedAppServicePorts<const ServiceId extends string>(
  appId: string,
  serviceIds: readonly ServiceId[],
  mode: ProductPortMode = 'production',
): Record<ServiceId, number> {
  if (serviceIds.length === 0 || serviceIds.length > APP_PORT_BLOCK_SIZE
    || new Set(serviceIds).size !== serviceIds.length) {
    throw new EngineError(
      `An app may reserve between 1 and ${APP_PORT_BLOCK_SIZE} uniquely named services.`,
      'invalid_app_port_services',
    );
  }
  const [start] = appPortBlock(appId, mode);
  return Object.fromEntries(serviceIds.map((serviceId, index) => [serviceId, start + index])) as Record<ServiceId, number>;
}
