#!/usr/bin/env node
// Screen stream publisher process (spawned on demand by the computer MCP
// server, one per machine). Captures at N fps, broadcasts full-or-marker
// frames on the unix socket, and keeps the latest-frame cache warm for the
// screenshot tool. Exits after --ttl seconds; the server re-spawns on demand.
import { startScreenStream } from './screen-stream.mjs';
import { writeCacheFrame, writeHeartbeat, claimPublisherPid } from './screen-stream-cache.mjs';

const args = process.argv.slice(2);
function flag(name, fallback) {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] !== undefined ? Number(args[i + 1]) || fallback : fallback;
}
const ttlSec = Math.min(600, Math.max(30, flag('--ttl', 120)));
const fps = Math.min(5, Math.max(1, flag('--fps', 2)));

claimPublisherPid();
const stream = await startScreenStream((await import('./screen-stream-cache.mjs')).streamSocketPath(), {
  fps,
  onTick: ({ digest, changed, bytes }) => {
    writeHeartbeat();
    if (changed) writeCacheFrame({ digest, bytes });
  },
});
setTimeout(() => {
  stream.stop().catch(() => {}).finally(() => process.exit(0));
}, ttlSec * 1000);
