# 001 - AI Trader socket status indicator blinks red/green continuously

Date: 2026-07-21

Status: open; diagnosed, not fixed

Severity: high — the visible symptom is cosmetic, but the underlying cause is a
sustained connection-churn and disk-write loop against a live mainnet account

Component: AI Trader (native Electron migration), Hyperliquid socket ownership

Related: `plans/ai-trader-cortex-llm/README.md` (migration contract),
commit `f8a5110` (native Electron migration), commit `621f6c6`
(unified accounts / login refresh hook)

## Symptom

The socket status dot in the top-right of the reviewed AI Trader UI flips
between green and red continuously, roughly twice per second, indefinitely.

## Summary

Two independent components both own the single boolean storage key
`socketState`, and they disagree permanently.

The Cortex-native Hyperliquid socket is healthy the entire time. A second,
orphaned socket owned by the reviewed bundle is stuck in an unbreakable
connect → self-destruct → reconnect loop, and every iteration of that loop
writes `socketState` twice. The indicator faithfully renders that fight.

This contradicts the migration contract, which assigns socket ownership
exclusively to the native runtime. From the header of
`electron/ai-trader-native-runtime.js`:

> The native process owns the Hyperliquid public account feed and all state it
> produces. The reviewed private worker is still used for its version-pinned
> signing/exchange adapter at the separately guarded execution boundary; it is
> **not the UI socket, storage owner, or legacy-message dispatcher**.

The reviewed socket running at all is the defect. The blinking dot is only how
it became visible.

## Impact

Cosmetic:

- The status dot is meaningless — it does not reflect the socket that actually
  feeds prices, balances, and positions.
- Users reasonably read a flashing red indicator as "my trading bot is
  disconnected" and may re-login or restart, which does not help.

Not cosmetic:

- **Connection churn.** ~2.5 TLS handshakes per second against
  `api-ui.hyperliquid.xyz`, sustained for as long as the app is open. Measured
  147 sockets in `TIME_WAIT` in a single snapshot. This is the kind of traffic
  pattern that attracts venue rate limiting or IP blocking, on an account that
  can place real orders.
- **Disk write amplification.** Every `socketState` flip calls `persist()` in
  `createNativeAiTraderStorage`, which re-serializes the *entire* storage
  object and performs `writeFileSync` + `rename`. That is roughly 2.5 full-file
  rewrites per second, continuously, on a file that holds the API wallet
  private key, balances, positions, and job queue state.
- **Wasted CPU** in the utility engine process for a socket whose data is
  discarded — the native runtime is the authoritative feed.
- **Masked real failures.** Because the dot is always flickering, a genuine
  native socket outage is now invisible to the user.

## Evidence

All evidence gathered read-only against the running app on 2026-07-21.
The storage file contains the Hyperliquid API wallet private key; every
inspection below extracted named non-secret fields only.

### 1. The native socket is healthy while the flag says otherwise

`~/Library/Application Support/Cortex/ai-trader-native-storage.json`:

```
nativeSocketStatus: {
  phase:         "connected",
  reconnectAttempt: 0,
  network:       "mainnet",
  connectedAt:   2026-07-21T13:11:05.940Z,   (6+ minutes earlier)
  lastMessageAt: 2026-07-21T13:17:43.577Z    (current)
}
socketState: false          ← contradicts phase
```

### 2. The flag flips ~2.5×/s while the native phase never changes

Sampling the storage file every 150 ms for 25 s:

```
t+ 0.01s  socketState=False  nativePhase=connected
t+ 0.17s  socketState=True   nativePhase=connected
t+ 0.33s  socketState=False  nativePhase=connected
t+ 1.33s  socketState=True   nativePhase=connected
…
total transitions in 25s: 62
```

`nativePhase` is `connected` in every sample.

### 3. The writes are single-key, which excludes the native runtime

Diffing full storage snapshots at each transition:

```
socketState False -> True   co-changed keys: []
socketState True -> False   co-changed keys: []
socketState False -> True   co-changed keys: []
…
```

`recordSocket()` (`electron/ai-trader-native-runtime.js:484-497`) always writes
`socketState` **and** `nativeSocketStatus` in the same `write()` call, so it is
structurally incapable of producing a lone `socketState` change. The reviewed
bundle writes the key by itself, at three sites in class `Id`
(`electron/app-plugins/ai-trader/runtime/js/background.js`):

```js
// onopen
this._socketState = true;  chrome.storage.local.set({socketState: true})
// onMessage
chrome.storage.local.set({socketState: true})
// handleSocketError
await chrome.storage.local.set({socketState: false})
```

These are the only three `chrome.storage.local.set({socketState: …})` call
sites in the entire reviewed bundle.

### 4. The reviewed socket is thrashing, and it is a different process

```
$ netstat -an -p tcp | grep 13.227.185.
    1 13.227.185.28.443   ESTABLISHED     ← api.hyperliquid.xyz  (native runtime, healthy)
    4 13.227.185.28.443   TIME_WAIT
    1 13.227.185.51.443   ESTABLISHED     ← api-ui.hyperliquid.xyz (reviewed socket)
    1 13.227.185.51.443   FIN_WAIT_1
  147 13.227.185.51.443   TIME_WAIT       ← churn
```

