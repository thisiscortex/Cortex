// Hermetic verifier for the generic, split-phase Cortex Builder release
// driver (cortex-release-driver.sh + lib/builder/release-plan.ts).
//
// This never talks to GitHub: the `publish` subcommand's network calls are
// exercised live only by scripts/verify-cortex-builder-fullflow.ts, which
// needs a real token. What this verifier proves instead is the actual
// security boundary of the split — that the `build` subcommand's environment
// never carries a GitHub credential, and that only artifacts a target
// declared ahead of time can survive into a publish plan.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { BuilderTarget } from '../lib/builder/target-types';
import { findGitBash } from './lib/verification-platform.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const driver = path.join(root, 'cortex-release-driver.sh');
assert.ok(fs.existsSync(driver), 'cortex-release-driver.sh must exist at the repository root');
const bashPath = findGitBash();
assert.ok(bashPath, process.platform === 'win32'
  ? 'Git Bash is required for the Builder release-driver verifier on Windows'
  : '/bin/bash is required for the Builder release-driver verifier');

// The production release host installs jq. Keep this hermetic verifier focused
// on the driver contract by providing only the read-only jq subset its build
// phase consumes; publish/network behavior is covered by the live full-flow.
const jqFixtureDir = process.platform === 'win32'
  ? fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-jq-fixture-'))
  : null;
const toGitBashPath = (value: string): string => execFileSync(
  bashPath!,
  ['-lc', 'cygpath -u "$1"', 'cortex-path', value],
  { encoding: 'utf8' },
).trim();
const hostNodePath = process.env.npm_node_execpath || (process.platform === 'win32'
  ? execFileSync('where.exe', ['node.exe'], { encoding: 'utf8' }).split(/\r?\n/).find(Boolean)
  : process.execPath);
const hostGitPath = process.platform === 'win32'
  ? execFileSync('where.exe', ['git.exe'], { encoding: 'utf8' }).split(/\r?\n/).find(Boolean)
  : '/usr/bin/git';
if (jqFixtureDir) {
  fs.writeFileSync(path.join(jqFixtureDir, 'jq'), String.raw`#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
const compact = args.includes('-c');
const raw = args.includes('-r');
const rest = args.filter((arg) => arg !== '-c' && arg !== '-r' && arg !== '-e');
const expression = rest.shift();
const input = rest[0] ? fs.readFileSync(rest[0], 'utf8') : fs.readFileSync(0, 'utf8');
const data = JSON.parse(input);
const field = (value, segment) => value == null ? undefined : value[segment];
let value;
if (expression === 'length') value = data.length;
else {
  const base = expression.split(/\s*\|\s*/)[0]
    .replace(/\s*\/\/\s*(?:empty|\{\})$/, '')
    .replace(/\[\]\?$/, '');
  value = base.replace(/^\./, '').split('.').filter(Boolean).reduce((cursor, segment) => {
    const match = segment.match(/^([^[]+)\[(\d+)\]$/);
    return match ? field(field(cursor, match[1]), Number(match[2])) : field(cursor, segment);
  }, data);
  if (/\|\s*length$/.test(expression)) value = value?.length ?? 0;
  else if (/\.args\[\]\?$/.test(expression)) value = value || [];
  else if (/to_entries\[\]/.test(expression)) value = Object.entries(value || {}).map(([key, entry]) => key + '=' + entry);
}
const values = Array.isArray(value) && (/\[\]\?/.test(expression) || /to_entries\[\]/.test(expression)) ? value : [value];
for (const entry of values) {
  if (entry === undefined || entry === null) {
    if (!/\/\/\s*empty/.test(expression)) process.stdout.write('null\n');
  } else if (raw && typeof entry !== 'object') process.stdout.write(String(entry) + '\n');
  else process.stdout.write(JSON.stringify(entry) + '\n');
}
`, { mode: 0o700 });
}

const { buildReleasePlan, writePlanFiles, validateArtifacts } = await import('../lib/builder/release-plan');
const { installCommands } = await import('../lib/builder/core');
const { CORTEX_BUILDER_TARGET } = await import('../lib/cortex-develop-source');

