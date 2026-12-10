# TradingView Pine and webhook integration

## Included Pine files

The user-supplied TradingView files are installed under `strategies/tradingview/pine/`:

- `ATF_Signals_Cleaned.pine`: ATF/channel, SuperTrend, EMA, Fib, snap-back, and range signals. Its dynamic alerts use the Dopamine `coinPair/signalType/resolution` contract.
- `fib_882_941.pine`: Fibonacci sniper indicator. Its alerts use `action/symbol/tf`; the adapter maps `FIB_61_8`, `FIB_78_6`, `FIB_88_2`, and `FIB_94_1` long/short actions.
- `liquidation_heatmap.pine`: chart-only liquidation visualization; it does not emit trade alerts.

The two malformed range-alert JSON separators in the supplied ATF file were corrected during integration. Strategy calculations and defaults were otherwise retained.

## Safety boundary

The webhook is supplementary to the configured WebSocket or JSONL signal source. It is disabled by default, binds only to loopback, and will not start unless a secret of at least 24 bytes exists in `TRADINGVIEW_WEBHOOK_SECRET` (or the configured `secretEnv`).

Every accepted payload is normalized before it reaches `handleIncomingSignal`. Existing direction, pair, timeframe, trend, duplicate, position-conflict, sizing, execution, and TP/SL rules remain in force. An `atf_channel` alert receives no automatic filter bypass. Pine-provided SL/TP prices are stored as signal metadata only; the configured Hyperliquid risk and rule engine remains authoritative.

The webhook adapter never reads a wallet address or private key and has no order, cancel, configuration-write, or arbitrary callback endpoint.

## Configuration

```json
{
  "signalSource": {
    "type": "websocket",
    "tradingViewWebhook": {
      "enabled": false,
      "host": "127.0.0.1",
      "port": 8790,
      "secretEnv": "TRADINGVIEW_WEBHOOK_SECRET"
    }
  }
}
```

Keep `host` on `127.0.0.1`. For live TradingView delivery, put a stable HTTPS reverse proxy or named Cloudflare Tunnel in front of only `http://127.0.0.1:8790/webhook`. Do not expose port 8790 directly and do not reuse the read-only monitor tunnel.

After setting a strong secret in the service environment, change `enabled` to `true` and restart the normal trading service. Check without printing the secret:

```bash
npm run tradingview -- status
curl -sS http://127.0.0.1:8790/health/tradingview
```

Validate alert examples without sending or trading:

```bash
npm run tradingview -- validate --file references/tradingview-alerts/atf-example.json
npm run tradingview -- validate --file references/tradingview-alerts/fib-example.json
```

Authenticated loopback delivery test:

```bash
curl -sS -X POST \
  -H "Content-Type: application/json" \
  -H "X-Webhook-Secret: $TRADINGVIEW_WEBHOOK_SECRET" \
  --data @references/tradingview-alerts/atf-example.json \
  http://127.0.0.1:8790/webhook
```

This last command passes the signal to the running service. Use it only when the service's current `dryRun` and live-trading state are understood.

## TradingView alert setup

For `ATF_Signals_Cleaned.pine`:

- Condition: `ATF + Signals` → `Any alert() function call`
- Message: `{{alert_message}}`
- Frequency: `Once Per Bar`
- Webhook URL: `https://<STABLE_HTTPS_HOST>/webhook?secret=<UNIQUE_SECRET>`

For `fib_882_941.pine`, use `Any alert() function call` for its dynamic 88.2/94.1 alerts. The individual `SNIPER ...` alert conditions also support 61.8/78.6 payloads.

The query-string secret is supported because TradingView's alert setup does not provide custom HTTP headers. Keep it unique to this endpoint and ensure proxy access logs do not record query strings.

## Accepted schemas

ATF/Dopamine form:

```json
{"id":"atf-SOLUSDT-5-1784250000000","coinPair":"SOLUSDT","signalType":"greendot","resolution":"5","indicatorType":"atf_channel","extra":{"price":148.1,"trigger":"band_touch"}}
```

Fib form:

```json
{"action":"FIB_88_2_SHORT","symbol":"ETHUSDT","close":3450.25,"sl":3525.5,"tp":3299.75,"tf":"60","time":"2026-07-17T03:00:00Z"}
```

Numeric TradingView intervals are normalized (`15` → `15m`, `60` → `1h`, `1440` → `1d`). Unknown signal types, malformed symbols, unsupported timeframes, invalid numbers, oversized bodies, missing secrets, and non-JSON requests are rejected before dispatch.
