# Account discovery, privacy and egress

Hosted registration/account tracking reads only the documented provider account
state and sends the disclosed bounded fields to the fixed destination. Startup
failure is isolated from local chat. Error reporting, provider APIs, App Store,
web sources and product bridges have separate egress owners.

Owners: `app/api/track/route.ts`, `lib/subscriber-manager.ts`, account refresh
effects and the network-boundary modules of each feature.

Secrets, prompt/transcript content and hidden context are not inferred as
registration fields. Logged-out providers and unavailable networks must not
silently fabricate identity.

Verify: logged-in/out provider cases, destination/field inspection, startup
failure isolation and user-facing disclosure.
