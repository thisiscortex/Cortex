'use client';

import { useCallback, useEffect, useRef } from 'react';
import type { BrowserSnapshot } from '../InternalBrowser';
import { apiClient } from '@/lib/api-client';
import { ACTIVE_PRODUCT_ID } from '@/lib/product/profile';
import { isWhopLicenseRecoveryUrl, isWhopSignInUrl } from './whopPurchaseRecoveryUrls';
import { currentBrowserWorkspaceOwner } from '@/lib/session-workbench';

const RECAPTURE_INTERVAL_MS = 2500;

export function useWhopPurchaseRestore({
  onOpened,
  onRestored,
  browserVisible,
  workspaceOwner: ownerOverride,
  redeemLicense,
  pass,
  onRejected,
}: {
  onOpened: (snapshot: BrowserSnapshot) => void;
  onRestored: () => void;
  browserVisible: boolean;
  /** Own browser page for callers that are not the workbench (the access gate). */
  workspaceOwner?: string;
  /** Adopts a recovered license; rejects when the license is not wanted. Defaults to the Cortex Pass. */
  redeemLicense?: (licenseId: string) => Promise<void>;
  /** Which pass's license rows to read; unset reads whatever the page lists. */
  pass?: 'access' | 'builder';
  /** Every license the page offered was refused (none is an active pass). */
  onRejected?: () => void;
}) {
  const pending = useRef(false);
  const captureInFlight = useRef<number | null>(null);
  const rejectedCandidates = useRef(new Set<string>());
  const scope = useRef<{ id: string; pageId: string; workspaceOwner: string } | null>(null);
  const generation = useRef(0);
  const lastSnapshot = useRef<BrowserSnapshot | null>(null);
  const callbacks = useRef({ onOpened, onRestored, redeemLicense, pass, onRejected });
  callbacks.current = { onOpened, onRestored, redeemLicense, pass, onRejected };

  const cancel = useCallback(() => {
    const current = scope.current;
    pending.current = false;
    scope.current = null;
    generation.current += 1;
    if (current) void apiClient.post('/api/internal-browser', {
      action: 'cancel-whop-purchase-restore', restoreId: current.id, workspaceOwner: current.workspaceOwner,
    }).catch(() => undefined);
  }, []);

  useEffect(() => cancel, [cancel]);
  useEffect(() => { if (!browserVisible && pending.current) cancel(); }, [browserVisible, cancel]);

  const begin = useCallback(async () => {
    cancel();
    const workspaceOwner = ownerOverride || currentBrowserWorkspaceOwner();
    const attempt = generation.current;
    rejectedCandidates.current.clear();
    pending.current = true;
    try {
      const snapshot = await apiClient.post<BrowserSnapshot>('/api/internal-browser', {
        action: 'start-whop-purchase-restore', productId: ACTIVE_PRODUCT_ID, workspaceOwner,
      });
      if (attempt !== generation.current) {
        if (snapshot.whopPurchaseRestore) void apiClient.post('/api/internal-browser', {
          action: 'cancel-whop-purchase-restore', restoreId: snapshot.whopPurchaseRestore.id,
          workspaceOwner,
        }).catch(() => undefined);
        return;
      }
      const restored = snapshot.whopPurchaseRestore;
      if (!restored || restored.phase === 'failed' || restored.phase === 'cancelled') {
        throw new Error(restored?.error || 'Could not start Whop purchase recovery.');
      }
      scope.current = { id: restored.id, pageId: restored.pageId, workspaceOwner };
      callbacks.current.onOpened(snapshot);
    } catch (error) {
      if (attempt === generation.current) pending.current = false;
      throw error;
    }
  }, [cancel, ownerOverride]);

  const consumeSnapshot = useCallback((snapshot: BrowserSnapshot): boolean => {
    lastSnapshot.current = snapshot;
    const privatePage = isWhopLicenseRecoveryUrl(snapshot.url) || isWhopSignInUrl(snapshot.url);
    if (!pending.current) return privatePage;
    const current = scope.current;
    // Until `begin` has the restore's scope, snapshots describe the browser as it
    // was before the restore started (often not running yet): they say nothing
    // about this attempt, and treating them as a stop used to cancel it at birth.
    if (!current) return privatePage;
    if (!snapshot.running || snapshot.whopPurchaseRestore?.id === current.id
      && ['cancelled', 'failed'].includes(snapshot.whopPurchaseRestore.phase)) {
      cancel();
      return privatePage;
    }
    if (snapshot.activePageId !== current.pageId) return privatePage;
    // Sign-in and license pages are private recovery context, never chat input.
    if (!isWhopLicenseRecoveryUrl(snapshot.url)) return true;
    if (!current || snapshot.whopPurchaseRestore?.id !== current.id
      || snapshot.whopPurchaseRestore.phase !== 'license-ready') return true;
    const attempt = generation.current;
    if (captureInFlight.current === attempt) return true;
    captureInFlight.current = attempt;
    void (async () => {
      const capture = await apiClient.post<{ candidates?: string[] }>('/api/internal-browser', {
        action: 'capture-whop-license', productId: ACTIVE_PRODUCT_ID,
        rejectedCandidates: [...rejectedCandidates.current],
        pass: callbacks.current.pass,
        workspaceOwner: current?.workspaceOwner,
      });
      for (const licenseId of capture.candidates || []) {
        if (attempt !== generation.current) return;
        if (rejectedCandidates.current.has(licenseId)) continue;
        try {
          const redeem = callbacks.current.redeemLicense;
          if (redeem) await redeem(licenseId);
          else await apiClient.post('/api/appstore/subscription', { action: 'license', licenseId });
          if (attempt !== generation.current) return;
          pending.current = false;
          scope.current = null;
          callbacks.current.onRestored();
          await apiClient.post('/api/internal-browser', {
            action: 'stop', workspaceOwner: current.workspaceOwner,
          }).catch(() => null);
          return;
        } catch { if (attempt === generation.current) rejectedCandidates.current.add(licenseId); }
      }
      if (attempt === generation.current && (capture.candidates?.length ?? 0) > 0
        && capture.candidates!.every((licenseId) => rejectedCandidates.current.has(licenseId))) {
        callbacks.current.onRejected?.();
      }
    })().catch(() => undefined).finally(() => {
      if (captureInFlight.current === attempt) captureInFlight.current = null;
    });
    return true;
  }, [cancel]);

  // Whop renders the license list late and in pieces, and the browser only
  // reports a snapshot when the page changes. Look again while a restore is
  // still waiting, instead of depending on one more page event.
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (pending.current && lastSnapshot.current) consumeSnapshot(lastSnapshot.current);
    }, RECAPTURE_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [consumeSnapshot]);

  return { begin, cancel, consumeSnapshot };
}
