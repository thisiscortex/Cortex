# Session rewind

Rewind selects a provider turn boundary and creates/restores the supported
provider artifacts without destructive global-store mutation. Provider-native
writer/active-turn guards run before changes; backups/receipts preserve recovery
where the provider supports it.

Owners: `lib/session-rewind/`, rewind APIs/components and provider-specific
revert/artifact adapters.

Verify: provider rewind/revert fixtures, dirty/active writer refusal, catalog/
transcript refresh and a real disposable rewind + resume.
