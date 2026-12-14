import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  CORTEX_APP_API_VERSION,
  formatCortexAppApiVersion,
  meetsMinCortexApi,
  supportsCortexAppApi,
} from '../lib/appstore/api-version';
import { APP_EVENTS, APP_PERMISSIONS } from '../lib/appstore/manifest';

/**
 * The drift guard for `CORTEX_APP_API_VERSION`.
 *
 * The number is maintained by hand, and the failure it exists to prevent is
 * silent: someone adds a host capability, forgets to bump the minor, and then
 * an app declaring the older minor installs onto a build whose contract was a
 * lie — breaking at runtime, in a session, far from the change that caused it.
 * The reverse is milder but still wrong: an app declares a minor that this
 * build actually satisfies and gets refused.
 *
 * So this holds the ledger below to the code. Anything an app can NAME in its
 * manifest to reach a host capability — a permission, an event — is the
 * observable edge of the contract, and every one of them must be attributed to
 * the API minor that introduced it. Add a permission without a ledger line and
 * this fails; add the line with a minor above the constant and it fails too,
 * which is the prompt to bump.
 *
 * It cannot prove the host IMPLEMENTS what a minor promises — no static check
 * can. It proves the surface an app is allowed to name has not grown behind the
 * number's back, which is the drift that actually happens.
 *
 *   bun scripts/verify-appstore-api-version.ts
 */

/**
 * Capability ledger: which API minor introduced each thing an app can name.
 *
 * Sourced from `docs/INTERFACES.md` — 1.3 managed window surfaces, 1.4
 * `lifecycle.beforeRemove` plus Cortex-provided inference, 1.5 mandatory
 * desktop approvals, 1.6 manifest response styles, 1.7 launch window surfaces
 * (native apps Cortex starts without opening a window), 1.8 file previews,
 * 1.9 shared local models and read-only app background-browser access, and
 * 1.10 separately permission-gated background-page interaction, and 1.11 the
 * site bridge (a signed page script in the user's signed-in tab), and 1.12
 * working `session.startTurn` via Cortex-minted session bindings plus the
 * `program.status` indicator, and 1.13 a working `notify` (an alert that
 * opens the bound session), and 1.14 `notify` presentation hints plus the
 * `google-cloud:credentials` permission. Entries never
 * move once shipped: an app that declared
 * `>=1.4 <2` was promised 1.4's surface, and rewriting history here would
 * silently re-date that promise.
 */
const PERMISSION_INTRODUCED: Readonly<Record<string, number>> = {
  'settings:read': 1,
  'settings:write': 1,
  notify: 1,
  'events:read': 1,
  'session:write': 1,
  'dialogs:pick-directory': 3,
  'llm:invoke': 4,
  'approvals:request': 5,
  'files:preview': 8,
  'models:ensure': 9,
  'models:ollama': 9,
  'browser:background': 9,
  'browser:interact': 10,
  'browser:site-bridge': 11,
  'program:status': 12,
  'google-cloud:credentials': 14,
  'errors:report': 19,
  'gmail:auto-reply': 23,
};

const EVENT_INTRODUCED: Readonly<Record<string, number>> = {
  'turn.completed': 1,
};

/**
 * Manifest keys a minor introduced, and a marker that must still be present in
 * the validator. Catches the other direction: a capability quietly REMOVED
 * while the number stayed put, which would strand apps that declared it.
 */
