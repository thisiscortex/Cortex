export type AdKind = 'wallet' | 'explorer';

export type WalletAd = {
  id: string;
  description: string;
  logoUri: string;
  redirectUrl: string;
};

export type ExplorerAd = WalletAd & {
  name: string;
  type: string;
};

export type AdItem = WalletAd | ExplorerAd;

export type AdsSettingsResponse = {
  ok?: boolean;
  app?: string;
  walletAds?: WalletAd[];
  explorerAds?: ExplorerAd[];
  kind?: AdKind;
  ads?: AdItem[];
  error?: string;
};

export const isExplorerAd = (ad: AdItem): ad is ExplorerAd => 'name' in ad;
