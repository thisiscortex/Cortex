---
name: appstore
description: App Store install, update, uninstall and repair.
---

## Always

Use Cortex's appstore_list, appstore_status, appstore_install, appstore_update,
appstore_uninstall and appstore_repair tools. Use the exact app id and its
advertised actions. Act only on the user's explicit lifecycle request. Never
substitute install for an unsupported update or edit installation flags/files
with shell commands. The host handles approval, license checks, signed packages
and native lifecycle guards.

## Details

Find the app with appstore_list. Results include installed state and supported
actions; an empty update action means that product does not support a separate
update. Some bundled features only support install/uninstall. AI Trader keeps
its native confirmation dialog. A new manifest app contributes its own tools
only to subsequent provider processes/turns after a successful install.

Mutation tools return an operation id. They may still be awaiting user approval
or running; do not call them again to poll. Use appstore_status with appId and
operationId, optionally waitMs: 25000. Report completion only for succeeded.
For failed, report the bounded error and do not automatically retry a mutation.
For unknown or a missing operation after restart, inspect the current App Store
state and report that the requested operation is unverified. An old installed
receipt does not prove the requested update or repair succeeded.

Uninstall follows the product's existing data policy and may erase managed data.
Repair/update preserve data only to the extent the existing installer promises.
Never purge data, supply a package URL/checkout, bypass a busy-service refusal,
change licenses, or approve your own action. Restart-required is a notice for the
user, not permission to restart Cortex.
