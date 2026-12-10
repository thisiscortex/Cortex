# Shipping an App Store app: a worked example

`NEW_APP_PLAYBOOK.md` is the reference — schemas, strategy options, known gaps.
This is the companion: one app taken end to end, in order, with the failures
that actually fired and how each was caught.

The example is **Caveman** (`thisiscortex/cortex-app-caveman`), a `git-pin`
addon contributing one MCP server and three capability guides. It is the
smallest interesting shape: no managed service, no window, no settings, no host
bridge — so what remains is the packaging and publishing machinery every app
pays for.

The headline lesson: **a local-checkout install proves almost nothing about a
real one.** v0.1.0 passed 14 end-to-end checks from a checkout and failed 100%
of registry downloads. See "The verification ladder".

---

