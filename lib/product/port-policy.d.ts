import type { ProductProfile } from './types';

export type ProductPortSurface = 'desktop' | 'appStore';
export type ProductPortMode = 'development' | 'production';
export type ProductPortRange = readonly [number, number];

export const PORT_SURFACES: readonly ProductPortSurface[];
export const PORT_MODES: readonly ProductPortMode[];
export function assertPortRange(value: unknown, label: string): ProductPortRange;
export function validateProductPortPolicy(profile: ProductProfile, source?: string): ProductProfile['loopbackPorts'];
export function productPortRange(
  profile: ProductProfile,
  surface: ProductPortSurface,
  mode: ProductPortMode,
): ProductPortRange;
export function assertDisjointProductPortPolicies(profiles: readonly ProductProfile[]): void;
export function portInRange(port: number, range: ProductPortRange): boolean;
