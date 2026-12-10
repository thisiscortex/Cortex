// Live end-to-end drive of the Cortex Builder add-on, without clicking through
// the UI: connect GitHub -> select repository -> sync source -> preflight ->
// request publish -> confirm -> build -> published release.
//
// Unlike scripts/verify-cortex-builder-appstore.ts this is NOT hermetic. It uses
// a real GitHub token, pushes a real commit, and (in the `publish` stage) runs a
// real ~15-minute release build and creates a real GitHub release. Run it
// deliberately.
//
//   GH_TOKEN=$(gh auth token) bun scripts/verify-cortex-builder-fullflow.ts preflight
//   GH_TOKEN=$(gh auth token) bun scripts/verify-cortex-builder-fullflow.ts publish
//
// Stages are cumulative: `preflight` stops after the checks, `publish` goes all
// the way through the confirmation and the build. `sync` additionally
// force-pushes the Develop checkout before computing the candidate.
//
// Env:
//   GH_TOKEN                          required; a token that can read the source
//                                     repo and write the distribution repo
//   CORTEX_BUILDER_SOURCE_REPO        owner/name to select (default: first match
//                                     for `<login>/Cortex-AI`)
//   CORTEX_BUILDER_DISTRIBUTION_REPO  distribution repo name override
//   FULLFLOW_BUMP                     patch | minor | major (default patch)

import assert from 'node:assert/strict';

type Stage = 'preflight' | 'sync' | 'publish';

const stage = (process.argv[2] || 'preflight') as Stage;
assert.ok(['preflight', 'sync', 'publish'].includes(stage), `unknown stage: ${stage}`);

const token = process.env.GH_TOKEN?.trim();
if (!token) {
  console.error('GH_TOKEN is required. Try: GH_TOKEN=$(gh auth token) bun scripts/verify-cortex-builder-fullflow.ts');
  process.exit(1);
}

const bump = (process.env.FULLFLOW_BUMP || 'patch') as 'patch' | 'minor' | 'major';

function step(label: string): void {
  console.log(`\n[1m── ${label}[0m`);
}

const { connectPat, authStatus } = await import('../lib/builder/auth');
const { listRepositories, selectRepositoryByName } = await import('../lib/builder/repositories');
const { syncDevelopSource } = await import('../lib/builder/source-sync');
const { preflight, currentJob } = await import('../lib/builder/release');
const { requestPublish, decideConfirmation } = await import('../lib/builder/confirmations');
const { builderState } = await import('../lib/builder/store');
const { developWorkspaceState } = await import('../lib/builder/workspace');

step('Workspace');
const workspace = await developWorkspaceState();
console.log(`${workspace.path} ready=${workspace.ready} branch=${workspace.branch} dirty=${workspace.dirtyFiles} @${workspace.commit?.slice(0, 12)}`);

step('Connect GitHub');
const auth = await connectPat(token);
assert.ok(auth.connected, 'the token did not authenticate');
console.log(`connected as ${auth.user?.login} (${auth.kind}) -> ${auth.distributionRepository || auth.distributionError}`);
assert.doesNotMatch(JSON.stringify(authStatus()), /gh[oprsu]_|github_pat_/, 'auth status leaked a token');

step('Repositories');
const repositories = await listRepositories();
console.log(`${repositories.length} authorized repositories`);
const wanted = process.env.CORTEX_BUILDER_SOURCE_REPO?.trim()
  || `${auth.user?.login}/Cortex-AI`;
const match = repositories.find((repo) => repo.fullName === wanted);
assert.ok(match, `${wanted} is not in the authorized list`);
await selectRepositoryByName(wanted);
console.log(`selected ${wanted} (default branch ${match.defaultBranch})`);

if (stage === 'sync' || stage === 'publish') {
  step('Sync source');
  const synced = await syncDevelopSource();
  console.log(`pushed ${synced.commit.slice(0, 12)} to ${synced.repository}; candidate ${synced.candidate.tag}`);
}

step(`Preflight (${bump})`);
const checked = await preflight(bump, false, false);
for (const check of checked.checks) {
  console.log(`  ${check.ok ? '[32m✓[0m' : '[31m✗[0m'} ${check.name} — ${check.detail}`);
}
console.log(`candidate ${checked.candidate.latestTag || 'none'} -> ${checked.candidate.tag} from ${checked.candidate.repo}@${checked.candidate.commit.slice(0, 12)}`);
if (!checked.ok) {
  console.error('\nPreflight failed; stopping.');
  process.exit(1);
}

if (stage !== 'publish') {
  console.log('\nStage complete (no release requested).');
  process.exit(0);
}

step('Request publish (agent path)');
const confirmation = await requestPublish({
  kind: bump,
  signed: false,
  buildDmg: false,
  expectedTarget: 'cortex',
  expectedRepo: checked.candidate.repo,
  expectedTag: checked.candidate.tag,
  expectedCommit: checked.candidate.commit,
});
assert.equal(confirmation?.status, 'pending');
assert.equal(builderState().activeJob, null, 'a publish request must not start a build by itself');
console.log(`pending confirmation ${confirmation!.id}`);
console.log(`  ${confirmation!.summary}`);

step('Confirm (user click)');
const decided = await decideConfirmation(confirmation!.id, 'confirm');
assert.equal(decided.confirmation?.status, 'started');
console.log(`job ${decided.job?.id} started`);

step('Build');
let lastPhase = '';
for (;;) {
  await new Promise((resolve) => setTimeout(resolve, 3000));
  const job = currentJob();
  if (!job) continue;
  if (job.phase !== lastPhase) {
    lastPhase = job.phase;
    console.log(`  [${new Date().toLocaleTimeString()}] ${job.phase}`);
  }
  if (job.state === 'running') continue;
  console.log(`\nfinished: ${job.state}`);
  if (job.error) console.error(job.error);
  if (job.commands) {
    console.log(`\ninstall command:\n  ${job.commands.pinned}`);
  }
  if (job.result?.releaseUrl) console.log(`release: ${job.result.releaseUrl}`);
  assert.doesNotMatch(job.tail, /gh[oprsu]_[A-Za-z0-9_]{20,}|github_pat_/, 'the job log leaked a token');
  process.exit(job.state === 'completed' ? 0 : 1);
}
