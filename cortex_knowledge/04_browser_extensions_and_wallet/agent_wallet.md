# Agent Wallet & MetaMask Security Integration Architecture

> **Wikilinks**: [[INDEX]] | [[internal_browser]] | [[chrome_extensions]]  
> **Tags**: `#browser/wallet` `#crypto/metamask` `#web3` `#security`

## 1. Overview & Purpose
Cortex integrates **Web3 Wallet Capabilities (Agent Web3 Wallet / MetaMask Integration)** enabling AI Agents to interact with Web3 dApps inside the embedded Internal Browser.

This document details the RPC Interceptor Guard intercepting `window.ethereum` calls, the automated transaction Policy Engine, and security boundaries ensuring crypto assets are never signed autonomously without explicit user confirmation.

---

## 2. Wallet RPC Interceptor & Policy Engine Architecture

```mermaid
flowchart TD
    subgraph DAppLayer["Web3 dApp in Internal Browser"]
        dApp["dApp Frontend (Web3.js / Ethers.js)"]
        EthereumObject["window.ethereum (Injected Provider)"]
    end

    subgraph GuardLayer["Wallet Security Interceptor Layer"]
        RPCGuard["Wallet RPC Interceptor Guard"]
        PolicyEngine["Cortex Wallet Policy Engine"]
    end

    subgraph UserApproval["User & Extension Approval"]
        ApprovalModal["MetaMask Popup / Cortex Wallet Approval Modal"]
        UserAction["User Approve / Reject Click"]
    end

    dApp -->|eth_sendTransaction / eth_signTypedData| EthereumObject
    EthereumObject --> RPCGuard
    RPCGuard --> PolicyEngine
    
    PolicyEngine -->|Exceeds limit / Suspicious tx| ApprovalModal
    ApprovalModal --> UserAction
    UserAction -->|Approve| ExecuteTx["Dispatch Tx to Blockchain Network"]
    UserAction -->|Reject| BlockTx["Reject Tx & return User Rejected error"]
```

---

## 3. Key Security Controls & Policy Rules

1. **Explicit Transaction Boundaries**:
   - AI Agents may read account information (`eth_accounts`, `eth_blockNumber`, `eth_getBalance`), but are **strictly prohibited from silently signing** fund transfers (`eth_sendTransaction`) or message signatures (`personal_sign`, `eth_signTypedData_v4`) without passing through the Policy Engine.

2. **Policy Engine Configuration**:
   - Configurable maximum transaction value limits per tx / per day.
   - Allowlisted smart contract addresses.
   - Automated rejection of insecure legacy `eth_sign` calls (Blind Signing Protection).

3. **Context Isolation**:
   - Crypto wallet private keys remain securely stored inside the user-managed MetaMask extension protected by password. Cortex never reads or stores raw private keys.

---

## 4. Primary Implementation Files & Symbol Map

| Component | Absolute Path | Key Symbols & Responsibilities |
|---|---|---|
| Browser Main Controller | [`electron/internal-browser-main.js`](file://<repo-root>/electron/internal-browser-main.js) | Handles Agent Wallet IPC and registers RPC interceptors. |
| Extension Manager | [`lib/browser-extensions.ts`](file://<repo-root>/lib/browser-extensions.ts) | `getMetaMaskExtension()`, manages extension loading. |
| Wallet UI Controls | [`components/InternalBrowser.tsx`](file://<repo-root>/components/InternalBrowser.tsx) | Renders wallet status and connected dApp list. |

---

## 5. Supported Web3 RPC Methods

- Read Methods: `eth_accounts`, `eth_requestAccounts`, `eth_chainId`, `eth_getBalance`, `eth_call`, `eth_estimateGas`.
- Guarded Write Methods: `eth_sendTransaction`, `eth_signTransaction`, `personal_sign`, `eth_signTypedData_v4`.

---

## 6. Verification Commands

```bash
# 1. Typecheck TypeScript
bunx tsc --noEmit

# 2. Syntax check for Browser Main Process
node --check electron/internal-browser-main.js

# 3. Test Electron environment with MetaMask Extension
bun run electron:dev
```
