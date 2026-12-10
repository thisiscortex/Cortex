// Setting a user's source repository up for GitHub Actions builds, driven only
// through the Builder MCP.
//
// The workflows are Builder's own templates (installer/ci, derived from
// Cortex's release workflows), rendered with the user's distribution
// repository, copied into the user's source checkout and pushed by the normal
// source sync. Only the two allowlisted files below are accepted. Builder
// itself starts one of them only for the other platform of a release the user
// confirmed: the Windows one from a Mac (lib/builder/windows-cloud.ts), the
// macOS one from a Windows PC (lib/builder/macos-cloud.ts), so that release
// carries both installers. Otherwise the user starts them on GitHub.

import fs from 'fs';
import path from 'path';
import { githubRequest } from './http';
import { REPO_PATTERN } from './core';
import { bundledReleaseFile } from './process';
import { hasWorkflowScope, resolveAuthToken } from './auth';
import { activeTargetRecord, builderState } from './store';
import { activeBuilderTarget, requireDevelopWorkspace } from './workspace';
import { targetDistributionRepoName } from './repositories';
import type { BuilderTarget } from './target-types';

/**
 * The source sync adds the release workflows only when the connected GitHub
 * login may push them: GitHub refuses workflow files from a token without the
 * `workflow` scope. Unknown scopes (fine-grained tokens) count as no, so the
 * sync never even attempts the workflows commit.
 */
export function workflowSyncEnabled(): boolean {
  return hasWorkflowScope();
}

export type CloudPlatform = 'macos' | 'windows';

export interface CiWorkflow {
  file: string;
  template: string;
  platform: CloudPlatform;
  /** How the user starts a run on GitHub. */
  starts: 'tag-push-or-manual' | 'manual';
  summary: string;
}

export const CI_WORKFLOWS: readonly CiWorkflow[] = [
  {
    file: 'release.yml',
    template: path.join('installer', 'ci', 'release.yml'),
    platform: 'macos',
    starts: 'tag-push-or-manual',
    summary: 'Builds the macOS arm64 and x64 apps and the support bundle, smoke-tests Intel, and publishes the release. Start it on GitHub: Actions > Release > Run workflow with a new tag (e.g. cortex-v0.0.1), or push that tag. A release made on a Windows PC can also have Builder start it for the macOS half.',
  },
  {
    file: 'release-windows.yml',
    template: path.join('installer', 'ci', 'release-windows.yml'),
    platform: 'windows',
    starts: 'manual',
    summary: 'Builds the Windows x64 app and attaches it to the release of an existing tag. Start it on GitHub: Actions > Windows Release > Run workflow with the same tag, after the macOS release has finished.',
  },
];

const WORKFLOW_DIR = path.join('.github', 'workflows');

export class CiError extends Error {
  code: string;

  constructor(message: string, code: string) {
    super(message);
    this.code = code;
  }
}

function workflowPath(workspace: string, file: string): string {
  return path.join(workspace, WORKFLOW_DIR, file);
}

/** Placeholder in installer/ci for the user's distribution repository. The
 *  templates must never fall back to products/<id>/profile.json: that names
 *  Cortex's official repository, which the user's workflows would then stamp
 *  into version.json (the app's update channel) and try to publish to. */
export const DIST_REPO_PLACEHOLDER = '__CORTEX_BUILDER_DIST_REPO__';

/** The distribution repository the rendered workflows publish to. */
export function workflowDistributionRepo(target: BuilderTarget = activeBuilderTarget()): string {
  const record = activeTargetRecord();
  const login = builderState().auth?.user?.login;
  const fullName = record.distributionRepo?.fullName || (login ? `${login}/${targetDistributionRepoName(target)}` : '');
  if (!REPO_PATTERN.test(fullName)) {
    throw new CiError('Builder does not know your distribution repository yet. Sign in to GitHub and choose the source repository first.', 'NO_DISTRIBUTION_REPOSITORY');
  }
  return fullName;
}

export function renderWorkflowTemplate(raw: string, distributionRepo: string): string {
  if (!REPO_PATTERN.test(distributionRepo)) throw new CiError('Invalid distribution repository', 'NO_DISTRIBUTION_REPOSITORY');
  return raw.split(DIST_REPO_PLACEHOLDER).join(distributionRepo);
}

