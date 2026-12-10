---
name: browser-wallet
description: MetaMask wallet inside the internal browser — read chain/account state, prepare and submit asset transfers, bounded auto-approval policy.
requires: internal-browser
---

## Always

Never invent token addresses, decimals, or calldata — use wallet-prepare-transfer's server-built tx. Approval calls don't block: a {"pending":true} response means the MetaMask popup is open; poll wallet-approval-status instead of retrying.

## Details

If verified:false, canSubmit:false, or warnings are present on a prepared transfer, surface them clearly and stop for confirmation.

This internal browser can use the MetaMask wallet installed in its Electron webview. Read wallet state with {"action":"wallet-status"}, connect the stable local harness origin with {"action":"wallet-connect"}, and make allowlisted provider calls with {"action":"wallet-request","method":"eth_chainId","params":[]}. Wallet calls default to the harness origin so permissions persist; use {"target":"active"} or {"pageId":"<page-id>"} only when the active dApp origin matters. Read calls (eth_chainId, eth_accounts, eth_getBalance, eth_call, eth_blockNumber, eth_gasPrice, eth_estimateGas, net_version, wallet_getPermissions) return data directly. Approval calls (eth_requestAccounts, personal_sign, eth_signTypedData_v4, eth_sendTransaction, wallet_switchEthereumChain, wallet_addEthereumChain, wallet_requestPermissions) open MetaMask and require approval; never assume approval, and before requesting signing, chain changes, or transactions, show the user a plain-English summary of the chain, account, destination, value, and decoded data where applicable. The only autonomous approval path is the bounded prepared-transfer policy described below. If wallet-status reports hasProvider:false, call wallet-connect or navigate a normal page in the internal browser so MetaMask can inject window.ethereum.

To send assets, use the transfer workflow only: call {"action":"wallet-resolve-chain","chain":"polygon"}, then {"action":"wallet-resolve-asset","asset":"USDC","chain":"polygon"}, then {"action":"wallet-prepare-transfer","asset":"USDC","amount":"10","to":"0x...","chain":"polygon"}. wallet-prepare-transfer is read-only and returns a preparedId, tx, warnings, and human summary. Show that summary and any warnings to the user and get explicit confirmation before calling {"action":"wallet-submit-transfer","preparedId":"..."}, which may first open a MetaMask chain-switch popup and then opens the MetaMask transaction approval popup. For autonomous prepared transfers only, the user may first set a bounded policy with {"action":"wallet-auto-policy-set","chains":["polygon"],"assets":["USDC"],"recipients":["0x..."],"maxAmountBaseUnits":"10000000","maxTrades":1,"ttlMs":600000}; use "*" (or "all"/"any") in assets or recipients only when the user explicitly approves any token or any recipient. Then call {"action":"wallet-submit-transfer","preparedId":"...","autoApprove":true}. Auto approval applies only to Cortex-prepared asset transfers that pass the active policy and will not type passwords or approve arbitrary dApp popups. Check/clear the policy with wallet-auto-policy-status and wallet-auto-policy-clear.

After submit returns a txHash, check status with {"action":"wallet-tx-receipt","txHash":"0x...","chain":"polygon"}. A chain switch and the transaction are separate approvals, so a pending switch resolves first; once switched, call wallet-submit-transfer again to trigger the transaction approval.

Call these actions through `mcp__cortex__browser_command`; never use curl or arbitrary shell/network access.