const fixtureTarget: BuilderTarget = {
  id: 'fixture',
  productId: 'fixture',
  displayName: 'Fixture',
  source: {
    repositoryUrl: 'https://github.com/example/fixture.git',
    ref: '',
    credentialAppId: 'fixture',
    officialRepo: 'example/fixture',
    officialBranch: 'main',
  },
  workspace: { root: os.tmpdir(), directoryName: 'fixture' },
  release: {
    tagPrefix: 'fixture-v',
    distRepoName: 'fixture-dist',
    sourceRepoName: 'fixture',
    prerelease: true,
    install: { publicRepoEnv: 'FIXTURE_PUBLIC_REPO', sourceRepoEnv: 'FIXTURE_SOURCE_REPO', versionEnv: 'FIXTURE_VERSION', assetName: 'install.sh' },
  },
  identity: {
    bundleId: 'com.example.fixture',
    productName: 'Fixture',
    edits: [],
    gate: [
      { kind: 'json', file: 'package.json', pointer: '/name', equals: 'fixture' },
      { kind: 'json', file: 'package.json', pointer: '/name', notEquals: ['official'] },
    ],
  },
  preflight: { requiredFiles: [], requiredCommands: [], minFreeKb: 0, capabilities: [] },
  dev: null,
  build: {
    steps: [
      { phase: 'Dumping environment', command: 'bash', args: ['-c', 'env | sort > env.txt'] },
      { phase: 'Producing artifact', command: 'bash', args: ['-c', 'echo hello > artifact.txt'] },
    ],
  },
  versionStamp: { file: 'version.json', fields: ['tag', 'commit', 'builtAt', 'publishRepo'] },
  artifacts: [{ kind: 'file', name: 'artifact.txt', path: 'artifact.txt', required: true }],
  bundledAssets: [],
  cleanupPaths: [],
};

function makeFixtureRepo(): { dir: string; commit: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-release-driver-fixture-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'verify@example.com');
  git('config', 'user.name', 'Verify');
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'fixture' }, null, 2));
  git('add', '-A');
  git('commit', '-qm', 'initial');
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim();
  git('tag', 'fixture-v0.0.1', commit);
  return { dir, commit };
}

/** A minimal, deliberately token-free environment — mirrors what
 *  lib/builder/process.ts's releaseChildEnv() hands the build phase. */
function buildPhaseEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.GITHUB_TOKEN;
  delete env.CORTEX_BUILDER_TOKEN_FILE;
  delete env.CORTEX_BUILDER_BRIDGE_TOKEN;
  if (jqFixtureDir) {
    env.PATH = [
      toGitBashPath(jqFixtureDir),
      toGitBashPath(path.dirname(hostNodePath || process.execPath)),
      toGitBashPath(path.dirname(hostGitPath || '/usr/bin/git')),
      '/usr/local/bin',
      '/usr/bin',
      '/bin',
    ].join(':');
  }
  return env;
}

