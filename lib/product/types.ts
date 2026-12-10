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
    /** Only products that scan with the camera declare this and the camera entitlement. */
    cameraUsage?: string;
    /** Hardened-runtime entitlements plist; defaults to electron/entitlements.mac.plist. */
    entitlements?: string;
  };
  windows: { icon: string };
}

export interface ProductNavigationEntry {
  id: string;
  label: string;
  icon?: string;
  /** One word or two shown on the sidebar tile; `label` stays the accessible name. */
  shortLabel?: string;
  /** A few words under the tile label (≤14 chars to fit the default sidebar). */
  shortDescription?: string;
  /** One short line shown with the label in the launcher's tooltip. */
  description?: string;
  /** `#rrggbb` hue that tints the launcher; matches the icon's accent light. */
  accent?: string;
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
  navigationEntries?: readonly ProductNavigationEntry[];
  /** At most one extension per product may declare analytics. */
  analytics?: ProductAnalyticsConfig;
}

export interface ProductExtension {
  id: string;
  productId: ProductId;
  appStoreProducts?: readonly StoreProduct[];
  renderer?: RendererExtension;
}
