# Hyperliquid read-only monitor

This integration uses the dashboard renderer supplied in `Archive.zip` and a
separate read-only adapter. The adapter accepts one public master/subaccount
address and calls only Hyperliquid public Info/WebSocket APIs. It does not
import the archive's exchange client, webhook, notifier, or trading engine.

Commands (run from the skill root):

```bash
npm run monitor -- start --address 0xUSER_PUBLIC_ADDRESS
npm run monitor -- tunnel --address 0xUSER_PUBLIC_ADDRESS
npm run monitor -- status
npm run monitor -- stop
```

When installed from the Cortex App Store, use the Dopamine configuration modal:
save a 42-character public master/subaccount address, then choose **Start and
open monitor**. Cortex starts this same loopback service and navigates the
authenticated bootstrap URL in its internal browser. Later, **Open in internal
browser** reuses the running service; **Stop monitor** terminates it. Ordinary
readiness/status responses never expose the bootstrap token.

The local service binds to `127.0.0.1:8787`. `tunnel` starts the same local
service and the official Cloudflare Quick Tunnel command, then prints a
token-protected `https://*.trycloudflare.com/m/<token>` URL. Every HTML, API,
and event-stream route requires the session cookie established by that initial
URL. The tunnel is temporary; the URL changes after restart. Quick Tunnels are
for testing/development. Use a named Cloudflare Tunnel with Access for a future
production deployment.

Authenticated read-only routes:

- `GET /api/health`
- `GET /api/snapshot`
- `GET /api/market-data?symbol=BTCUSDT&exchange=combined&tf=1h`
- `GET /api/events`

The archive dashboard refreshes through authenticated HTTP polling, so it does
not depend on SSE. The event endpoint works locally and with named tunnels;
Cloudflare currently documents Quick Tunnel SSE as unsupported/buffered.

The archive UI still calls `/api/market_data`; that authenticated alias is kept
for visual compatibility. Symbols, exchanges, and timeframes are allowlisted.
There are no order, cancel, config-write, webhook, or arbitrary-address routes.

Runtime PIDs, tokens, logs, and URLs are owner-only under `run/monitor`. The
Python virtual environment and an optional checksum-verified cloudflared
`2026.7.2` binary are stored under ignored `.runtime/` paths.
