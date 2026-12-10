# Cortex's tenant package for the OpenBot app

Copied to `OPENBOT_DIR/tenant` by `lib/openbot-installer.ts` and mounted into
the `openbot-app` container, which reads it through `TENANT_PACKAGE_DIR`
(upstream `server/src/config.ts`).

## Why this exists

Without it the app falls back to upstream's own default, `../examples/fintech`
— so every Cortex user was being handed a fintech demo tenant: a General
Assistant, a Knowledge bot wired to a Drive connector nobody connected, and a
"Risk Analyst" that was secretly our CLI coworker under a borrowed name.

## Why the coworker is declared here rather than created by hand

A `remote-ag-ui` agent needs two things Cortex already has and the person
does not: the AG-UI URL and the shared token. Upstream reads the first from
`${MANAGED_AGENT_AG_UI_URL}` at load time (`server/src/tenant-package.ts`,
`expandEnvironment`) and sends the second as `x-openbot-agent-token` on every
call, from `MANAGED_AGENT_TOKEN`. Both are written into `openbot.env` at
install. Declaring the coworker here is what turns "copy this URL, then go find
that token in a file" into nothing at all.

It also means **no model key is needed**: `server/src/agents/registry.ts` gates
`built_in` agents on a model credential and `remote_ag_ui` agents only on a
valid URL.

`model.yaml` is still required by the validator, and still has to say
`openai` — nothing here reads it.
