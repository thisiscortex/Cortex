import assert from 'node:assert/strict';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { resolveWindowsReleaseTag } from '../lib/windows-app-release';
const root = process.cwd();

const windowsAssets = ['Cortex-win-x64.zip', 'support.tar.gz', 'install.ps1'];
const release = (tag: string, names = windowsAssets, extra = {}) => ({
  tag_name: tag, draft: false, prerelease: false,
  assets: names.map((name) => ({ name, state: 'uploaded' })), ...extra,
});
const pages = [
  [release('cortex-v9', ['Cortex-arm64.zip', 'install.sh', 'support.tar.gz']),
    release('cortex-v8', windowsAssets, { draft: true }),
    release('cortex-v7', windowsAssets, { prerelease: true }),
    release('cortex-v6', ['Cortex-win-x64.zip', 'install.ps1']),
    release('cortex-v5', windowsAssets, { assets: windowsAssets.map((name) => ({ name, state: 'new' })) }),
    ...Array.from({ length: 95 }, () => release('mac-v4', ['install.sh']))],
  [release('cortex-v3')],
];
const urls: string[] = [];
const request = (async (url: string | URL | Request) => {
  urls.push(String(url));
  return Response.json(pages[urls.length - 1] || []);
}) as typeof fetch;
assert.equal(await resolveWindowsReleaseTag('test/channel', windowsAssets[0], request), 'cortex-v3');
assert.deepEqual(urls, [1, 2].map((page) => `https://api.github.com/repos/test/channel/releases?per_page=100&page=${page}`));
assert.equal(await resolveWindowsReleaseTag('test/channel', windowsAssets[0],
  (async () => Response.json([])) as typeof fetch), null);
assert.equal(await resolveWindowsReleaseTag('test/channel', windowsAssets[0],
  (async () => Response.json([release('cortex-v10'), release('cortex-v3')])) as typeof fetch), 'cortex-v10');
assert.equal(await resolveWindowsReleaseTag('test/channel', 'Cortex-win-arm64.zip',
  (async () => Response.json([
    release('cortex-v10'),
    release('cortex-v3', ['Cortex-win-arm64.zip', 'support.tar.gz', 'install.ps1']),
  ])) as typeof fetch), 'cortex-v3', 'an x64-only release must not hide the last ARM64 build');
await assert.rejects(resolveWindowsReleaseTag('test/channel', windowsAssets[0],
  (async () => new Response('', { status: 403 })) as typeof fetch), /HTTP 403/);
assert.equal(await resolveWindowsReleaseTag('test/channel', 'W3I-win-x64.zip',
  (async () => Response.json([
    release('w3i-v10', ['W3I-arm64.zip', 'support.tar.gz', 'install.sh']),
    release('cortex-v9'),
    release('w3i-v3', ['W3I-win-x64.zip', 'support.tar.gz', 'install.ps1']),
  ])) as typeof fetch), 'w3i-v3', 'W3I must skip both macOS-only and Cortex archives');
if (process.platform === 'win32') {
  execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'scripts/verify-windows-release-selection.ps1')], { stdio: 'inherit' });
}
console.log('Windows app release verification passed.');
