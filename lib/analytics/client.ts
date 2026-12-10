import type { Analytics } from 'firebase/analytics';
import { productExtensions } from '@/lib/product/extensions';
import type { ProductAnalyticsConfig } from '@/lib/product/types';
import {
  sanitizeAnalyticsParams,
  type AnalyticsBuildChannel,
  type AnalyticsEventName,
  type AnalyticsParams,
} from './events';

// Renderer-side product analytics. Only a product whose extension declares
// `renderer.analytics` sends anything; for every other product each call is a
// no-op and the Firebase SDK is never loaded.

const FIREBASE_APP_NAME = 'product-analytics';

type LogEvent = typeof import('firebase/analytics').logEvent;

interface AnalyticsSink {
  analytics: Analytics;
  logEvent: LogEvent;
}

let sinkPromise: Promise<AnalyticsSink | null> | null = null;
let buildChannel: AnalyticsBuildChannel | null = null;

function activeAnalyticsConfig(): ProductAnalyticsConfig | null {
  const configs = productExtensions().flatMap((extension) => (
    extension.renderer?.analytics ? [extension.renderer.analytics] : []
  ));
  if (configs.length > 1) throw new Error('Only one product extension may declare analytics.');
  return configs[0] ?? null;
}

export function productAnalyticsEnabled(): boolean {
  return typeof window !== 'undefined' && activeAnalyticsConfig() !== null;
}

/**
 * Electron main knows whether this is a packaged app; the renderer does not.
 * Every event after this call carries it as `build_channel`, so GA4 can tell a
 * source checkout (`dev`) from a released install (`packaged`).
 */
export function setAnalyticsBuildChannel(channel: AnalyticsBuildChannel): void {
  buildChannel = channel;
}

async function createSink(config: ProductAnalyticsConfig): Promise<AnalyticsSink | null> {
  const [{ getApps, initializeApp }, firebaseAnalytics] = await Promise.all([
    import('firebase/app'),
    import('firebase/analytics'),
  ]);
  // Analytics needs IndexedDB and cookies; an unsupported renderer stays silent.
  if (!(await firebaseAnalytics.isSupported())) return null;
  const app = getApps().find((candidate) => candidate.name === FIREBASE_APP_NAME)
    ?? initializeApp(config.firebase, FIREBASE_APP_NAME);
  // The desktop shell has one route; explicit events replace page views.
  const analytics = firebaseAnalytics.initializeAnalytics(app, { config: { send_page_view: false } });
  firebaseAnalytics.setUserProperties(analytics, { app_name: config.appName });
  return { analytics, logEvent: firebaseAnalytics.logEvent };
}

function analyticsSink(): Promise<AnalyticsSink | null> {
  if (!sinkPromise) {
    const config = productAnalyticsEnabled() ? activeAnalyticsConfig() : null;
    sinkPromise = config
      ? createSink(config).catch((error: unknown) => {
        console.warn('[analytics] Firebase Analytics is unavailable:', error instanceof Error ? error.message : error);
        return null;
      })
      : Promise.resolve(null);
  }
  return sinkPromise;
}

/** Fire-and-forget: analytics failures never reach product code. */
export function trackAnalyticsEvent(name: AnalyticsEventName, params: AnalyticsParams = {}): void {
  const config = productAnalyticsEnabled() ? activeAnalyticsConfig() : null;
  if (!config) return;
  // `app_name` also rides on every event: the user property set at init does
  // not reach GA4 from the desktop shell (no `up.app_name` on collect hits).
  const enriched = {
    ...sanitizeAnalyticsParams(params),
    app_name: config.appName,
    ...(buildChannel ? { build_channel: buildChannel } : {}),
  };
  void analyticsSink()
    .then((sink) => sink?.logEvent(sink.analytics, name, enriched))
    .catch(() => { /* analytics is best-effort */ });
}
