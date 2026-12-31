'use client';

import { useState } from 'react';
import type { BillingInterval, PassPricingView } from './usePassPricing';

/** The billing period picked in an offer: yearly by default, monthly while no yearly plan is sold. */
export function useBillingInterval(pricing: PassPricingView) {
  const [picked, setPicked] = useState<BillingInterval>('year');
  const interval: BillingInterval = pricing.builderYearly ? picked : 'month';
  return [interval, setPicked] as const;
}
