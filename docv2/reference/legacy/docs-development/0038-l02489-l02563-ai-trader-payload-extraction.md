### AI Trader payload extraction

Set `CORTEX_AI_TRADER_SOURCE_ROOT` to the sibling `cortex-app-ai-trader` checkout
for Core verifiers. In the owner checkout run `node scripts/verify.mjs`,
`node scripts/build-release.mjs`, then
`CORTEX_CORE_DIR=/path/to/Cortex-AI bun scripts/verify-appstore.ts`. The harness
uses scratch state, the real signature/archive/install engine, corrupted-file
repair/rollback checks, private-route guards, and a separate Electron utility
process/native page with no account keys or exchange actions. No existing user
app is restarted or stopped. Run Core typecheck, `verify:ai-trader`,
`verify:ai-trader-inference`, `verify:appstore-lifecycle-mcp`, App API ledger and
`node --test electron/ai-trader-engine.test.js electron/ai-trader-lifecycle.test.js`.
The 13 MiB payload must be absent from Core packaging; only host bridges remain.
A production signed-registry download/native readback is a separate opt-in
qualification after website publication. No funded account or real order is
permitted in routine smoke tests.

Claude in-app login compatibility checks:

- `bun run verify:claude-cli-login` checks the existing scoped OAuth
  response-header policy.
- `bun run verify:claude-cli-login:ui` mounts the production setup card against
  fake login responses and the production host-selection policy. It first exercises
  the real login route with fake CLI processes for both browser modes, including
  snapshot/input/completion/cancellation/error contracts without provider state.
  Windows x64/ARM64,
  Apple Silicon, Apple Silicon under Rosetta and Linux use internal launch,
  automatic callbacks and popup recovery. Intel Macs and failed x64 Mac hardware
  probes use external launch, reopen, pasted-code submission and CLI completion
  without internal-browser reads or closure. Both Mac architectures deliberately
  report the same `MacIntel` renderer label. These are routing fixtures, not real
  Mac hardware or account qualification. Set
  `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` if Chrome/Edge is not at a detected path.
- `bun run verify:internal-browser-native` opens a temporary Electron fixture
  window with a scratch profile and a local HTTP page. Native Windows mouse input
  requires a visible view. It checks navigation/history/tabs, refs, typing/clicks,
  redacted reads, recording Stop/Save/remove and host-authorized script injection
  across navigation. It does not use the running app's profile or any account.
- `bun run verify:claude-cli-login:native` runs the real native browser controller
  in a scratch profile with intercepted fixture origins. It verifies the
  original Electron identity on requests/DOM, unchanged partition/application
  fallback, popup partition/cookies and opener postMessage/close, plus
  popup sandbox state matching the opener, ElevenLabs same-origin handler
  in-tab session-storage retention, no inherited preload and no automatic debugger.
  Passing `--google` to this verifier instead checks Google's
  public sign-in form in a real federated popup. `--google-lookup` additionally
  submits the fixed reserved address `cortex-auth-check@example.invalid` and
  requires account-not-found rather than insecure-browser rejection. These
  online probes never enter a real account, password or authorization code.
  The Node wrapper owns the scratch Electron process tree and closes it after
  a short shutdown grace if native Windows teardown stalls. Its success marker
  is emitted only after all assertions and controller/server cleanup complete;
  forced fixture exit does not qualify native application shutdown behavior.

On Windows/Electron 42.4.1, an isolated comparison on 2026-10-05 reached the
public form with either identity. After the same reserved identifier was
submitted, the stock-Chrome-shaped rewrite reached `/v3/signin/rejected`, while
Electron's original identity reached account-not-found. Form-only success had
missed this regression. The native controller now preserves the original
identity; Claude CLI login uses the internal browser on Windows, Apple Silicon
macOS and Linux, while Intel Macs use the external browser. Google does not document its detection
rule, so these results do not establish universal embedded-browser acceptance.

A public form or fixture success does not prove account authorization. The
real authentication smoke remains Sign in to Claude, Continue with Google,
user approval, automatic CLI completion and provider auth-status readback.

The manually dispatched `verify-intel-voice.yml` qualifies Whisper packages,
model and daemon readiness on macos-15-intel/Python 3.12 without rebuilding
Next/Electron. App-install smoke remains distinct from speech proof.

`bun run verify:ui-shared-reads` checks shared subscriber cadence/manual refresh, Cortex Reflex busy/reload, and opening resource invalidation.

`bun run verify:ui-sidebar-hygiene` mounts subscriber status and the project row boundary to prove idle dispatch/render suppression plus optimistic repair, notifications, selection/open/delete callbacks, stable read-only predicates, and delete fencing for late pin/custom-folder resolver responses. `bun run verify:session-catalog-client` additionally covers deletion during in-flight project-page and required-session reads plus expanded-tail replacement across a new catalog generation.

