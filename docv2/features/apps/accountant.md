# Accountant

Accountant manages company-specific WhatsApp accounting workflows, Google
Sheets/Drive/report receipts, shared instructions and a dedicated management
window. Setup validates the complete plan before one explicit apply operation.

Owners: Accountant modules/routes/components, `electron/accountant-main.js`,
`electron/accountant-preload.js`, Google report/sheet/drive stores and external
messenger runtime worker.

The dedicated window gets only its narrow handoff; it does not receive bot,
filesystem, browser or credential-value authority. Company conversation changes
must respect active reply ownership.

Verify: Accountant session/UI/config/Google sync verifiers, typecheck and real
account/group/report readback with a dedicated account.