function runDriver(args: string[], cwd: string, env: NodeJS.ProcessEnv): { status: number; stdout: string; stderr: string } {
  try {
    const stdout = execFileSync(bashPath!, [driver, ...args], { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return { status: 0, stdout, stderr: '' };
  } catch (error) {
    const err = error as { status?: number; stdout?: Buffer | string; stderr?: Buffer | string };
    return { status: err.status ?? 1, stdout: String(err.stdout || ''), stderr: String(err.stderr || '') };
  }
}

const fixtures: string[] = [];
try {
  // ── The build phase never sees a GitHub credential ────────────
  {
    const { dir, commit } = makeFixtureRepo();
    fixtures.push(dir);
    const plan = buildReleasePlan({
      target: fixtureTarget,
      workspace: dir,
      tag: 'fixture-v0.0.1',
      commit,
      sourceRepo: 'octocat/fixture',
      publishRepo: 'octocat/fixture-dist',
      publishTarget: 'main',
      signed: false,
      buildDmg: false,
    });
    assert.equal(plan.prerelease, fixtureTarget.release.prerelease, 'a release follows its target\'s release channel');
    const planFiles = writePlanFiles(plan);
    try {
      const result = runDriver(['build', planFiles.planPath], dir, buildPhaseEnv());
      assert.equal(result.status, 0, `build phase failed: ${result.stderr}`);
      assert.match(result.stdout, /CORTEX_BUILDER_BUILD_OK=1/);
      const envDump = fs.readFileSync(path.join(dir, 'env.txt'), 'utf8');
      assert.doesNotMatch(envDump, /^GITHUB_TOKEN=/m, 'the build phase environment must never carry a GitHub token');
      assert.doesNotMatch(envDump, /^CORTEX_BUILDER_TOKEN_FILE=/m, 'the build phase must not even know where a token file would be');
      assert.ok(fs.existsSync(path.join(dir, 'artifact.txt')), 'the declared build step must have produced the declared artifact');

      // Only a name the target declared ahead of time can be validated —
      // this is what makes the split safe even though the build step itself
      // ran arbitrary workspace-owned commands.
      const validated = validateArtifacts(fixtureTarget, dir, false);
      assert.equal(validated.length, 1);
      assert.equal(validated[0].uploadName, 'artifact.txt');
      assert.equal(path.dirname(hostPath(validated[0].path)), fs.realpathSync(dir));
    } finally {
      planFiles.cleanup();
    }
  }

  // ── An artifact the build never produced is rejected, not silently skipped ──
  {
    const { dir, commit } = makeFixtureRepo();
    fixtures.push(dir);
    void commit;
    const missingArtifactTarget: BuilderTarget = {
      ...fixtureTarget,
      artifacts: [{ kind: 'file', name: 'never-produced.bin', path: 'never-produced.bin', required: true }],
    };
    assert.throws(
      () => validateArtifacts(missingArtifactTarget, dir, false),
      /was not produced by the build/,
      'a required artifact that never landed on disk must fail validation, not be silently dropped',
    );
  }

  // ── A symlinked artifact is rejected ───────────────────────────
  {
    const { dir, commit } = makeFixtureRepo();
    fixtures.push(dir);
    void commit;
    const outside = path.join(dir, '..', `${path.basename(dir)}-outside.txt`);
    fs.writeFileSync(outside, 'not part of the workspace');
    try {
      try {
        fs.symlinkSync(outside, path.join(dir, 'artifact.txt'));
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        assert.equal(process.platform, 'win32');
        assert.ok(code === 'EPERM' || code === 'EACCES', `unexpected symlink failure: ${code}`);
      }
      if (fs.existsSync(path.join(dir, 'artifact.txt'))) {
        assert.throws(
          () => validateArtifacts(fixtureTarget, dir, false),
          /symlinked artifact/,
          'a symlinked artifact must never be treated as a real build output',
        );
      }
    } finally {
      fs.rmSync(outside, { force: true });
    }
  }

  // ── An unsafe artifact name is rejected even if declared ───────
  {
    const { dir, commit } = makeFixtureRepo();
    fixtures.push(dir);
    void commit;
    const unsafeNameTarget: BuilderTarget = {
      ...fixtureTarget,
      artifacts: [{ kind: 'file', name: '../escape.txt', path: '../escape.txt', required: true }],
    };
    assert.throws(
      () => validateArtifacts(unsafeNameTarget, dir, false),
      /unsafe name/,
      'an artifact name must never be allowed to path-escape the workspace',
    );
  }

  // ── Identity gate: a violated gate fails the build ─────────────
  {
    const { dir, commit } = makeFixtureRepo();
    fixtures.push(dir);
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'official' }, null, 2));
    execFileSync('git', ['commit', '-aqm', 'break identity'], { cwd: dir });
    const newCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim();
    execFileSync('git', ['tag', '-f', 'fixture-v0.0.1', newCommit], { cwd: dir });
    void commit;
    const plan = buildReleasePlan({
      target: fixtureTarget,
      workspace: dir,
      tag: 'fixture-v0.0.1',
      commit: newCommit,
      sourceRepo: 'octocat/fixture',
      publishRepo: 'octocat/fixture-dist',
      publishTarget: 'main',
      signed: false,
      buildDmg: false,
    });
    const planFiles = writePlanFiles(plan);
    try {
      const result = runDriver(['build', planFiles.planPath], dir, buildPhaseEnv());
      assert.notEqual(result.status, 0, 'a build whose identity matches the official bundle must be refused');
      assert.match(result.stderr, /identity gate failed/);
    } finally {
      planFiles.cleanup();
    }
  }

  // ── Identity gate: an empty (not null) gate fails closed ───────
  {
    const { dir, commit } = makeFixtureRepo();
    fixtures.push(dir);
    const plan = buildReleasePlan({
      target: fixtureTarget,
      workspace: dir,
      tag: 'fixture-v0.0.1',
      commit,
      sourceRepo: 'octocat/fixture',
      publishRepo: 'octocat/fixture-dist',
      publishTarget: 'main',
      signed: false,
      buildDmg: false,
    });
    plan.identityGate = [];
    const planFiles = writePlanFiles(plan);
    try {
      const result = runDriver(['build', planFiles.planPath], dir, buildPhaseEnv());
      assert.notEqual(result.status, 0, 'an empty identity gate must fail closed rather than silently skip the check');
      assert.match(result.stderr, /identity gate is empty/);
    } finally {
      planFiles.cleanup();
    }
  }

  // ── A target that legitimately shares an identity (identityGate: null) builds ──
  {
    const { dir, commit } = makeFixtureRepo();
    fixtures.push(dir);
    const plan = buildReleasePlan({
      target: fixtureTarget,
      workspace: dir,
      tag: 'fixture-v0.0.1',
      commit,
      sourceRepo: 'octocat/fixture',
      publishRepo: 'octocat/fixture-dist',
      publishTarget: 'main',
      signed: false,
      buildDmg: false,
    });
    plan.identityGate = null;
    const planFiles = writePlanFiles(plan);
    try {
      const result = runDriver(['build', planFiles.planPath], dir, buildPhaseEnv());
      assert.equal(result.status, 0, `an explicitly null identity gate must build: ${result.stderr}`);
    } finally {
      planFiles.cleanup();
    }
  }

  // ── The real Cortex target's plan always has a defensive identity gate ──
  assert.ok(CORTEX_BUILDER_TARGET.identity, 'the Cortex target must declare an identity rewrite');
  assert.ok(
    CORTEX_BUILDER_TARGET.identity!.gate.some((entry) => entry.kind === 'json' && 'notEquals' in entry),
    'the Cortex target identity gate must reject the official bundle identity',
  );

  // ── installCommands() still accepts the driver's result shape ──
  const publicResult = installCommands({
    repo: 'octocat/cortex-ai-sessions-dist',
    tag: 'cortex-v1.2.3',
    private: false,
    assets: { app: { id: 1 }, support: { id: 2 }, install: { id: 3 } },
  });
  assert.match(publicResult.pinned, /cortex-ai-sessions-dist\/releases\/download\/cortex-v1\.2\.3\/install\.sh/);
  const privateResult = installCommands({
    repo: 'octocat/cortex-ai-sessions-dist',
    tag: 'cortex-v1.2.3',
    private: true,
    assets: { install: { id: 42 } },
  });
  assert.match(privateResult.pinned, /releases\/assets\/42/);
} finally {
  for (const dir of fixtures) fs.rmSync(dir, { recursive: true, force: true });
  if (jqFixtureDir) fs.rmSync(jqFixtureDir, { recursive: true, force: true });
}

