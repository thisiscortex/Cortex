// Builds the JSON plan cortex-release-driver.sh consumes, and validates what
// the token-free build phase produced before any of it is allowed into the
// publish phase (which does carry a GitHub token).
//
// This is the actual security boundary of the split driver: the build phase
// runs a workspace's own build command, so the *only* files that can reach
// GitHub are ones whose names the compiled-in BuilderTarget already declared.
// Node decides that here — never the shell script, and never the workspace.

import fs from 'fs';
import os from 'os';
import path from 'path';
import { ensurePrivateStateDirectory, writePrivateStateFile } from '../private-state';
import type { BuilderArtifact, BuilderTarget, BuilderTargetBuildStep, BuilderTargetVersionStamp, IdentityGate, MacArch } from './target-types';
import { bundledReleaseFile } from './process';

/** cortex-release-driver.sh runs under Git Bash, which requires POSIX-style
 *  absolute paths (`/c/Users/...`), not `C:\Users\...`. */
export function toDriverPath(filePath: string): string {
  if (process.platform !== 'win32') return filePath;
  const match = /^([A-Za-z]):[\\/](.*)$/.exec(filePath);
  if (!match) return filePath;
  return `/${match[1].toLowerCase()}/${match[2].replace(/\\/g, '/')}`;
}

export interface ReleasePlanInput {
  target: BuilderTarget;
  workspace: string;
  tag: string;
  commit: string;
  sourceRepo: string;
  publishRepo: string;
  publishTarget: string;
  signed: boolean;
  buildDmg: boolean;
  /** Absent means both architectures. */
  macArch?: MacArch;
}

export interface ReleasePlan {
  hostArch: string;
  targetId: string;
  displayName: string;
  sourceDir: string;
  sourceRepo: string;
  publishRepo: string;
  publishTarget: string;
  tag: string;
  tagPrefix: string;
  commit: string;
  prerelease: boolean;
  signed: boolean;
  buildDmg: boolean;
  macArch: MacArch;
  identityGate: IdentityGate[] | null;
  versionStamp: { file: string };
  buildSteps: BuilderTarget['build']['steps'];
  artifacts: BuilderTarget['artifacts'];
  verifyEmbedded: NonNullable<BuilderTargetVersionStamp['verifyEmbedded']> | null;
  dmgBuilderScript: string;
  dmgBuiltName: string;
  dmgArtifactName: string;
}

const MAX_ARTIFACT_BYTES = 4 * 1024 * 1024 * 1024; // 4 GiB — generous ceiling for a macOS app bundle zip
const SAFE_ARTIFACT_NAME = /^[A-Za-z0-9._-]{1,100}$/;

/** Whether a target can release Apple Silicon or Intel on its own: it
 *  packages both, and its build knows how to make just one. */
export function supportsSingleMacArch(target: BuilderTarget): boolean {
  const arches = new Set(target.artifacts.flatMap((artifact) => (artifact.kind === 'app-zip' && artifact.arch ? [artifact.arch] : [])));
  return arches.has('arm64') && arches.has('x64') && target.build.steps.some((step) => step.singleArch);
}

/** The architecture a release really builds: a target that cannot build one
 *  alone always builds what it always has. */
export function effectiveMacArch(target: BuilderTarget, requested: MacArch | undefined): MacArch {
  return requested && requested !== 'both' && supportsSingleMacArch(target) ? requested : 'both';
}

/** The artifacts a release of these architectures produces. */
export function artifactsForArch(target: BuilderTarget, macArch: MacArch): BuilderArtifact[] {
  if (macArch === 'both') return target.artifacts;
  return target.artifacts.filter((artifact) => artifact.kind !== 'app-zip' || !artifact.arch || artifact.arch === macArch);
}

function stepsForArch(steps: BuilderTargetBuildStep[], macArch: MacArch): BuilderTargetBuildStep[] {
  if (macArch === 'both') return steps.map(({ singleArch: _single, ...step }) => step);
  return steps.map(({ singleArch, ...step }) => (singleArch ? { ...step, ...singleArch[macArch] } : step));
}

export function buildReleasePlan(input: ReleasePlanInput): ReleasePlan {
  const { target } = input;
  const macArch = effectiveMacArch(target, input.macArch);
  const artifacts = artifactsForArch(target, macArch);
  const produced = new Set(artifacts.map((artifact) => artifact.name));
  const embedded = target.versionStamp?.verifyEmbedded || null;
  // The embedded-version check names zips by architecture; keep only the ones
  // this release builds (the first one listed is the primary).
  const embeddedNames = embedded ? [embedded.artifact, ...(embedded.artifacts || [])].filter((name) => produced.has(name)) : [];
  const verifyEmbedded = embedded && embeddedNames.length
    ? { ...embedded, artifact: embeddedNames[0], artifacts: embeddedNames.slice(1) }
    : null;
  return {
    hostArch: process.arch,
    targetId: target.id,
    displayName: target.displayName,
    sourceDir: input.workspace,
    sourceRepo: input.sourceRepo,
    publishRepo: input.publishRepo,
    publishTarget: input.publishTarget,
    tag: input.tag,
    tagPrefix: target.release.tagPrefix,
    commit: input.commit,
    prerelease: target.release.prerelease,
    signed: input.signed,
    buildDmg: input.buildDmg,
    macArch,
    identityGate: target.identity ? target.identity.gate : null,
    versionStamp: { file: target.versionStamp?.file || 'version.json' },
    buildSteps: stepsForArch(target.build.steps, macArch),
    artifacts,
    verifyEmbedded,
    dmgBuilderScript: input.buildDmg ? bundledReleaseFile('build-installer.sh') : '',
    dmgBuiltName: target.dmgBuiltName || 'Cortex AI Installer.dmg',
    dmgArtifactName: target.dmgArtifactName || 'Cortex-Installer.dmg',
  };
}

