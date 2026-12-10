# Provider authentication and CLI updates

Each provider owns its login unless Cortex stores an explicit per-app API-key
override. Status/login/sign-out routes return redacted state. CLI install/update
jobs use fixed reviewed commands, provenance/version checks and turn/session
leases so an executable is not replaced while in use.

Owners: provider auth modules/routes/components, `lib/cli-update-manager.ts`,
CLI update APIs/UI, installers and path resolution.

OAuth stores are never overwritten by an API-key override. Update success
requires post-update version/readiness, not command exit alone.

Claude CLI browser login accepts the authorization code from the reviewed
callback page body as well as the redirect shape; the capture remains
provider/origin scoped and never logs the code.

Verify: `verify:cli-updates`, provider auth status/login checks, typecheck,
shell/PowerShell syntax and managed/override real smokes.
