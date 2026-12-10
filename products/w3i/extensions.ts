import type { StoreProduct } from '@/lib/appstore';
import type { ProductAnalyticsConfig, ProductExtension } from '@/lib/product/types';

export const W3I_HEDGE_FUND_PRODUCT_ID = 'w3i-hedge-fund';
export const W3I_AUCTION_PRODUCT_ID = 'w3i-auction';
export const W3I_ONE_TAP_SELL_PRODUCT_ID = 'w3i-one-tap-sell';
// A free W3I core feature (sidebar + onboarding), not an App Store listing.
export const SWEET_WALLET_DASHBOARD_PRODUCT_ID = 'sweet-wallet-dashboard';
export const REPORT_WEB_PRODUCT_ID = 'report-web';
// Pairs the desktop with the Dopamine mobile app (QR scan); a free W3I core feature, not an App Store listing.
export const DOPAMINE_MOBILE_LINK_ENTRY_ID = 'dopamine-mobile-link';

const W3I_APP_STORE_PRODUCTS: readonly StoreProduct[] = Object.freeze([
  {
    id: W3I_HEDGE_FUND_PRODUCT_ID,
    name: 'W3I Hedge Fund',
    kind: 'app',
    status: 'available',
    installer: 'native-app',
    icon: '/web3-app-icons/hedgefund.jpeg',
    tagline: 'Use W3I MetaMask to fund Hyperliquid vaults',
    category: 'DeFi',
    shortDescription: 'Fund Hyperliquid vaults with W3I MetaMask.',
    details: {
      about: 'Connect through MetaMask in W3I Browser, without a QR code, then deposit native USDC from Arbitrum through Hyperliquid’s official bridge and join a selected vault.',
      highlights: [
        'MetaMask connects inside W3I Browser, no QR code',
        'Deposit USDC from Arbitrum through the official bridge',
        'Read-only vault research tools for your sessions',
        'W3I guides you if MetaMask is missing, disabled or unloaded',
      ],
      notes: [
        'Every real-money action requires MetaMask approval; W3I does not store a private key.',
        'Uninstalling keeps W3I Browser and MetaMask data and does not reverse on-chain activity.',
      ],
    },
    description:
      'Connect through MetaMask in W3I Browser—without a QR code—then deposit native USDC from Arbitrum through Hyperliquid’s official bridge and join a selected vault. If MetaMask is missing, disabled, or unloaded, W3I guides you through installing, enabling, or reloading it before opening. Every real-money action requires MetaMask approval; W3I does not store a private key. Installed sessions receive separate read-only vault research tools through MCP. Uninstalling W3I preserves W3I Browser and MetaMask data and does not reverse on-chain activity.',
  },
  {
    id: REPORT_WEB_PRODUCT_ID,
    name: 'Web3 Accountant',
    kind: 'app',
    status: 'available',
    installer: 'native-app',
    icon: '/web3-app-icons/web3accountant.jpeg',
    tagline: 'Historical EVM and Solana wallet reports, with read-only agent tools',
    category: 'Accounting',
    shortDescription: 'Your wallets. One clear picture.',
    details: {
      about: 'Build historical wallet accounting reports across Ethereum, BSC, Polygon, Arbitrum, Optimism, Base, Avalanche, Fantom and Solana in an isolated W3I window.',
      highlights: [
        'Balances, transactions and asset allocation in one workspace',
        'EVM networks and Solana together',
        'Bounded public-wallet report reads for your sessions',
      ],
      notes: [
        'Public addresses, networks and date ranges are sent to the hosted report service and its data providers.',
        'W3I never handles a private key, signs or submits a transaction.',
      ],
    },
    description:
      'Opens Web3 Accountant, backed by the Dopamine Report Web hosted service and reviewed against a recorded private-upstream revision, in an isolated W3I window. Build historical wallet accounting reports across Ethereum, BSC, Polygon, Arbitrum, Optimism, Base, Avalanche, Fantom, and Solana. Installed sessions receive bounded public-wallet report reads through MCP. Public addresses, networks, and date ranges are sent to the hosted service and its data providers; W3I never handles a private key, signs, or submits a transaction.',
  },
]);

// The web3intelligence-funnel Firebase project, shared with the
// web3intelligence.com website (its app/analytics/config.ts). `app_name`
// separates the desktop app's traffic from the website's in that GA4 property.
const W3I_ANALYTICS: ProductAnalyticsConfig = Object.freeze({
  appName: 'W3I Desktop',
  firebase: Object.freeze({
    apiKey: 'AIzaSyA2YeUt6TFgXQG8xajwahpxB7Zk9rgrIbo',
    authDomain: 'web3intelligence-funnel.firebaseapp.com',
    projectId: 'web3intelligence-funnel',
    storageBucket: 'web3intelligence-funnel.firebasestorage.app',
    messagingSenderId: '728721955289',
    appId: '1:728721955289:web:e384ed4a4ff5164bbe21c8',
    measurementId: 'G-SED3VC0D1B',
  }),
});

export const W3I_PRODUCT_EXTENSIONS: readonly ProductExtension[] = Object.freeze([{
  id: 'w3i-app-store',
  productId: 'w3i',
  appStoreProducts: W3I_APP_STORE_PRODUCTS,
  renderer: {
    navigationEntries: [
      { id: SWEET_WALLET_DASHBOARD_PRODUCT_ID, label: 'Web3Intelligence Earning Dashboard', icon: '/appstore-icons/w3i-earning-dashboard.png', description: 'Earnings, referrals & rewards', accent: '#FFB020', shortLabel: 'Earnings', shortDescription: 'Your rewards' },
      { id: DOPAMINE_MOBILE_LINK_ENTRY_ID, label: 'Dopamine Mobile', icon: '/appstore-icons/w3i-dopamine-mobile.png', description: 'Pair your phone by QR', accent: '#FF4FD8', shortLabel: 'Mobile', shortDescription: 'Pair by QR' },
    ],
    analytics: W3I_ANALYTICS,
  },
}]);
