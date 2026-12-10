'use client';

import { useTranslations } from 'next-intl';
import { ACTIVE_PRODUCT_ID, ACTIVE_PRODUCT_PROFILE } from '@/lib/product/profile';

/** Name of the access pass (not the Builder Pass) in the running product. */
export const ACCESS_PASS_NAME = ACTIVE_PRODUCT_ID === 'w3i' ? 'W3I Access' : 'Cortex Pass';

/** `appstore` translator that fills {product} and {pass} for the running product. */
export function useProductT() {
  const t = useTranslations('appstore');
  return (key: string, values?: Record<string, string | number>) =>
    t(key as never, { product: ACTIVE_PRODUCT_PROFILE.marketingName, pass: ACCESS_PASS_NAME, ...values } as never);
}
