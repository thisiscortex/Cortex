'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { readConfig } = require('./config');
const { sendReport } = require('./host');

// Called only after the existing packaged release-smoke root/owner validation.
// No endpoint, IPC capability or fault hook is exposed in a normal app launch.
function createPackagedReportingSmoke(app, isolated, productId) {
  if (!isolated || process.env.CORTEX_OBSERVABILITY_RELEASE_SMOKE !== '1') return null;
  const root = process.env.CORTEX_MACOS_RELEASE_SMOKE_DIR || process.env.CORTEX_WINDOWS_RELEASE_SMOKE_DIR;
  const events = [];
  const file = path.join(root, 'reporting-result.json');
  const canary = 'CORTEX_PACKAGED_PRIVATE_CANARY_20261013';
  const config = readConfig({ productId, resourcesPath: process.resourcesPath });
  const live = process.env.CORTEX_OBSERVABILITY_SMOKE_LIVE === '1';
  const receipt = extra => fs.writeFileSync(file, JSON.stringify({ ok: false, live, events, ...extra }), { mode: 0o600 });
  async function waitFor(predicate, host) {
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      await host.drain();
      if (predicate()) return;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error('Packaged reporting evidence deadline exceeded');
  }
  return {
    send: async (event, signal) => {
      assert(!JSON.stringify(event).includes(canary), 'Private canary reached upload boundary');
      assert(!event.user && !event.request && !event.extra && !event.breadcrumbs, 'Unexpected payload fields');
      events.push(event); receipt({});
      return live ? sendReport(config, event, signal) : 200;
    },
    async run(window, host, url) {
      try {
        await waitFor(() => !window.webContents.isLoading() && window.webContents.getURL().startsWith(url), host);
        const about = await fetch(`${url}/api/about`, { signal: AbortSignal.timeout(10000) });
        assert.equal(about.status, 200);
        host.report(new RangeError(canary), { runtime: 'main', operation: 'exception' });
        const status = await window.webContents.executeJavaScript(`(async () => {
          const bridge = window.claudeSessions.observability;
          const status = await bridge.status();
          try { await bridge.setEnabled(${JSON.stringify(canary)}); } catch {}
          setTimeout(() => { throw new TypeError(${JSON.stringify(canary)}); }, 30);
          return status;
        })()`);
        assert.equal(status.active, true, 'Packaged preload reporting bridge inactive');
        await window.webContents.executeJavaScriptInIsolatedWorld(999, [{
          code: `setTimeout(() => { throw new URIError(${JSON.stringify(canary)}); }, 30);`,
        }]);
        const failed = await fetch(`${url}/api/settings`, { method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${canary}`, Cookie: `private=${canary}` },
          // Valid JSON of the wrong shape reaches the route's throw boundary;
          // malformed JSON is correctly handled as a routine 400 instead.
          body: JSON.stringify(canary), signal: AbortSignal.timeout(10000) });
        assert.equal(failed.status, 500, 'Controlled Next JSON failure changed contract');
        await waitFor(() => ['main', 'preload', 'renderer', 'next'].every(runtime => events.some(event => event.tags.runtime === runtime)), host);
        await window.webContents.executeJavaScript('window.claudeSessions.observability.setEnabled(false)');
        const before = events.length;
        host.report(new Error(canary), { runtime: 'main' }); await host.drain();
        assert.equal(events.length, before, 'Opt-out allowed a report');
        assert.equal(host.status().active, false);
        await window.webContents.executeJavaScript('window.claudeSessions.observability.setEnabled(true)');
        window.webContents.forcefullyCrashRenderer();
        await waitFor(() => events.some(event => event.tags.operation === 'process_crash' && event.tags.surface === 'workspace'), host);
        receipt({ ok: true, runtimes: [...new Set(events.map(event => event.tags.runtime))], optOut: true, rendererCrash: true });
      } catch (error) { receipt({ failure: String(error.message) }); }
      finally { app.quit(); }
    },
  };
}
module.exports = { createPackagedReportingSmoke };
