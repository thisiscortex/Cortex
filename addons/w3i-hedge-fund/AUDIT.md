# W3I Hedge Fund legacy audit

Audit scope: the complete vendored `dopamineapp/hedge-fund` source snapshot at
commit `a2da92799fcd1d34a4bc6572a71899963027e18f`, its generated static runtime,
and the W3I Electron/App Store boundary. This is a correctness and authority
review, not a smart-contract audit or investment endorsement.

## Outcome

The legacy application was not safe to ship unchanged. W3I removed every
transaction path that could not be proven against current upstream contracts
or that silently continued after failure. The supported app now has two
money-moving operations, both initiated and finally approved by the user:

1. transfer native Arbitrum USDC to the official Hyperliquid Bridge2 address;
2. sign a Hyperliquid mainnet `vaultTransfer` deposit or withdrawal for a
   vault whose address/details were freshly read from the official Info API.

The W3I MCP is separately process-isolated and read-only. It can discover,
validate, assess, compare, and read public vault/account state but has no wallet,
key, IPC bridge, exchange endpoint, or signing primitive.

## Case-by-case disposition

| Legacy area | Cases checked | Finding | Disposition |
| --- | --- | --- | --- |
| Fiat on-ramp constants/helpers | request signing, iframe URL, provider errors, browser credential exposure | A Banxa HMAC secret was embedded in browser source; other provider flows depended on mutable third parties and weak error handling | Entire on-ramp surface removed. The Banxa secret must be rotated externally. |
| Token/network selector | empty/loading/error states, stale callback closures, wrong-network selection | Remote token lists could fail indefinitely; callbacks could use stale data | Removed. Active funding accepts only canonical Arbitrum USDC. |
| ParaSwap path | approval, swap failure, output asset, mining/readback | Swap errors were swallowed; deposit continued; original token could be sent after a USDC swap; unlimited approval could be unnecessary | Removed. No arbitrary-token approval or swap remains. |
| deBridge/cross-chain path | supported providers, minimum calculation, rendered dialog | Non-Arbitrum flow opened state for a dialog that was never rendered | Removed. User must arrive with native USDC on Arbitrum. |
| Solana/Hyperunit/Jupiter path | provider resolution, units, quote math, destination | Provider lookup failed; raw base units were treated as display units; Jupiter minimum math scaled twice; bridge semantics were unproven | Removed. No Solana dependencies or network registration remain. |
| Hyperliquid bridge deposit | asset, network, minimum, balance, gas, receipt | Legacy code used fixed sleeps and could continue without confirmed approval/swap | Rebuilt as direct native-USDC `transfer` on chain 42161; validates >=5 USDC, exact decimals, wallet/account, USDC/ETH balances, and receipt status. |
| API-agent wallet | generation, cancel/failure, persistence, logging, uninstall | Private key lived in renderer `localStorage`; retries could replace pending keys; sensitive diagnostics existed | Removed. Vault actions use the connected wallet for each signature; no API-agent key is generated or stored. |
| Legal/TOS action | typed data, endpoint, current official support, failures | Custom `acceptTerms2` behavior could not be validated in current official API/SDK documentation | Removed. Hyperliquid rejection is shown to the user; W3I does not invent a legal-signature flow. |
| L1 action hash/signing | msgpack field order, trailing zeros, address case, nonce, payload/hash identity | Legacy hashing normalized one action but submitted a different object, creating signature mismatch risk | Rebuilt so the exact submitted action is the exact msgpack-hashed action; lowercase addresses and monotonic nonce are enforced. Hash and signature fixtures match the official Python SDK. |
| Vault amount conversion | empty/NaN/exponent/precision/overflow/negative | `parseFloat` plus `BigNumber(...).toNumber()` accepted ambiguous input and risked precision loss | Exact string parser accepts only positive ordinary decimals with <=6 places and a 10,000,000 USDC safety cap. |
| Vault transfer response | HTTP await, API status, duplicate click, readback | Legacy method returned before HTTP completion and showed no failure/readback | Awaited request; exact success shape required; UI is locked during execution; public vault equity is polled before success is claimed. |
| Spot-token liquidation | asset index, metadata lookup, decimals, price, nonce, concurrency | All tokens used one hard-coded asset index; missing pairs could crash; concurrent orders reused a nonce; price/size precision was hard-coded | Removed. W3I Hedge Fund does not sell spot assets. |
| Account balance | zero vs failure, total vs withdrawable | Errors became fake zero; total raw USD was used as if fully withdrawable | Errors remain visible. Account value and `withdrawable` are separate fields; vault deposit validation uses `withdrawable`. |
| Vault discovery | mutable Google Sheet, unchecked array indexes, race/staleness | Unauthenticated mutable data could crash or race selection | App defaults to HLP and accepts an explicit address, then validates it through the official Info API. MCP bulk discovery labels its undocumented stats-feed trust and requires official detail validation. |
| Vault state/UI | closed/deposit state, amount validation, loader reset, errors | Join remained clickable for invalid amounts; loaders could stick; errors were swallowed | Submission is disabled for invalid/balance/closed cases; all async mutations use `try/catch/finally`; errors never imply success. |
| Reown configuration | unsupported networks, analytics, metadata, debug | Networks were advertised despite broken paths; analytics was enabled | Arbitrum only; analytics, social login, and debug disabled. |
| Electron window | Node/IPC, permissions, navigation, external URLs, uninstall | Initial isolation was sound but install disclosure described removed capabilities | Kept sandbox/context isolation/no preload/no permissions; added CSP; corrected disclosure; uninstall clears only the dedicated partition/receipt. |
| MCP authority | discovery, account reads, prompt misuse, fund movement | A general execution MCP would unnecessarily expand financial authority | Seven bounded read-only tools. Instructions require current data, risk caveats, app/wallet approval for real actions, and post-action readback. |

## Proof

- `src/domain/hyperliquid.test.ts` covers invalid/edge decimal inputs,
  bridge-minimum enforcement, exact action shape, account mismatch, and an
  independent official-Python-SDK hash/signature vector.
- `bun run verify:w3i-hedge-fund-appstore` covers source/runtime security
  invariants, isolated Electron lifecycle, all-provider MCP registration,
  TypeScript, domain tests, and a live read-only HLP MCP self-test.
- A production Webpack build proves the exact checked-in local runtime. Routine
  verification deliberately uses no funded wallet and submits no transaction.

Current protocol references:

- https://github.com/hyperliquid-dex/hyperliquid-python-sdk
- https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/signing
- https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint
- https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint
- https://github.com/hyperliquid-dex/contracts/blob/master/Bridge2.sol