`13.227.185.51` resolves under `api-ui.hyperliquid.xyz` only (repeated `dig`
across the rotating CloudFront set); `api.hyperliquid.xyz` never returns it.
Ownership:

```
$ lsof -nP -iTCP@13.227.185.51
Electron  15519  …  ->13.227.185.51:443 (ESTABLISHED)
```

PID 15519 is the AI Trader utility engine process, distinct from the Electron
main process (15060) that hosts the native runtime.

### 5. The indicator reads only this one boolean

`electron/app-plugins/ai-trader/runtime/js/vendor.js`, component `li`:

```js
const [e, t] = useState(true);
const i = (changes) => {
  if (changes?.socketState && changes.socketState.newValue !== changes.socketState.oldValue)
    t(changes.socketState.newValue);
};
useEffect(() => {
  chrome.storage.local.get(['socketState']).then(({socketStatus: e}) => t(e));
  chrome.storage.onChanged.addListener(i);
  …
}, []);
… bg: e ? 'green.500' : 'red.500'
```

## Root cause

The reviewed socket invalidates itself on every message, then resurrects itself
with the same stale identity.

```js
// class Id, background.js
onMessage(t) {
  chrome.storage.local.get(["latestSocketId"])
    .then(({latestSocketId}) => { if (latestSocketId !== this._socketId) this.selfDestroy() });
  …
  chrome.storage.local.set({socketState: true})           // green
}

async handleSocketError(t) {
  await chrome.storage.local.set({socketState: false});   // red
  this._socketState = false;
  this.selfDestroy();
  await delay(200);
  this.renewSocket("socket error");                       // same stale _socketId
}
```

`_socketId` is fixed at construction. The reviewed code only ever writes
`latestSocketId` together with a matching new `Id` instance (in its `LOGIN`
handler and in `Dd`, the `RELOAD_WEBSOCKET` handler), so under the original
extension the two always agreed.

The native runtime also writes that key, without constructing an `Id`:

```js
// electron/ai-trader-native-runtime.js:668-676
async function reloadSocket() {
  await destroySocket({ permanent: false });
  …
  const id = now();
  await write({ latestSocketId: id });      // ← stamps the reviewed socket's kill-switch
  return openSocket();
}
```

Confirmed on disk: `latestSocketId = 1784639465831` = 20:11:05, identical to
`cortexHyperliquidConnectedAt` — written by the native runtime, not by the
reviewed bundle.

From that moment the reviewed socket can never match again. It self-destructs,
`handleSocketError` revives it 200 ms later with the *same* `_socketId`, it
connects, writes `socketState: true`, receives a message, self-destructs, and
repeats forever. Each cycle emits one green and one red.

### Why the reviewed socket exists in this session

The user logged in through the reviewed UI rather than the Cortex connect card.
Storage evidence: `keys.walletAddress` present, `keys.vaultAddress` absent,
`cortexHyperliquidNetwork` **absent**. That is the signature of the reviewed
`LOGIN` handler, which constructs `Nd = new Id(payload, "NewInstanceAfterLogin", e)`.

### Why it started now

Commit `621f6c6` added a native refresh hook to the reviewed login path
(`electron/ai-trader-main.js:274-281`):

```js
if (message.type === 'LOGIN') {
  const exchange = String(message.payload?.exChangeType || '').toLowerCase();
  if (exchange === 'hyperliquid') {
    void nativeRuntime.refreshAll().then(() => nativeRuntime.reloadSocket()).catch(…);
  }
}
```

Order of events on a reviewed-UI Hyperliquid login:

1. Reviewed `LOGIN` handler sets `latestSocketId = E1` and creates `Id` with
   `_socketId = E1`. Consistent.
2. The hook above runs `refreshAll()` (three REST calls), then `reloadSocket()`,
   which overwrites `latestSocketId = E2`.
3. `E2 !== E1` permanently. The loop begins.

Before `621f6c6`, `reloadSocket()` was not invoked on this path, so the two
identities did not collide on login.

## Contributing design problems

1. **Split ownership of one key.** `socketState` is written by both the native
   runtime (2-key atomic write, transition-driven) and the reviewed bundle
   (1-key writes, message-driven). Nothing arbitrates.
2. **The native runtime cannot re-assert the flag.** It writes `socketState`
   only inside `recordSocket()`, which runs on phase transitions. Once another
   writer sets `false`, the flag stays wrong until the next reconnect, even
   though `touchSocketMessage()` proves messages are still arriving.
3. **`latestSocketId` is a shared kill-switch with two writers and one
   consumer.** The native runtime writes it without honouring its contract
   (stamp it only when you also own the socket it identifies).
4. **The indicator has its own bug.** Its mount handler destructures
   `socketStatus` from a `get(['socketState'])` — wrong key name, always
   `undefined` — so the dot reads red on every page load regardless of state.

## Proposed fixes

Constraint: the reviewed bundle is pinned and must not be edited. The migration
contract requires adding seams around it, and
`scripts/verify-ai-trader-bundle.ts` asserts on its minified identifiers.
All options below are Cortex-side.