function hostPath(value: string): string {
  if (process.platform !== 'win32' || !/^\/[a-z]\//i.test(value)) return value;
  return execFileSync(bashPath!, ['-lc', 'cygpath -w "$1"', 'cortex-path', value], { encoding: 'utf8' }).trim();
}

// The plan holds JSON booleans and jq prints them as true/false. The driver
// compares SIGNED and BUILD_DMG against "1", so it must normalize them first;
// without that, a signed release was built unsigned and a DMG was never made.
const driverSource = fs.readFileSync(driver, 'utf8');
assert.match(driverSource, /SIGNED="\$\(jqp 'if \.signed == true then 1 else 0 end'\)"/, 'driver must normalize plan.signed to 1/0');
assert.match(driverSource, /BUILD_DMG="\$\(jqp 'if \.buildDmg == true then 1 else 0 end'\)"/, 'driver must normalize plan.buildDmg to 1/0');
for (const [name, value, expected] of [['signed', true, '1'], ['signed', false, '0'], ['buildDmg', true, '1'], ['buildDmg', false, '0']] as const) {
  const normalized = execFileSync('jq', ['-r', `if .${name} == true then 1 else 0 end`], { input: JSON.stringify({ [name]: value }), encoding: 'utf8' }).trim();
  assert.equal(normalized, expected, `${name}=${value} must normalize to ${expected}`);
}

// GitHub's releases/latest never returns a prerelease, so the installer of a
// prerelease target (CallBot) must be pinned to the exact release it was built
// for. Cortex publishes stable releases, whose installers follow "latest".
const installerSource = fs.readFileSync(path.join(root, 'installer', 'CortexInstaller.swift'), 'utf8');
const dmgBuilder = fs.readFileSync(path.join(root, 'build-installer.sh'), 'utf8');
assert.match(driverSource, /INSTALL_PIN="\$\(\[\[ "\$PRERELEASE" == "true" \]\] && echo 1 \|\| echo ""\)"/, 'the driver must pin the installer of a prerelease');
assert.match(dmgBuilder, /INSTALL_PIN="\$\{INSTALL_PIN:-\}"/, 'build-installer.sh must accept INSTALL_PIN');
assert.match(dmgBuilder, /s\|__INSTALL_PIN__\|\$INSTALL_PIN\|g/, 'build-installer.sh must substitute INSTALL_PIN into the installer');
assert.match(installerSource, /let INSTALL_PINNED = INSTALL_PIN == "1" && !INSTALL_TAG\.isEmpty/, 'the installer must know when it is pinned');
assert.match(installerSource, /\/usr\/bin\/env \\\(INSTALL_VERSION_ENV\)CORTEX_PUBLIC_REPO=/, 'a pinned installer must pass its version to install.sh');
assert.match(installerSource, /contains\("\/releases\/download\/"\) && !INSTALL_PINNED/, 'a pinned installer must not follow releases/latest');

console.log('Cortex Builder release driver verification passed.');
