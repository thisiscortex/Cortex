/**
 * The Cortex App API contract version, and nothing else.
 *
 * Split out of `manifest.ts` for one mechanical reason: that module imports
 * `./fs`, so a client component cannot import it, and the App Store card needs
 * to know what this build provides in order to say "requires a newer Cortex"
 * before the user pays for a download. Same split, and same reason, as
 * `lib/version-tag.ts`. **No Node built-ins here.**
 *
 * ## Why this is a contract number and not the product version
 *
 * The obvious simplification is to delete this constant and compare against the
 * shipped release instead. It does not work, for three reasons:
 *
 * 1. **The release tag is empty in development.** It lives in `version.json`,
 *    stamped at build time (`lib/app-updater.ts`), and a checkout reads `""`.
 *    A gate gets to choose between failing open in dev — losing the check
 *    exactly where app authors test — and failing closed, which breaks every
 *    install harness. A compile-time constant is correct in a checkout, in CI
 *    and in a packaged build alike.
 * 2. **An app must declare its need before the Cortex that satisfies it
 *    exists.** `>=1.6 <2` is writable today; the tag that will carry API 1.6 is
 *    not yet known.
 * 3. **Release tags move for reasons apps do not care about.** An icon fix
 *    bumps the tag. An app pinned to a tag would refuse a build that has every
 *    capability it needs. This number moves only when the host's contract with
 *    apps actually changes.
 *
 * The cost of a separate number is that it is maintained by hand and can drift
 * from what the host really implements. That is paid for in
 * `scripts/verify-appstore-api-version.ts`, which holds the capability ledger
 * below to the code: add a host capability without bumping this, and it fails.
 */

/** Host API implemented by this Cortex build. API 1.9 adds shared local models
 * and read-only app-owned background pages; API 1.10 adds separately
 * permission-gated button interaction on those pages; API 1.11 adds the site
 * bridge: an app's signed page script run in the user's signed-in tab of one
 * declared origin. API 1.12 binds `session.startTurn` to resume a session the
 * app holds a Cortex-minted binding for, and adds `program.status`. API 1.13
 * adds on-demand managed services for native launch surfaces. API 1.14 adds the
 * `google-cloud:credentials` permission: the app's MCP is told where Cortex's
 * built-in Google credential lives. API 1.15 adds receipt-bound messenger
 * launch, lifecycle draining and private session-map IPC. API 1.16 adds
 * receipt-bound AI Trader payload delivery through native lifecycle controls.
 * API 1.17 adds product- and mode-owned managed-service port allocation (opt-in
 * `portAllocation: "host"` in a manifest). API 1.18 adds
 * provider-filtered, session-activated MCP surfaces and bounded startup/tool
 * timeout declarations. API 1.19 adds host-mediated, filtered app error
 * reporting without exposing a Sentry destination to the app. API 1.20 adds
 * host-owned turn permission mode in every app MCP's environment. API 1.21 adds
 * the `docker_missing` / `docker_not_running` codes a window `openPath` may
 * return (the Store card offers Install / Start Docker and retries Open), and
 * is the first build whose host bridge keeps one grant per app across route
 * bundles and restarts managed services holding a stale host token. API 1.22 lets an install
 * `preflight` name `python`, `ffmpeg` and `uv`: Cortex downloads each pinned
 * runtime once on demand and shares it between apps. API 1.23 adds the
 * `gmail:auto-reply` permission: the first-party Gmail Auto-Reply add-on's MCP
 * reads status and changes configuration of Cortex's host-owned Gmail worker
 * through `gmailAutoReply.status` / `gmailAutoReply.control`, and reads its
 * thread journal through `gmailAutoReply.threads`. API 1.24 installs and
 * repairs the external Dopamine package through its host-owned lifecycle. */
export const CORTEX_APP_API_VERSION = { major: 1, minor: 24 } as const;

/**
 * The grammar a manifest's `cortexApiRange` must match.
 *
 * Deliberately narrow: `>=MAJOR.MINOR <MAJOR`. Cortex ships no semver range
 * parser and this is not the place to take a dependency on one. Widen the
 * grammar when a product genuinely needs more, not in advance.
 */
export const CORTEX_API_RANGE = /^>=\d+\.\d+ <\d+$/;

/** The grammar a listing's `minCortexApi` floor must match: `MAJOR.MINOR`. */
export const MIN_CORTEX_API = /^\d+\.\d+$/;

export function supportsCortexAppApi(range: string): boolean {
  const match = range.match(/^>=(\d+)\.(\d+) <(\d+)$/);
  if (!match) return false;
  const minimumMajor = Number(match[1]);
  const minimumMinor = Number(match[2]);
  const exclusiveMajor = Number(match[3]);
  return CORTEX_APP_API_VERSION.major >= minimumMajor
    && CORTEX_APP_API_VERSION.major < exclusiveMajor
    && (CORTEX_APP_API_VERSION.major > minimumMajor || CORTEX_APP_API_VERSION.minor >= minimumMinor);
}

/**
 * Does this build satisfy a listing's `minCortexApi` floor?
 *
 * A listing states a floor (`"1.6"`), not a window — the app's own manifest
 * holds the authoritative range, and this is only deciding what the card says.
 * Two grammars rather than one so nobody pastes a range in here and expects the
 * upper bound to be enforced by a store card.
 *
 * The major must MATCH, not merely be greater. Every manifest in existence
 * writes `<MAJOR+1`, so a host that moved to 2.x would refuse a `>=1.6 <2` app
 * at resolve time; a card that had called it installable on the strength of
 * "2 > 1" would be promising something the engine then takes away. Failing
 * closed here keeps the card and the gate telling the same story.
 *
 * Malformed input is compatible, not incompatible: this is decoration in front
 * of a real gate, and a typo in unsigned listing data must not be able to hide
 * a working app from every user.
 */
export function meetsMinCortexApi(minimum: string): boolean {
  const match = minimum.match(/^(\d+)\.(\d+)$/);
  if (!match) return true;
  return CORTEX_APP_API_VERSION.major === Number(match[1])
    && CORTEX_APP_API_VERSION.minor >= Number(match[2]);
}

/** `"1.5"` — for a message a person reads, never for a comparison. */
export function formatCortexAppApiVersion(): string {
  return `${CORTEX_APP_API_VERSION.major}.${CORTEX_APP_API_VERSION.minor}`;
}
