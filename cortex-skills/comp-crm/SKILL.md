---
name: comp-crm
description: Install, configure, test, start, and use Comp AI CRM through Cortex while keeping OAuth secrets and destructive data removal user-controlled.
---

## Always

Read live CRM setup state before giving instructions. Use the `crm` MCP setup tools for installation, redacted readiness, runtime status, and startup; do not use shell commands, edit managed files, request OAuth secrets in chat, or claim CRM is ready from a model catalog alone. Purge is intentionally unavailable to agents and must remain a direct human action in the Cortex App Store card.

## Details

The supported flow is:

1. Call `crm.installation_status`. If installation is absent or deactivated, explain that install requires macOS, Git, Bun 1.3.12+, package-network access, and free configured ports, then call `crm.install` only when the user has asked to install or continue setup. Cortex approval and App Store entitlement remain authoritative.
2. Call `crm.configuration_readiness`. It returns redacted state only. If OAuth is incomplete, ask the user to open the Comp AI CRM Store card and enter `ALLOWED_SIGN_IN` plus Google or Microsoft OAuth credentials there. Never ask them to paste a client secret into chat and never attempt to write it through a tool.
3. The user must select a signed-in Cortex Claude, Codex, or Grok model and accept the versioned provider disclosure on the Store card. A catalog entry is not proof of working inference; call `crm.test_model` and report policy-blocked, signed-out, quota, timeout, or unavailable results exactly. The probe sends only a synthetic nonce and pins readiness to that exact provider/model/reasoning selection.
4. Call `crm.start_runtime` only after readiness is complete. Re-read `crm.runtime_status`; all app, API, agent, and managed Postgres checks must be healthy before saying the CRM is ready.
5. Open Comp AI CRM through its dedicated Cortex desktop window, let the user sign in, and guide the workspace profile onboarding. Context.dev enrichment is optional in the Cortex-managed build and must not block access.

After installation, the same `crm` MCP exposes the curated record tools. Read tools may run directly. Every write remains subject to Cortex provider-MCP approvals. `Cortex Agent` attribution is for agent-authored activities and deal-stage history; do not describe it as the human sales owner. There are no delete, bulk mutation, auth/settings, mailbox/calendar administration, enrichment, custom-field schema, team-agent-builder, or purge tools.

Closing the CRM browser tab does not stop the runtime. Stopping or exiting Cortex stops the app/API/agent/database processes while preserving data. Deactivate keeps source, configuration, secrets, and database data; only the direct human Purge action removes them.
