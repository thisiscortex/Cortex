'use strict';
const path = require('node:path');
const { Worker } = require('node:worker_threads');

function startHealthObserver({ app, host, config, directory, getAppUrl, powerMonitor }) {
  let worker;
  let quitting = false;
  let paused = false;
  let serverIncident = false;
  let probing = false;
  if (config.configured) {
    try {
      worker = new Worker(path.join(__dirname, 'health-worker.js'), { workerData: {
        directory, config, defaultEnabled: host.status().enabled,
      } });
      worker.on('error', error => host.report(error, { runtime: 'main', operation: 'worker' }));
      worker.on('exit', code => { if (!quitting && code) host.capture({}, { runtime: 'main', operation: 'worker', exit_code: code }); });
      worker.unref();
    } catch (error) { host.report(error, { runtime: 'main', operation: 'worker' }); }
  }
  const beats = setInterval(() => { worker?.postMessage('beat'); }, 1000); beats.unref();
  const probe = setInterval(async () => {
    if (paused || quitting || probing || !host.status().active || !host.bridgeReady) return;
    probing = true;
    try {
      const response = await fetch(`${getAppUrl()}/api/observability/health`, {
        headers: { Authorization: `Bearer ${host.token}` }, redirect: 'error', signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) throw new Error('Server health probe failed');
      if (serverIncident) host.capture({}, { runtime: 'next', operation: 'recovered', category: 'operational' });
      serverIncident = false;
    } catch {
      if (!paused && !quitting && !serverIncident) host.capture({}, { runtime: 'next', operation: 'unresponsive' });
      serverIncident = true;
    } finally { probing = false; }
  }, 30000); probe.unref();
  powerMonitor.on('suspend', () => { paused = true; worker?.postMessage('pause'); });
  powerMonitor.on('resume', () => { paused = false; serverIncident = false; worker?.postMessage('resume'); });
  app.on('before-quit', () => { quitting = true; worker?.postMessage('pause'); });
  app.on('quit', () => { clearInterval(beats); clearInterval(probe); worker?.postMessage('dispose'); });
}
module.exports = { startHealthObserver };
