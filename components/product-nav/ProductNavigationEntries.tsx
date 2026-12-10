'use client';

import { useMemo, type CSSProperties } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { productExtensions } from '@/lib/product/extensions';
import { ACTIVE_PRODUCT_PROFILE } from '@/lib/product/profile';
import { DOPAMINE_MOBILE_LINK_ENTRY_ID, SWEET_WALLET_DASHBOARD_PRODUCT_ID } from '@/products/w3i/extensions';
import DopamineMobileLinkHost, { openDopamineMobileLink } from '../dopamine-mobile-link/DopamineMobileLinkHost';
import { openSweetWalletDashboard } from '../sweet-onboarding/sweetOnboardingBridge';
import styles from './product-nav.module.css';

// What each product navigation entry does, keyed by entry id. An entry
// declared by a product extension without an action here is not rendered.
const ENTRY_ACTIONS: Readonly<Record<string, () => Promise<void>>> = Object.freeze({
  [SWEET_WALLET_DASHBOARD_PRODUCT_ID]: openSweetWalletDashboard,
  [DOPAMINE_MOBILE_LINK_ENTRY_ID]: openDopamineMobileLink,
});

/** `#rrggbb` → `r, g, b` for the CSS tint; anything else falls back to the theme accent. */
function accentRgb(hex: string | undefined): string | undefined {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex ?? '');
  return match ? match.slice(1).map((part) => parseInt(part, 16)).join(', ') : undefined;
}

/** Sidebar launchers contributed by the active product (e.g. W3I's Sweet Wallet). */
export default function ProductNavigationEntries() {
  const entries = useMemo(
    () => productExtensions().flatMap((extension) => extension.renderer?.navigationEntries ?? [])
      .filter((entry) => ENTRY_ACTIONS[entry.id]),
    [],
  );
  if (!entries.length) return null;
  return (
    <>
      {entries.some((entry) => entry.id === DOPAMINE_MOBILE_LINK_ENTRY_ID) ? <DopamineMobileLinkHost /> : null}
      <nav className={styles.group} aria-label="Product tools">
        {/* Separates the product's own destinations from the automation cards
            (Auto-reply, Reflex) above, which belong to every product. */}
        <div className={styles.divider} aria-hidden="true">
          <span className={styles.dividerLabel}>{ACTIVE_PRODUCT_PROFILE.marketingName}</span>
        </div>
        {/* Launchers open another surface, so they are compact tiles in a
            two-column grid; the full name and description live in the tooltip
            and accessible name rather than costing a card's height each. */}
        <div className={styles.grid}>
          {entries.map((entry) => {
            const rgb = accentRgb(entry.accent);
            const fullName = entry.description ? `${entry.label} — ${entry.description}` : entry.label;
            return (
              <button
                key={entry.id}
                type="button"
                className={styles.entry}
                style={rgb ? ({ '--entry-rgb': rgb } as CSSProperties) : undefined}
                title={fullName}
                aria-label={fullName}
                onClick={() => void ENTRY_ACTIONS[entry.id]().catch((error) => {
                  window.alert(error instanceof Error ? error.message : `Could not open ${entry.label}.`);
                })}
              >
                {entry.icon ? <img className={styles.icon} src={entry.icon} alt="" aria-hidden="true" /> : null}
                <span className={styles.text}>
                  <span className={styles.label}>{entry.shortLabel ?? entry.label}</span>
                  {entry.shortDescription ? <span className={styles.subtitle}>{entry.shortDescription}</span> : null}
                </span>
                <span className={styles.go} aria-hidden="true">
                  <ArrowUpRight size={11} strokeWidth={2.6} />
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
}