export interface PlanFiles {
  dir: string;
  planPath: string;
  cleanup: () => void;
}

/** A 0700 directory Cortex owns, outside the workspace, holding the plan and
 *  (during publish) the token — never written into the cloned repository. */
export function writePlanFiles(plan: ReleasePlan): PlanFiles {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-builder-release-'));
  ensurePrivateStateDirectory(dir);
  const planPath = path.join(dir, 'plan.json');
  writePrivateStateFile(planPath, JSON.stringify(plan));
  return {
    dir,
    planPath,
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

export function writeTokenFile(dir: string, token: string): string {
  const tokenPath = path.join(dir, 'token');
  writePrivateStateFile(tokenPath, token);
  return tokenPath;
}

export interface ValidatedArtifact {
  key: string;
  path: string;
  uploadName: string;
}

/** Confirms every artifact a target declares was actually produced by the
 *  build phase, inside the workspace, as a real regular file of sane size —
 *  and refuses anything the target didn't name ahead of time. This is what
 *  lets the build phase run without a GitHub token: whatever it produces can
 *  only be uploaded if it matches a name Cortex compiled in. */
export function validateArtifacts(target: BuilderTarget, workspace: string, buildDmg: boolean, macArch: MacArch = 'both'): ValidatedArtifact[] {
  const resolvedWorkspace = fs.realpathSync(workspace);
  const validated: ValidatedArtifact[] = [];

  const validateOne = (name: string, uploadName: string, key: string, required: boolean): void => {
    if (!SAFE_ARTIFACT_NAME.test(name)) {
      throw new Error(`Refusing to publish artifact with an unsafe name: ${name}`);
    }
    const filePath = path.join(resolvedWorkspace, name);
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(filePath);
    } catch {
      if (required) throw new Error(`Declared artifact was not produced by the build: ${name}`);
      return;
    }
    if (stat.isSymbolicLink()) {
      throw new Error(`Refusing to publish a symlinked artifact: ${name}`);
    }
    if (!stat.isFile()) {
      throw new Error(`Declared artifact is not a regular file: ${name}`);
    }
    const realPath = fs.realpathSync(filePath);
    if (realPath !== filePath && !realPath.startsWith(`${resolvedWorkspace}${path.sep}`)) {
      throw new Error(`Refusing to publish an artifact outside the workspace: ${name}`);
    }
    if (stat.size <= 0 || stat.size > MAX_ARTIFACT_BYTES) {
      throw new Error(`Declared artifact has an implausible size: ${name} (${stat.size} bytes)`);
    }
    validated.push({ key, path: toDriverPath(filePath), uploadName });
  };

  // Keyed by role (app/support), matching the result shape the release driver
  // has always produced, rather than by filename — lib/builder/core.ts and any
  // external consumer of a Cortex Builder result only look up `.install`.
  for (const artifact of artifactsForArch(target, effectiveMacArch(target, macArch))) {
    const key = artifact.kind === 'app-zip' ? (artifact.arch ? `app-${artifact.arch}` : 'app') : artifact.kind === 'tar' ? 'support' : artifact.name;
    // The app-zip is a locally-packaged macOS .app bundle. On win32 nothing
    // produces it locally — the Windows release comes from
    // the manually dispatched .github/workflows/release-windows.yml instead —
    // so it's optional there rather than a required local artifact.
    const required = artifact.kind === 'app-zip' ? process.platform === 'darwin' : artifact.required;
    validateOne(artifact.name, artifact.name, key, required);
  }
  if (buildDmg && target.dmgArtifactName) {
    validateOne(target.dmgArtifactName, target.dmgArtifactName, 'dmg', true);
  }
  return validated;
}

export function writeArtifactPlanFile(dir: string, artifacts: ValidatedArtifact[]): string {
  const artifactPlanPath = path.join(dir, 'artifacts.json');
  writePrivateStateFile(artifactPlanPath, JSON.stringify(artifacts));
  return artifactPlanPath;
}

/** Bundled assets (install.sh, the DMG builder's own script) are Cortex's own
 *  copies, resolved the same way the current driver does — never read from
 *  the workspace. */
export function bundledAssetArtifacts(target: BuilderTarget): ValidatedArtifact[] {
  return target.bundledAssets
    .filter((asset) => asset.capability !== 'dmg')
    .map((asset) => ({
      key: asset.uploadName === target.release.install.assetName ? 'install' : asset.uploadName,
      path: toDriverPath(bundledReleaseFile(asset.bundledName)),
      uploadName: asset.uploadName,
    }));
}