const MANIFEST_MARKERS: ReadonlyArray<{ minor: number; marker: string; file: string }> = [
  { minor: 3, marker: 'surfaces.window', file: 'lib/appstore/manifest.ts' },
  { minor: 4, marker: 'lifecycle.beforeRemove', file: 'lib/appstore/manifest.ts' },
  { minor: 6, marker: 'manifest_response_styles_api_range', file: 'lib/appstore/manifest.ts' },
  { minor: 7, marker: 'manifest_window_launch_api_range', file: 'lib/appstore/manifest.ts' },
  { minor: 8, marker: 'manifest_file_preview_api_range', file: 'lib/appstore/manifest.ts' },
  { minor: 9, marker: 'manifest_models_api_range', file: 'lib/appstore/manifest.ts' },
  { minor: 11, marker: 'manifest_site_bridge_api_range', file: 'lib/appstore/manifest.ts' },
  { minor: 12, marker: 'manifest_program_status_api_range', file: 'lib/appstore/manifest.ts' },
  { minor: 13, marker: 'manifest_on_demand_api_range', file: 'lib/appstore/manifest.ts' },
  // `notify` was always a declarable permission; 1.13 is when it does something.
  { minor: 13, marker: "'notify': (params, context) => notify(params, context.appId)", file: 'lib/appstore/host-bridge/session.ts' },
  { minor: 14, marker: "const hints = alertHints(params);", file: 'lib/appstore/host-bridge/session.ts' },
  { minor: 14, marker: 'manifest_google_cloud_api_range', file: 'lib/appstore/manifest.ts' },
  { minor: 15, marker: 'messenger-session-update', file: 'lib/messengers/session-map.ts' },
  { minor: 16, marker: 'AI_TRADER_PACKAGE_ACTIONS', file: 'lib/ai-trader-package.ts' },
  { minor: 17, marker: 'manifest_host_ports_api_range', file: 'lib/appstore/manifest.ts' },
  { minor: 18, marker: 'manifest_session_mcp_api_range', file: 'lib/appstore/manifest.ts' },
  { minor: 19, marker: 'manifest_error_reporting_api_range', file: 'lib/appstore/manifest.ts' },
  { minor: 20, marker: 'CORTEX_PERMISSION_MODE: normalizePermissionMode(options.permissionMode)', file: 'lib/appstore/engine/mcp.ts' },
  { minor: 21, marker: 'APP_OPEN_DOCKER_CODES', file: 'lib/appstore/surface-open-error.ts' },
  { minor: 22, marker: 'manifest_managed_runtime_api_range', file: 'lib/appstore/manifest.ts' },
  { minor: 23, marker: 'manifest_gmail_auto_reply_api_range', file: 'lib/appstore/manifest.ts' },
  { minor: 24, marker: 'startDopamineInstall(manifestPackage)', file: 'app/api/appstore/install/route.ts' },
];

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

let checks = 0;
function ok(message: string): void {
  checks += 1;
  console.log(`  ok ${message}`);
}

// ---------------------------------------------------------------------------
// The ledger covers the contract's whole named surface
// ---------------------------------------------------------------------------

for (const permission of APP_PERMISSIONS) {
  assert.ok(
    permission in PERMISSION_INTRODUCED,
    `APP_PERMISSIONS has "${permission}" but the ledger in this file does not say which API minor `
    + 'introduced it. Add it, and bump CORTEX_APP_API_VERSION if it is new.',
  );
}
ok(`every one of the ${APP_PERMISSIONS.length} app permissions is attributed to an API minor`);

for (const event of APP_EVENTS) {
  assert.ok(
    event in EVENT_INTRODUCED,
    `APP_EVENTS has "${event}" with no ledger entry. Add it, and bump CORTEX_APP_API_VERSION if it is new.`,
  );
}
ok(`every one of the ${APP_EVENTS.length} app events is attributed to an API minor`);

// The ledger must not outrun the constant, and the constant must not outrun the
// ledger: a minor nobody can name is a number with nothing behind it.
const ledgerMinors = [
  ...Object.values(PERMISSION_INTRODUCED),
  ...Object.values(EVENT_INTRODUCED),
  ...MANIFEST_MARKERS.map((entry) => entry.minor),
];
const highest = Math.max(...ledgerMinors);
assert.equal(
  highest,
  CORTEX_APP_API_VERSION.minor,
  `The ledger's newest capability is API 1.${highest}, but CORTEX_APP_API_VERSION is `
  + `${formatCortexAppApiVersion()}. Bump the constant, or move the capability to the minor that shipped it.`,
);
ok(`CORTEX_APP_API_VERSION (${formatCortexAppApiVersion()}) is exactly the newest capability in the ledger`);

