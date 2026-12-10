---
name: wallet-backed-apps
description: Wallet approvals for installed App Store apps — unlock gate, chain identity, app-prepared transactions.
requires: internal-browser
---

## Always

Never build or edit an app's transaction. Only the owning app's own MCP may produce `to`, `value`, and `data`; pass what it returns through verbatim, with no added, removed, or "corrected" field. If an app has no prepared-transaction tool, it has no agent submit path — say so rather than assembling one.

A locked wallet is not a missing wallet. `hasProvider:true` with `accounts:[]` means locked: ask the user to unlock it and wait. Never install, enable, or reload the extension to "fix" locked — that path is for a wallet that is genuinely absent, and reloading a working wallet drops its connections.

Approval is the user's. Show the chain, account, destination, value, and what the call does in plain language, and get an explicit yes before submitting. An app-prepared transaction is never eligible for the bounded auto-approval policy, which accepts only Cortex-prepared asset transfers — `autoApprove` does nothing here.

A prepared transaction is not a submitted one. Claim nothing happened on chain until you have a receipt and have re-read the app's own state.

## Details

Installed App Store apps that need a wallet do not each ship one. They share the internal browser's extension partition, so there is a single MetaMask across the W3I Browser and every wallet-backed app window: unlocking it once covers all of them, an account connected once stays connected, and the wallet the user can see in the browser is the one that will sign for the app. That is what lets an agent drive a write for an app whose own window it cannot reach — the app builds the bytes, and the shared wallet approves them.

Reach the wallet through `mcp__cortex__browser_command`; never use curl or arbitrary shell or network access. `browser-wallet` covers Cortex's own asset-transfer workflow, chain/account reads, and the auto-approval policy; this guide covers transactions an installed app built.

### Which apps

Each app's own skill is the authority on whether it prepares transactions and which tool does it. W3I Auction prepares writes through `prepare_auction_action` and expects the flow below. W3I Hedge Fund uses the same shared MetaMask for its funding actions. W3I One Tap Sell deliberately withholds executable transaction bytes and keeps its typed 60-second review inside the app — there is no agent submit path for it, and that is a boundary to respect, not a gap to work around.

### The approval flow

1. **Wallet state.** `{"action":"wallet-status"}`. `hasProvider:false` means the provider has not been injected into the current page — call `{"action":"wallet-connect"}` or navigate a page first. Empty `accounts` means locked; stop and ask.
2. **Use a real account.** Take the address from `accounts` and give it to the app as the actor it should prepare for. An app that prepares for an account the wallet has not authorized produces a transaction MetaMask will reject.
3. **Match the chain.** Compare `wallet-status.chainId` to the chain the app prepared for. If it differs, `{"action":"wallet-request","method":"wallet_switchEthereumChain","params":[{"chainId":"0x..."}]}`. This is its own approval and it does not block: `{"pending":true}` means the popup is open, so poll `{"action":"wallet-approval-status"}` rather than reissuing the request. The switch and the transaction are two separate approvals.
4. **Ask the app for the transaction**, then show the user its summary and warnings.
5. **Submit for approval.** `{"action":"wallet-request","method":"eth_sendTransaction","params":[<the app's tx object, verbatim>]}`, then poll `wallet-approval-status`. A rejection is a normal outcome, not an error to retry around.
6. **Confirm.** `{"action":"wallet-tx-receipt","txHash":"0x..."}`, then re-read through the app's own read tools and report what actually changed.

If anything moved between preparing and approving — a new bid, a changed fee, an expired window — ask the app to prepare again instead of submitting the older bytes.

### What the wallet will not do

No Cortex surface holds a private key or recovery phrase, and none can type a wallet password, approve an arbitrary dApp popup, or sign on the user's behalf. A wallet-backed app's preload can only display MetaMask; it accepts no transaction from an agent. If a task appears to need any of that, it needs the user instead.
