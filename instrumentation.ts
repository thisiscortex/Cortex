export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { reconcileCliAnythingShims } = await import('./lib/cli-anything/runtime');
    reconcileCliAnythingShims();
    const { initializeServerReporting } = await import('./lib/observability/server');
    initializeServerReporting();
    if (process.env.CORTEX_MIGRATE_LEGACY_MCPS === '1') {
      setTimeout(() => {
        void import('./lib/mcp').then(({ migrateLegacyMcpRegistrations }) => migrateLegacyMcpRegistrations())
          .catch(() => console.warn('[legacy-mcp] cleanup unavailable; will retry on startup.'));
      }, 0).unref?.();
    }
    // Installer upgrades run this before relaunch. Startup is the retry path
    // for an older support bundle, an interrupted update, or a live Qwen lock;
    // never make opening Cortex depend on cleanup completing synchronously.
    const [{ CORTEX_DATA_DIR }, { modelLedgerPath }, { migrateLegacyVoiceOnce }] = await Promise.all([
      import('./lib/paths'),
      import('./lib/models/ledger'),
      import('./lib/voice/migrate-legacy-voice'),
    ]);
    setTimeout(() => {
      const report = migrateLegacyVoiceOnce({ dataDir: CORTEX_DATA_DIR, ledgerPath: modelLedgerPath() });
      if (report && !report.complete) {
        console.warn(`[legacy-voice] cleanup incomplete; retrying next startup (actions=${report.actions.length})`);
      }
    }, 0).unref?.();
    // A persisted "Remote Control on" survives app restarts, like Claude Desktop's.
    const { resumeRemoteControlIfEnabled } = await import('./lib/claude-remote-control/manager');
    try { resumeRemoteControlIfEnabled(); } catch (error) { console.error('[claude-remote-control] resume failed', error); }
    const releaseSmoke = !!process.env.CORTEX_MACOS_RELEASE_SMOKE_DIR || !!process.env.CORTEX_WINDOWS_RELEASE_SMOKE_DIR;
    if (process.env.NEXT_PHASE !== 'phase-production-build'
      && process.env.ELECTRON_COMPUTER_CONTROL_URL
      && process.env.ELECTRON_COMPUTER_CONTROL_TOKEN
      && !releaseSmoke) {
      setTimeout(() => {
        void import('./lib/cua-driver/provision')
          .then(({ ensureSharedCuaDriverProvisioned }) => ensureSharedCuaDriverProvisioned({ trigger: 'startup' }))
          .catch((error) => {
            const rawCode = (error as { code?: unknown })?.code;
            const code = typeof rawCode === 'string' && /^[a-z0-9._-]{1,128}$/.test(rawCode) ? rawCode : 'unavailable';
            console.warn(`[cua-driver] shared auto-provision unavailable (${code}); Computer opt-in will retry.`);
          });
      }, 0).unref?.();
    }
    if (process.env.NEXT_PHASE !== 'phase-production-build' && !releaseSmoke) {
      const { startReceiptWorker } = await import('./lib/accountant-receipt-worker');
      startReceiptWorker();
    }
    if (process.env.NEXT_PHASE !== 'phase-production-build') {
      setTimeout(() => {
        void (async () => {
          try {
            const [{ initializeGoogleCloudCredentialVault }, credentials, { googleCloudPaths }, { GOOGLE_CLOUD_DIR }] = await Promise.all([
              import('./scripts/google-cloud-mcp/credential-vault.mjs'),
              import('./scripts/google-cloud-mcp/credentials.mjs'),
              import('./scripts/google-cloud-mcp/paths.mjs'),
              import('./lib/google-cloud-mcp'),
            ]);
            const paths = googleCloudPaths(GOOGLE_CLOUD_DIR);
            if (credentials.hasGoogleCloudCredentialRecords(paths) && await initializeGoogleCloudCredentialVault()) {
              credentials.migrateGoogleCloudCredentials(paths);
            }
          } catch {
            console.warn('[google-cloud] Could not prepare the local credential vault.');
          }
          // Loading the runtime also registers the Gmail Auto-Reply control the
          // add-on's host bridge calls, so it loads even when the vault is locked.
          const { resumeGmailAutoReply } = await import('./lib/gmail-auto-reply/runtime');
          await resumeGmailAutoReply();
        })()
          .catch(() => console.warn('[gmail-auto-reply] Could not resume local worker.'));
      }, 0).unref?.();
    }
  }
}
export async function onRequestError(error: unknown, request: { method: string }, context: { routePath: string }) {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { reportRequestError } = await import('./lib/observability/server');
    reportRequestError(error, request, context);
  }
}
