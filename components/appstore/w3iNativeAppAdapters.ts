import {
  REPORT_WEB_PRODUCT_ID,
  W3I_HEDGE_FUND_PRODUCT_ID,
} from '@/lib/appstore';
import type { W3iHedgeFundStatus } from '../session-workspace/types';

type W3iBridgeKey = 'w3iHedgeFund' | 'reportWeb';

export interface W3iNativeAppBridge {
  status?: () => Promise<W3iHedgeFundStatus>;
  install?: () => Promise<W3iHedgeFundStatus>;
  open?: () => Promise<W3iHedgeFundStatus>;
  uninstall?: () => Promise<W3iHedgeFundStatus>;
}

export interface W3iNativeAppAdapter {
  productId: string;
  label: string;
  openLabel: string;
  bridgeKey: W3iBridgeKey;
  unavailableStatus: W3iHedgeFundStatus;
}

export const W3I_NATIVE_APP_ADAPTERS: Readonly<Record<string, W3iNativeAppAdapter>> = Object.freeze({
  [W3I_HEDGE_FUND_PRODUCT_ID]: {
    productId: W3I_HEDGE_FUND_PRODUCT_ID,
    label: 'W3I Hedge Fund',
    openLabel: 'Open',
    bridgeKey: 'w3iHedgeFund',
    unavailableStatus: { id: W3I_HEDGE_FUND_PRODUCT_ID, available: false, installed: false, open: false, version: '' },
  },
  [REPORT_WEB_PRODUCT_ID]: {
    productId: REPORT_WEB_PRODUCT_ID,
    label: 'Web3 Accountant',
    openLabel: 'Open report app',
    bridgeKey: 'reportWeb',
    unavailableStatus: { id: REPORT_WEB_PRODUCT_ID, available: false, installed: false, open: false, version: '', surface: 'native-remote-window' },
  },
});

export function w3iNativeAppAdapter(productId: string): W3iNativeAppAdapter | undefined {
  return W3I_NATIVE_APP_ADAPTERS[productId];
}

export function w3iNativeAppBridge(adapter: W3iNativeAppAdapter): W3iNativeAppBridge | undefined {
  return window.claudeSessions?.[adapter.bridgeKey] as W3iNativeAppBridge | undefined;
}
