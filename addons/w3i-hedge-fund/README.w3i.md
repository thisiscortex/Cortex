# W3I Hedge Fund source boundary

This directory vendors the private `dopamineapp/hedge-fund` application for the
W3I App Store. The reviewed upstream snapshot is commit
`a2da92799fcd1d34a4bc6572a71899963027e18f` from the `main` branch.

The tracked upstream `.env` file is intentionally excluded. The legacy Reown
project identifier and QR-wallet stack are removed from the active build; no
GitHub credential or private deployment token is vendored here.

The legacy source was audited before integration. `AUDIT.md` records each
reachable subsystem, the defect cases found, and its disposition. The active
W3I build intentionally has a smaller, verifiable surface:

- W3I product naming and icon metadata;
- Arbitrum One and native USDC only for Hyperliquid bridge funding;
- official Hyperliquid Info API reads and current `vaultTransfer` signing;
- origin-compatible open-vault discovery from Hyperliquid's public stats feed,
  excluding child strategies from the aggregate/user list and revalidating a
  selected address through the official Info API;
- exact six-decimal integer amounts, transaction confirmation, and public-state
  readback;
- direct EIP-6963/EIP-1193 connection to the MetaMask extension already owned
  by Cortex Browser, with no WalletConnect or QR path; and
- no fiat on-ramp, arbitrary swap, cross-chain bridge, Solana conversion,
  custom legal signature, spot liquidation, or stored API-agent key.

The Electron host loads the resulting static runtime in a dedicated window that
uses Cortex Browser's extension partition. Before Open, Electron verifies that
MetaMask is installed, enabled, and loaded; it offers the existing reviewed
Chrome Web Store installer when MetaMask is missing. Uninstall removes only the
product receipt and obsolete legacy product storage—it never clears the shared
browser profile or MetaMask vault. The installed App Store product also exposes
a separate read-only MCP for public Hyperliquid vault/account research; it has
no wallet, signing, Electron IPC, or exchange mutation authority.

When Connect starts an approval-gated provider request, the product's isolated
preload can invoke one sender-validated host action: show the existing MetaMask
popup above the W3I window. It exposes no account, provider, signature,
transaction, filesystem, or general IPC capability. W3I immediately displays a
waiting state, and the same button can reopen a popup that the user closed while
the provider request remains pending. After approval, the wallet-session card
shows the shortened active wallet address and current network; account and chain
events reconcile that display without requiring a reload.
The connected wallet card also exposes an explicit Disconnect action implemented
through MetaMask's account-permission revocation method. Disconnecting clears the
W3I account snapshot and amount draft but does not lock MetaMask, clear the shared
browser profile, or move funds. The portfolio overview keeps wallet USDC/ETH,
Hyperliquid account value, withdrawable balance, and selected-vault equity as
separate values. Vault TVL is derived from the latest official `vaultDetails`
portfolio history rather than from a locally aggregated or cached balance.
The vault catalog mirrors Hyperliquid's protocol/user grouping, ranks open
aggregate vaults by current TVL, supports bounded search and incremental
display, and shows the connected address's public per-vault equity. Its bulk
feed is discovery-only; selection does not become actionable until
`vaultDetails` revalidates the address.

Electron serves the checked-in runtime from the internal browser's private
loopback origin rather than loading `index.html` as `file://`. MetaMask 13 can
inject `window.ethereum` into a file page without carrying its provider RPC to
the extension worker, which leaves `eth_requestAccounts` pending with no
confirmation route. The loopback server registers only this fixed runtime root,
rejects traversal and unlisted asset types, and does not add a general renderer
filesystem or IPC capability.

The removed upstream Banxa HMAC secret must be rotated in the Banxa account.
Deleting it from this repository and runtime does not revoke a credential that
may already have been copied elsewhere.

## Release channel

W3I production builds use `w3i-vX.Y.Z` tags. The macOS and Windows release
workflows build the complete Cortex application containing this checked-in
runtime, attach the platform archive, support bundle, and platform installer to
the source release, and mirror those assets to the public
`thisiscortex/w3i-dist` release with `DIST_REPO_TOKEN`. The built
`version.json` pins `publishRepo` to that same repository, so the installed W3I
build cannot switch itself onto the generic Cortex update channel.

The raw compatibility installers on `w3i-dist/main` are synchronized from the
`w3i-main` branch and default to the W3I repository. Run
`bun scripts/verify-w3i-release.ts` before tagging; release workflows refuse to
publish while those raw installers differ from the tagged source.
