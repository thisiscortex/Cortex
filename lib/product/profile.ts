import cortexProfile from '@/products/cortex/profile.json';
import w3iProfile from '@/products/w3i/profile.json';
import type { ProductId, ProductProfile } from './types';

const profiles: Readonly<Record<ProductId, ProductProfile>> = Object.freeze({
  cortex: cortexProfile as ProductProfile,
  w3i: w3iProfile as ProductProfile,
});

function productIdFromEnvironment(): ProductId {
  const value = process.env.NEXT_PUBLIC_APP_PRODUCT_ID || process.env.APP_PRODUCT_ID || 'cortex';
  if (value !== 'cortex' && value !== 'w3i') throw new Error(`Unsupported APP_PRODUCT_ID: ${value}`);
  return value;
}

export const ACTIVE_PRODUCT_ID = productIdFromEnvironment();
export const ACTIVE_PRODUCT_PROFILE = profiles[ACTIVE_PRODUCT_ID];
export { profiles as PRODUCT_PROFILES };