### Option A (recommended) — stop the reviewed socket from existing

The native runtime is the designated socket owner; the reviewed socket has no
consumer. Neutralise it at the worker-bridge seam, the same pattern already
used for `cortexPatchHyperliquidAdapter` and the `c.H.getExchange` patch in
`electron/ai-trader-worker-bridge.js`.

Preferred mechanism: after the reviewed `LOGIN` handler returns, dispatch the
reviewed `DESTROY_SOCKET` message so the bundle tears down `Nd` through its own
reviewed code path, and do it **before** `reloadSocket()` stamps
`latestSocketId`. Pros: uses a reviewed, already-policy-allowed message
(`DESTROY_SOCKET` is in `LEGACY_UI_MESSAGE_POLICIES` and
`CORTEX_LEGACY_MESSAGE_TYPES`); no monkey-patching; the socket never enters the
loop. Cons: relies on `LOGIN` being the only construction site — verify `Dd`
(`RELOAD_WEBSOCKET`) cannot resurrect it, noting `Dd` only rebuilds when `Nd`
is already non-null, which favours this approach.

### Option B — drop `socketState` writes at the engine storage boundary

In `extensionStorage` (`electron/ai-trader-worker-bridge.js:831`), strip
`socketState` from `set` payloads originating in the engine, so the native
runtime becomes the sole writer. Pros: minimal, surgical, immediately fixes the
indicator. Cons: treats the symptom — the socket keeps churning connections and
burning CPU; the disk-write amplification is fixed but the network churn is not.
Only acceptable combined with Option A.

### Option C — make the native runtime re-assert the flag

Have `touchSocketMessage()` also write `socketState: true` while phase is
`connected`. Pros: self-healing against any future competing writer. Cons: turns
a per-message no-op into a potential storage write; must rely on `set()`'s
unchanged-value skip to avoid a new write storm. Defensive only, not a fix.

### Option D — stop stamping the shared kill-switch

Remove the `latestSocketId` write from `reloadSocket()`
(`electron/ai-trader-native-runtime.js:674`), or namespace the native socket id
under a Cortex-owned key. Pros: removes the cross-component interference at its
source. Cons: `latestSocketId` is also cleared by `disconnect()` and read by the
reviewed bundle; changing it needs care so a genuinely stale reviewed socket can
still be retired.

Recommended combination: **A + D**, with **B** as a belt-and-braces guard, and
the indicator's own wrong-key mount bug noted separately since it lives in the
pinned bundle and can only be worked around by seeding `socketState` before the
page loads.

## Verification for any fix

Automated (`scripts/verify-ai-trader-bundle.ts`):

- Assert the engine cannot write `socketState` (Option B), or that a reviewed
  `LOGIN` for Hyperliquid is followed by `DESTROY_SOCKET` before
  `reloadSocket()` (Option A).
- Assert `recordSocket` remains the only Cortex-side writer of `socketState`.
- Regression fixture: simulate a reviewed `LOGIN` and assert exactly one
  `latestSocketId` write and one socket owner afterwards.

Manual:

- Log in through the reviewed UI with Hyperliquid on testnet, then sample
  `socketState` for 60 s: expect **zero** transitions while the native phase
  stays `connected`.
- `netstat -an -p tcp | grep -c <api-ui IP>` must stay flat (no growing
  `TIME_WAIT` set).
- Confirm the storage file's mtime updates at the socket message cadence, not
  at ~2.5 Hz.
- Confirm the dot shows green while connected and red when the native socket is
  genuinely stopped (`DESTROY_SOCKET` from the UI).

## Reproduction

1. Open AI Trader and log in to Hyperliquid **through the reviewed UI login
   form** (not the Cortex connect card), so `cortexHyperliquidNetwork` is never
   written and the reviewed `Id` socket is constructed.
2. Watch the top-right socket dot: it begins alternating within seconds.
3. Confirm from outside the app:
   ```bash
   # flag flips while the native socket is stable
   python3 -c "…poll ai-trader-native-storage.json for socketState + nativeSocketStatus.phase…"
   # connection churn
   netstat -an -p tcp | grep 'api-ui IP' | awk '{print $6}' | sort | uniq -c
   ```

## Note on an unrelated finding surfaced during diagnosis

The same storage inspection showed `cortexHyperliquidNetwork` **absent** while
`nativeSocketStatus.network` is `"mainnet"` and `accountMode` is `unified` with
real balances. The reviewed `LOGIN` path never writes that key, so
`connectionContext()` (`electron/ai-trader-native-runtime.js:78`) falls through
to its `'mainnet'` default, bypassing the `AI_TRADER_CORTEX_MAINNET` rollout
gate that guards the Cortex connect path. Four call sites disagree on the
default for this key — `ai-trader-native-runtime.js:78` and `:759` default to
`mainnet`, `ai-trader-worker-bridge.js:927` and `:1163` default to `testnet` —
so the engine can report "testnet" while orders route to mainnet.

That is a separate, higher-severity defect and should get its own issue rather
than being fixed inside this one.
