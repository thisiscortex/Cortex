import type { StoreProduct } from '@/lib/appstore';

export type ProductId = 'cortex' | 'w3i';

export interface ProductProfile {
  id: ProductId;
  packageName: string;
  /** Stable bundle/executable identity used by packaging, updates and state migration. */
  productName: string;
  /** Name shown to people in the app and operating system UI. */
  marketingName: string;
  appId: string;
  electronUserDataName: string;
  stateDirectoryName: string;
  browserPartition: string;
  browserName: string;
  loopbackPorts: {
    desktop: {
      development: [number, number];
      production: [number, number];
    };
    appStore: {
      development: [number, number];
      production: [number, number];
    };
  };
  release: {
    tagPrefix: string;
    distributionRepository: string;
    macArm64Artifact: string;
    macX64Artifact: string;
    windowsX64Artifact: string;
  };
  branding: {
    appIcon: string;
    appIconAlt: string;
    documentTitle: string;
  };
  mac: {
    icon: string;
    microphoneUsage: string;
    appleEventsUsage: string;
    fileAccessUsage: string;
  };
  windows: { icon: string };
}

/** Firebase web-app options; public identifiers, not secrets. */
export interface ProductFirebaseAnalyticsConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
  measurementId: string;
}

export interface ProductAnalyticsConfig {
  firebase: ProductFirebaseAnalyticsConfig;
  /** Sent as the `app_name` user property to separate this app's traffic. */
  appName: string;
}

export interface RendererExtension {
  navigationEntries?: readonly { id: string; label: string }[];
  /** At most one extension per product may declare analytics. */
  analytics?: ProductAnalyticsConfig;
}

export interface ProductExtension {
  id: string;
  productId: ProductId;
  appStoreProducts?: readonly StoreProduct[];
  renderer?: RendererExtension;
}
