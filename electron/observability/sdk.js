'use strict';
const { sanitizeEvent } = require('./policy');

function initMainSdk(host, config) {
  if (!config.configured) return null;
  const Sentry = require('@sentry/electron/main');
  Sentry.init({
    dsn: config.dsn, release: config.release, environment: config.environment, dist: config.dist,
    ipcMode: 0, getSessions: () => [], defaultIntegrations: false,
    integrations: [Sentry.onUncaughtExceptionIntegration()],
    dataCollection: { userInfo: false }, sendClientReports: false,
    enableOpenTelemetrySetup: false,
    attachScreenshot: false, tracesSampleRate: 0, includeLocalVariables: false,
    beforeSend: (event, hint) => host.status().active && !host.observed?.has(hint.originalException)
      ? sanitizeEvent(event, { runtime: 'main' }) : null,
    transport: () => ({
      send: async envelope => {
        for (const [header, event] of envelope[1]) if (header.type === 'event') host.capture(event, { runtime: 'main' });
        return { statusCode: 202 };
      },
      flush: async () => true,
    }),
  });
  return Sentry;
}
module.exports = { initMainSdk };
