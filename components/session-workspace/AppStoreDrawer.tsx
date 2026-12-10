'use client';

import dynamic from 'next/dynamic';
import { useEffect } from 'react';
import { useTranslations } from 'next-intl';
import { LazyPanelFallback } from '../lazy-panel-fallback/LazyPanelFallback';
import { AppOverlay } from '../NativeViewOcclusion';
import { trackAnalyticsEvent } from '@/lib/analytics/client';
import type { CrmOauthCaptureCompletion, PostizCaptureCompletion } from './types';

// Split from the main client bundle: the store panel (and its exclusive
// deps) loads on first open instead of first paint. Mount semantics are
// unchanged — the drawer still mounts the panel only when `open` is true.
const AppStorePanel = dynamic(() => import('../appstore/AppStorePanel'), {
  ssr: false,
  loading: () => <LazyPanelFallback label="App Store" />,
});

export function AppStoreDrawer({
  open,
  onClose,
  installedVersions,
  skoolOutreachEnabled,
  onChange,
  onSkoolOutreachChange,
  onOpenInternalBrowser,
  checkoutCompletion,
  onCheckoutRefreshComplete,
  onOpenCheckout,
  postizCaptureCompletion,
  onPostizCaptureConsumed,
  crmOauthCaptureCompletion,
  onCrmOauthCaptureConsumed,
  crmDesktopError,
  onCrmDesktopErrorConsumed,
  onOpenBuilder,
}: {
  open: boolean;
  onClose: () => void;
  installedVersions: Record<string, string>;
  skoolOutreachEnabled: boolean;
  onChange: () => Promise<unknown> | void;
  onSkoolOutreachChange: (enabled: boolean) => Promise<void>;
  onOpenInternalBrowser: (url: string) => Promise<void>;
  checkoutCompletion: number;
  onCheckoutRefreshComplete: () => void;
  onOpenCheckout: (url: string) => Promise<void> | void;
  postizCaptureCompletion: PostizCaptureCompletion | null;
  onPostizCaptureConsumed: () => void;
  crmOauthCaptureCompletion: CrmOauthCaptureCompletion | null;
  onCrmOauthCaptureConsumed: () => void;
  crmDesktopError: string | null;
  onCrmDesktopErrorConsumed: () => void;
  onOpenBuilder: () => void;
}) {
  const t = useTranslations('sessionWorkspace');
  useEffect(() => {
    if (open) trackAnalyticsEvent('app_store_open');
  }, [open]);

  // Close on Escape while the drawer is open.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <AppOverlay className="appstore-overlay" onClick={onClose} role="presentation">
      <aside
        className="appstore-modal wide"
        role="dialog"
        aria-modal="true"
        aria-label={t('appStore')}
        onClick={(e) => e.stopPropagation()}
      >
        <AppStorePanel
          installedVersions={installedVersions}
          skoolOutreachEnabled={skoolOutreachEnabled}
          onChange={onChange}
          onSkoolOutreachChange={onSkoolOutreachChange}
          onOpenInternalBrowser={onOpenInternalBrowser}
          checkoutCompletion={checkoutCompletion}
          onCheckoutRefreshComplete={onCheckoutRefreshComplete}
          onOpenCheckout={onOpenCheckout}
          postizCaptureCompletion={postizCaptureCompletion}
          onPostizCaptureConsumed={onPostizCaptureConsumed}
          crmOauthCaptureCompletion={crmOauthCaptureCompletion}
          onCrmOauthCaptureConsumed={onCrmOauthCaptureConsumed}
          crmDesktopError={crmDesktopError}
          onCrmDesktopErrorConsumed={onCrmDesktopErrorConsumed}
          onOpenBuilder={onOpenBuilder}
          onAppOpened={onClose}
          onClose={onClose}
        />
      </aside>
    </AppOverlay>
  );
}
