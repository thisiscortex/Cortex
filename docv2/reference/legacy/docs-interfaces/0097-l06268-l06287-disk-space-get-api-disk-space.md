### Disk space (`GET /api/disk-space`)

Same-origin, `runtime = 'nodejs'`, `force-dynamic`, `Cache-Control: no-store`.
Returns `{ freeBytes: number | null, totalBytes: number | null, level: 'ok' | 'low' | 'critical' | 'unknown' }`
and never a filesystem path. Free space is `statfs` `bavail * bsize` for
`CORTEX_DATA_DIR` and the home directory (deduplicated by volume `dev`; the
smaller value wins). `low` below 5 GiB (clears only above 5.5 GiB), `critical`
below 1 GiB, `unknown` when `statfs` fails (the UI never warns on `unknown`).
macOS purgeable space can make `statfs` lower than Finder, so the UI says
"about X GB". The result is cached ~15 s on `globalThis.__cortexDiskSpaceCache`.
`CORTEX_DISK_FREE_BYTES_OVERRIDE` (bytes) is honored only when `NODE_ENV` is not
`production`. The renderer polls every 60 s while a composer is visible and
online, and immediately after a turn ends or an ENOSPC/EDQUOT send failure.

Electron: `ipcMain.handle('disk-space:open-storage')` (no argument) opens
`x-apple.systempreferences:com.apple.settings.Storage` on macOS or
`ms-settings:storagesense` on Windows and returns `false` elsewhere; the
preload exposes it as `claudeSessions.diskSpace.openStorage()`. The URL is
chosen on the main side only. The button is hidden when the bridge is absent.

