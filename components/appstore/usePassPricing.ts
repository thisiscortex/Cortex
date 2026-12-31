'use client';

import { useEffect, useState } from 'react';
import { ACTIVE_PRODUCT_ID } from '@/lib/product/profile';

interface PassPrice { currency: string; price: number; trialDays: number }

/** Shown until the real prices arrive, and when they can't be read. */
const FALLBACK: Record<'cortex' | 'w3i', { access: PassPrice; builder: PassPrice }> = {
  cortex: {
    access: { currency: 'USD', price: 9, trialDays: 7 },
    builder: { currency: 'USD', price: 99, trialDays: 0 },
  },
  w3i: {
    access: { currency: 'USD', price: 29.99, trialDays: 0 },
    builder: { currency: 'USD', price: 149.99, trialDays: 0 },
  },
};

export type BillingInterval = 'month' | 'year';

export interface YearlyPriceView {
  price: string;
  /** What a year costs less than twelve monthly payments. */
  saved: string;
  /** That saving in whole monthly payments. */
  monthsFree: number;
}

export interface PassPricingView {
  /** `null` until the service reports a yearly plan; checkout cannot sell one before that. */
  builderYearly: YearlyPriceView | null;
  access: string;
  builder: string;
  /** Both passes bought separately. */
  combined: string;
  /** What the Builder Pass saves against buying both. */
  saved: string;
  /** Free-trial days of the access pass; 0 when it has none. */
  accessTrialDays: number;
  /** The Builder Pass is cheaper than both together (only then is a strike-through honest). */
  discounted: boolean;
}

function money(price: number, currency: string): string {
  const whole = Math.abs(price - Math.round(price)) < 0.005;
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      minimumFractionDigits: whole ? 0 : 2,
      maximumFractionDigits: whole ? 0 : 2,
    }).format(price);
  } catch {
    return `${price}`;
  }
}

interface Prices { access: PassPrice; builder: PassPrice; builderYearly?: PassPrice | null }

let loaded: Promise<Prices | null> | null = null;

function load(): Promise<Prices | null> {
  loaded ??= fetch('/api/appstore/pricing', { cache: 'no-store' })
    .then((res) => (res.ok ? res.json() : null))
    .then((data) => {
      const pricing = data?.pricing;
      if (!pricing?.access || !pricing?.builder) return null;
      return pricing as Prices;
    })
    .catch(() => null)
    // A failed lookup is retried on the next mount instead of sticking.
    .then((value) => { if (!value) loaded = null; return value; });
  return loaded;
}

/** The access and Builder Pass prices, formatted; real ones from Whop, the fallback before that. */
export function usePassPricing(): PassPricingView {
  const [prices, setPrices] = useState<Prices>(FALLBACK[ACTIVE_PRODUCT_ID]);
  useEffect(() => {
    let alive = true;
    void load().then((value) => { if (alive && value) setPrices(value); });
    return () => { alive = false; };
  }, []);
  const { access, builder, builderYearly } = prices;
  const yearlySaved = builderYearly && builderYearly.currency === builder.currency
    ? builder.price * 12 - builderYearly.price
    : 0;
  const sameCurrency = access.currency === builder.currency;
  const combinedValue = access.price + builder.price;
  const savedValue = combinedValue - builder.price;
  return {
    builderYearly: builderYearly && yearlySaved > 0
      ? {
        price: money(builderYearly.price, builderYearly.currency),
        saved: money(yearlySaved, builderYearly.currency),
        monthsFree: Math.round(yearlySaved / builder.price),
      }
      : null,
    access: money(access.price, access.currency),
    builder: money(builder.price, builder.currency),
    combined: sameCurrency ? money(combinedValue, builder.currency) : '',
    saved: sameCurrency ? money(savedValue, builder.currency) : '',
    accessTrialDays: access.trialDays,
    discounted: sameCurrency && savedValue > 0,
  };
}