// Stale ledger entries are as bad as missing ones: an entry for a permission
// the validator no longer accepts describes a promise this build cannot keep.
const permissionNames = new Set<string>(APP_PERMISSIONS);
for (const name of Object.keys(PERMISSION_INTRODUCED)) {
  assert.ok(
    permissionNames.has(name),
    `The ledger lists "${name}", which APP_PERMISSIONS no longer accepts. Removing a capability `
    + 'strands every app that declared it — this needs a major, not a quiet deletion.',
  );
}
ok('the ledger lists no permission the validator has dropped');

for (const { minor, marker, file } of MANIFEST_MARKERS) {
  const source = fs.readFileSync(path.join(ROOT, file), 'utf8');
  assert.ok(
    source.includes(marker),
    `API 1.${minor} introduced "${marker}", which ${file} no longer mentions. If it was removed, `
    + 'apps that declared that minor are stranded.',
  );
}
ok(`the ${MANIFEST_MARKERS.length} manifest capabilities the ledger names are still in the validator`);

// ---------------------------------------------------------------------------
// The comparisons themselves
// ---------------------------------------------------------------------------

const { major, minor } = CORTEX_APP_API_VERSION;
assert.equal(supportsCortexAppApi(`>=${major}.${minor} <${major + 1}`), true, 'this build refuses its own version');
assert.equal(supportsCortexAppApi(`>=${major}.0 <${major + 1}`), true, 'an older minor must still install');
assert.equal(supportsCortexAppApi(`>=${major}.${minor + 1} <${major + 1}`), false, 'a newer minor must be refused');
assert.equal(supportsCortexAppApi(`>=${major + 1}.0 <${major + 2}`), false, 'a newer major must be refused');
// The grammar is the gate: anything it does not recognise is incompatible, so a
// typo cannot widen what a package is allowed to run on.
for (const malformed of ['>=1.5', '1.5', '>= 1.5 <2', '>=1.5 <=2', '*', '']) {
  assert.equal(supportsCortexAppApi(malformed), false, `"${malformed}" was accepted as a range`);
}
ok('supportsCortexAppApi accepts this build\'s own range, refuses newer, and fails closed on malformed input');

assert.equal(meetsMinCortexApi(`${major}.${minor}`), true, 'the floor equal to this build must pass');
assert.equal(meetsMinCortexApi(`${major}.0`), true, 'a lower floor must pass');
assert.equal(meetsMinCortexApi(`${major}.${minor + 1}`), false, 'a higher floor must fail');
// Fails closed on a major mismatch, because every manifest writes `<MAJOR+1`:
// a card that called a 1.x app installable on a 2.x host would promise what
// resolveRegistryPackage then takes away.
assert.equal(meetsMinCortexApi(`${major + 1}.0`), false, 'a newer major floor must fail');
assert.equal(meetsMinCortexApi(`${major - 1}.0`), false, 'an older major floor must fail — the ranges do not overlap');
// Opposite default from the range check, deliberately: this one only decides
// what a CARD says, over unsigned listing data, in front of a real gate. A typo
// must not be able to hide a working app from every user.
for (const malformed of ['1', 'one.five', '', '1.5.0']) {
  assert.equal(meetsMinCortexApi(malformed), true, `"${malformed}" hid a card instead of being ignored`);
}
ok('meetsMinCortexApi fails closed on a real mismatch and fails open on unparsable listing data');

// The card compares against the listing's floor, so the two must agree about
// what this build is. A build that says 1.5 and gates at 1.4 is the drift this
// whole file exists to prevent, one layer up.
assert.equal(
  meetsMinCortexApi(formatCortexAppApiVersion()),
  supportsCortexAppApi(`>=${formatCortexAppApiVersion()} <${major + 1}`),
  'the card floor and the engine range disagree about this build',
);
ok('the card\'s floor check and the engine\'s range check agree about this build');

console.log(`\n${checks} checks passed.`);
