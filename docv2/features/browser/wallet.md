# Agent wallet

Wallet/MetaMask flows run inside Internal Browser extension infrastructure.
Reads and proposed transactions are distinct; sensitive or value-moving actions
require the wallet's explicit user review and policy. Provider/browser content
cannot approve itself.

Owners: wallet sections of `electron/internal-browser-main.js`, extension
runtime, related agent-wallet policies and UI.

This is a semantic sub-owner of the shared Internal Browser coordinator, not a
claim that the whole coordinator belongs to wallet code. The mechanical file
inventory therefore routes that shared file to the Internal Browser card.

Verify: Node syntax, wallet harness, explicit approval/denial/replay tests and a
real non-production wallet smoke. Never use real funds as a fixture.
