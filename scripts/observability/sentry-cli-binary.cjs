// An x64 release Node on an ARM64 host asks for cli-win32-x64, but bun installed
// only the host binary. Windows on ARM runs every installed variant, so use it.
function useInstalledSentryCliBinary() {
  if (process.platform !== 'win32' || process.env.SENTRY_BINARY_PATH) return;
  for (const arch of [process.arch, 'arm64', 'x64', 'i686']) {
    try {
      process.env.SENTRY_BINARY_PATH = require.resolve(`@sentry/cli-win32-${arch}/bin/sentry-cli.exe`);
      return;
    } catch {}
  }
}

module.exports = { useInstalledSentryCliBinary };
