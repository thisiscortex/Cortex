## Required native confirmation (App API 1.5)

An app that declares `approvals:request` can request mandatory desktop consent
through `approvals.request({requestId, tool, arguments, expiresAt})`. Require API
1.5 in its manifest. Prepare/normalize the operation first, display complete
effective arguments and account identity, then verify the returned fields before
consuming the prepared operation once. Caller booleans, model text, Full mode
and remembered session permissions are not a substitute. Cancellation must close
the host socket; expiry/denial/unavailable desktop must leave the operation
unexecuted. The exact contract is in `INTERFACES.md`. Fincept demonstrates native
preparation, one-use capabilities, account binding and durable readback.

