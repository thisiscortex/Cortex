import type { ProductAnalyticsConfig, ProductExtension } from '@/lib/product/types';

// The thisiscortex-8609d Firebase project, shared with the thisiscortex.com
// website (its app/analytics/config.ts). `app_name` separates the desktop
// app's traffic from the website's in that GA4 property. These are public web
// identifiers, not secrets.
const CORTEX_ANALYTICS: ProductAnalyticsConfig = Object.freeze({
  appName: 'Cortex Desktop',
  firebase: Object.freeze({
    apiKey: 'AIzaSyDxi8ECrltaTsjFI0yJ1AQrAozrnMg_VtI',
    authDomain: 'thisiscortex-8609d.firebaseapp.com',
    projectId: 'thisiscortex-8609d',
    storageBucket: 'thisiscortex-8609d.firebasestorage.app',
    messagingSenderId: '1027073157512',
    appId: '1:1027073157512:web:208c588f411647e808f23d',
    measurementId: 'G-GGSC6D8NB7',
  }),
});

export const CORTEX_PRODUCT_EXTENSIONS: readonly ProductExtension[] = Object.freeze([{
  id: 'cortex-analytics',
  productId: 'cortex',
  renderer: { analytics: CORTEX_ANALYTICS },
}]);
