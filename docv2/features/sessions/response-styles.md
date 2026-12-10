# Response styles

Installed response styles add bounded host guidance to eligible ordinary typed
turns. Selection is provider/home/session scoped, supports inheritance/override,
and is resolved again at each controlled continuation boundary. Voice, Builder
and Chat HUD exclusions are deliberate.

Owners: `lib/response-style/`, `components/response-style/`, response-style API
routes and session settings.

Provider delivery must support current guidance on resume; Kimi currently does
not. See [`../../providers/context-plan.md`](../../providers/context-plan.md).

Verify: response-style route/core tests, system-prompt matrix and real new +
resume after changing style.