function readTemplate(workflow: CiWorkflow, target: BuilderTarget): string {
  return renderWorkflowTemplate(fs.readFileSync(bundledReleaseFile(workflow.template), 'utf8'), workflowDistributionRepo(target));
}

function readIfExists(file: string): string | null {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

/** Workflow files in the checkout that are not one of Builder's templates. */
export function foreignWorkflowFiles(workspace: string): string[] {
  let entries: string[] = [];
  try {
    entries = fs.readdirSync(path.join(workspace, WORKFLOW_DIR));
  } catch {
    return [];
  }
  const allowed = new Set(CI_WORKFLOWS.map((workflow) => workflow.file));
  return entries.filter((name) => /\.ya?ml$/i.test(name) && !allowed.has(name)).sort();
}

/**
 * Put Builder's workflows into the Develop checkout and remove every other
 * workflow file there. The checkout is a copy of Cortex's source, so it carries
 * Cortex's own CI (verification jobs, installer sync to Cortex's distribution
 * repository) which must not run in the user's repository. The sync commit
 * picks the change up; nothing is pushed here.
 */
export function prepareCiWorkflows(target: BuilderTarget = activeBuilderTarget()) {
  const workspace = requireDevelopWorkspace(target);
  fs.mkdirSync(path.join(workspace, WORKFLOW_DIR), { recursive: true });
  const written: string[] = [];
  const unchanged: string[] = [];
  for (const workflow of CI_WORKFLOWS) {
    const file = workflowPath(workspace, workflow.file);
    const content = readTemplate(workflow, target);
    if (readIfExists(file) === content) {
      unchanged.push(workflow.file);
      continue;
    }
    fs.writeFileSync(file, content);
    written.push(workflow.file);
  }
  const removed = foreignWorkflowFiles(workspace);
  for (const name of removed) fs.rmSync(path.join(workspace, WORKFLOW_DIR, name), { force: true });
  return {
    workspace,
    written,
    unchanged,
    removed,
    next: 'Run request_source_sync to push the workflows, then get_ci_status to confirm they are on GitHub.',
  };
}

/** Called by the source sync before it pushes. */
export function assertWorkflowsAllowed(workspace: string): void {
  const foreign = foreignWorkflowFiles(workspace);
  if (!foreign.length) return;
  const shown = foreign.slice(0, 4).join(', ');
  throw new CiError(
    `The source has GitHub Actions workflows Builder does not manage (${shown}${foreign.length > 4 ? ` and ${foreign.length - 4} more` : ''}). Call prepare_ci_workflows to replace them with Builder's release workflows, or delete .github/workflows from ${workspace}, then sync again.`,
    'WORKFLOWS_NOT_ALLOWED',
  );
}

/** GitHub rejects a push that adds workflows when the credential lacks permission. */
export function explainWorkflowPushRejection(error: unknown, authKind: 'gh-cli' | 'pat' | undefined): Error | null {
  // git reports the reason on stderr; its error message is only "git exited with 1".
  const message = `${String((error as Error)?.message || '')}\n${String((error as { stderr?: string })?.stderr || '')}`;
  if (!/workflow/i.test(message) || !/(refus|reject|denied|declin|permission|scope)/i.test(message)) return null;
  const fix = authKind === 'pat'
    ? 'Give the token the "workflow" scope (classic) or "Workflows: read and write" (fine-grained), then connect again.'
    : 'The GitHub CLI login needs the "workflow" scope: use Grant permissions in Builder (it runs gh auth refresh -s workflow), then try again.';
  return new CiError(`GitHub refused the push because it adds GitHub Actions workflows and this credential may not. ${fix}`, 'WORKFLOW_PUSH_REFUSED');
}

// ── GitHub reads ─────────────────────────────────────────────────

async function ctx() {
  const auth = await resolveAuthToken();
  const record = activeTargetRecord();
  if (!record.selectedRepo) throw new CiError('Select the source repository first', 'NO_REPOSITORY');
  return { token: auth.accessToken, kind: auth.kind, repo: record.selectedRepo, record };
}

async function remoteWorkflowFiles(token: string, repo: string, ref: string): Promise<string[] | null> {
  const response = await githubRequest<{ name: string; type: string }[]>(
    `https://api.github.com/repos/${repo}/contents/.github/workflows?ref=${encodeURIComponent(ref)}`,
    { allowStatuses: [404] },
    token,
  );
  if (response.status === 404 || !Array.isArray(response.body)) return null;
  return response.body.filter((entry) => entry.type === 'file').map((entry) => entry.name);
}

async function secretState(token: string, repo: string, name: string): Promise<'present' | 'missing' | 'unknown'> {
  const response = await githubRequest(
    `https://api.github.com/repos/${repo}/actions/secrets/${name}`,
    { allowStatuses: [401, 403, 404] },
    token,
  );
  if (response.status === 200) return 'present';
  if (response.status === 404) return 'missing';
  return 'unknown';
}

// ── Status the agent reads before it acts ───────────────────────

export async function ciStatus(target: BuilderTarget = activeBuilderTarget()) {
  const record = activeTargetRecord();
  const workspace = (() => {
    try {
      return requireDevelopWorkspace(target);
    } catch {
      return null;
    }
  })();
  const local = workspace
    ? CI_WORKFLOWS.map((workflow) => {
      const content = readIfExists(workflowPath(workspace, workflow.file));
      let template: string | null = null;
      try {
        template = readTemplate(workflow, target);
      } catch {
        template = null;
      }
      return { file: workflow.file, present: content !== null, matchesBuilderTemplate: content !== null && template !== null && content === template };
    })
    : [];
  const foreign = workspace ? foreignWorkflowFiles(workspace) : [];
  const base = {
    target: target.id,
    workflows: CI_WORKFLOWS.map(({ file, platform, starts, summary }) => ({ file, platform, starts, summary })),
    local,
    foreignWorkflowFiles: foreign,
    repository: record.selectedRepo?.fullName || null,
    distributionRepository: record.distributionRepo?.fullName || null,
    expectedDistributionName: targetDistributionRepoName(target),
    sourceSync: record.sourceSync,
  };
  if (!workflowSyncEnabled()) {
    return { ...base, syncEnabled: false, nextSteps: ['GitHub Actions setup is paused: the connected GitHub login has no "workflow" scope, so source sync does not add workflows. Offer Grant permissions (gh auth refresh), then check again. Do not offer cloud builds yet.'] };
  }
  const ready = Boolean(workspace) && local.every((entry) => entry.matchesBuilderTemplate) && foreign.length === 0;
  const steps: string[] = [];
  if (!workspace) steps.push('The Develop source is missing: call repair_source.');
  else if (!ready) steps.push('Call request_source_sync: it adds Builder\'s release workflows to the source and drops Cortex\'s own CI (prepare_ci_workflows does only the local part).');
  if (!record.selectedRepo) steps.push('Select or create the source repository first.');
  if (!builderState().auth) {
    return { ...base, connected: false, remote: null, ready, nextSteps: ['Sign in to GitHub first (start_github_sign_in).', ...steps] };
  }
  if (!record.selectedRepo) return { ...base, connected: true, remote: null, ready, nextSteps: steps };

  const { token, kind, repo } = await ctx();
  let remoteFiles: string[] | null = null;
  let remoteError: string | null = null;
  try {
    remoteFiles = await remoteWorkflowFiles(token, repo.fullName, repo.defaultBranch);
  } catch (error) {
    remoteError = String((error as Error).message || error).slice(0, 200);
  }
  const onGithub = CI_WORKFLOWS.map((workflow) => ({ file: workflow.file, pushed: Boolean(remoteFiles?.includes(workflow.file)) }));
  const allPushed = onGithub.every((entry) => entry.pushed);
  const distSecret = await secretState(token, repo.fullName, 'DIST_REPO_TOKEN').catch(() => 'unknown' as const);
  if (ready && !allPushed) steps.push('Call request_source_sync to push the workflows. If its result says workflows.pushed is false, the credential needs workflow permission (see credential); the rest of the source was still synced.');
  if (ready && allPushed) steps.push(`Setup is complete. Tell the user to build on GitHub: open ${repo.fullName} > Actions > Release > Run workflow and enter a new tag such as ${target.release.tagPrefix}0.0.1 for macOS, then Windows Release > Run workflow with the same tag once macOS has succeeded. After a release published from Builder, Builder starts the Windows build itself.`);
  if (distSecret !== 'present') steps.push(`Releases will be published to ${repo.fullName} only. To also mirror them to the public distribution repository, the user adds a repository secret named DIST_REPO_TOKEN (a token that can write releases there) in the repository's Settings > Secrets and variables > Actions.`);
  return {
    ...base,
    connected: true,
    ready,
    remote: { workflowsOnDefaultBranch: onGithub, allPushed, error: remoteError },
    credential: {
      kind,
      canPushWorkflows: kind === 'pat'
        ? 'needs the "workflow" scope; unknown until a push is tried'
        : hasWorkflowScope() ? 'the GitHub CLI login has the workflow scope' : 'the GitHub CLI login lacks the workflow scope: call grant_github_permissions',
    },
    secrets: {
      DIST_REPO_TOKEN: distSecret,
      note: distSecret === 'unknown' ? 'Builder cannot read repository secrets with this credential; ask the user whether DIST_REPO_TOKEN is set.' : undefined,
      optional: ['DIST_REPO_TOKEN (mirror releases to the public distribution repository)', 'SENTRY_AUTH_TOKEN (upload source maps)'],
    },
    unsignedNote: 'Cloud builds are not Developer ID signed or notarized and Windows builds are not code-signed, so macOS Gatekeeper and Windows SmartScreen warn on first open.',
    nextSteps: steps,
  };
}

// ── After a sync: are the workflows usable on GitHub? ───────────

export interface CiGithubCheck {
  /** Actions is turned on for the repository (null: Builder could not tell). */
  actionsEnabled: boolean | null;
  workflows: { file: string; registered: boolean; state: string | null }[];
  ready: boolean;
  problems: string[];
}

interface WorkflowListing { workflows?: { path: string; state: string }[] }

/**
 * A pushed workflow file is not yet a runnable workflow: GitHub has to register
 * it (a few seconds after the push), Actions must be enabled for the repository,
 * and a workflow can be disabled. The sync reports all three so a broken setup
 * is visible at sync time, not when a Windows build silently never starts.
 */
export async function checkCiOnGithub(token: string, repo: string, attempts = 5): Promise<CiGithubCheck> {
  const problems: string[] = [];
  let actionsEnabled: boolean | null = null;
  try {
    const permissions = await githubRequest<{ enabled?: boolean }>(
      `https://api.github.com/repos/${repo}/actions/permissions`,
      { allowStatuses: [403, 404] },
      token,
    );
    if (permissions.status === 200) actionsEnabled = permissions.body?.enabled !== false;
  } catch {
    actionsEnabled = null;
  }
  if (actionsEnabled === false) problems.push(`GitHub Actions is turned off for ${repo}. Turn it on in the repository's Settings > Actions > General.`);
  let workflows: CiGithubCheck['workflows'] = [];
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const listing = await githubRequest<WorkflowListing>(
      `https://api.github.com/repos/${repo}/actions/workflows?per_page=100`,
      { allowStatuses: [403, 404] },
      token,
    ).catch(() => null);
    const registered = listing?.status === 200 ? listing.body?.workflows || [] : [];
    workflows = CI_WORKFLOWS.map((workflow) => {
      const found = registered.find((entry) => entry.path === `${WORKFLOW_DIR.split(path.sep).join('/')}/${workflow.file}`);
      return { file: workflow.file, registered: Boolean(found), state: found?.state || null };
    });
    if (workflows.every((entry) => entry.registered)) break;
    if (attempt < attempts - 1) await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  for (const entry of workflows) {
    if (!entry.registered) problems.push(`GitHub has not registered ${entry.file} yet. Open the repository's Actions tab once; if it is still missing, sync again.`);
    else if (entry.state && entry.state !== 'active') problems.push(`${entry.file} is ${entry.state.replace(/_/g, ' ')} on GitHub. Enable it in the repository's Actions tab.`);
  }
  return { actionsEnabled, workflows, ready: problems.length === 0, problems };
}
