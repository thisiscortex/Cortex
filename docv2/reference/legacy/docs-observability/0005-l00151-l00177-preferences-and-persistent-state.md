## Preferences and persistent state

Packaged Cortex with a configured DSN defaults to reporting enabled, with disclosure
and an opt-out in Settings → Privacy → Error reporting. Development defaults off;
set `CORTEX_SENTRY_ENABLED=1` and `CORTEX_SENTRY_ENVIRONMENT=staging` for an intentional
development run. Missing/invalid destinations produce no Sentry requests. A saved
boolean overrides the initial default; malformed preferences fail closed.

State stays under the product's Electron `userData/observability/`:

| File | Owner and lifecycle |
| --- | --- |
| `preferences.json` | Schema 1, boolean `enabled`; atomic owner-only writes |
| `queue/<event-id>.json` | Only projected events with signed metadata; 64 KiB/event, approximately 5 MiB total, maximum age 24 hours |
| `queue/.integrity-key` | Owner-only random HMAC key; never uploaded; rotated on opt-out so canceled records cannot be resurrected |
| `launch.json` | PID and random generation marker; removed only by that generation's clean quit |
| `queue-apps/` | App Store app reports under the app policy; same record format and key rotation, approximately 2 MiB total |

Delivery retries on a bounded timer/timeout; corrupt, symlink/hardlinked or expired
records are rejected. Old events retain their signed original release across app
updates. The first occurrences of an identical storm are retained, later repetitions
are rate limited and a content-free drop summary is emitted. Opt-out gates transport,
aborts the host's pending upload and purges/invalidates queued reports. Already
transmitted bytes cannot be recalled. No state belongs in Git, a release, or a
support archive; host reporting grants/build credentials are scrubbed from ordinary
provider, messenger, Muse and subscriber environments.

