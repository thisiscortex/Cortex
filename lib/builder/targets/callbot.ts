// CallBot Builder target.
//
// Verified against the real source at thisiscortex/whatsapp_x_elevent_agent
// (read directly, not assumed) before this target shipped:
//   - package.json "build" is electron-builder config: appId
//     com.agentsmarketcap.callbot, productName CallBot, output to
//     release/mac-arm64/CallBot.app (mac target "dir").
//   - Native CoreAudio helpers and the WA Audio Bridge driver are compiled on
//     this release machine before `desktop:package`. The source package's macOS
//     file policy embeds only those clean ignored build outputs in the app.
//     `package-macos-release-assets` then verifies their arm64 architecture and
//     application identity before it emits a digest-bound release manifest.
//   - End-user installation never runs npm, Swift, xcodebuild, or a source
//     checkout. Cortex's bundled callbot-install.sh downloads the app and
//     manifest, checks identity/size/SHA-256/native architecture, removes the
//     downloaded bundle's quarantine attribute, and copies the already compiled
//     HAL driver with explicit administrator approval.
//   - "desktop:dev": "electron desktop/main.js" is a real, working dev-run
//     command.

import os from 'os';
import path from 'path';
import type { BuilderTarget } from '../target-types';

// Shares Cortex's default Develop root (~/CortexDev) so both targets'
// workspaces sit side by side; CORTEX_DEVELOP_ROOT overrides both at once,
// matching how lib/cortex-develop-source.ts already resolves CORTEX_BUILDER_TARGET.
const DEFAULT_DEVELOP_ROOT = path.join(os.homedir(), 'CortexDev');

export const CALLBOT_BUILDER_TARGET: BuilderTarget = {
  id: 'callbot',
  productId: 'callbot',
  displayName: 'CallBot',
  source: {
    repositoryUrl: 'https://github.com/thisiscortex/whatsapp_x_elevent_agent.git',
    repositoryUrlEnvVar: 'CALLBOT_DEVELOP_REPOSITORY_URL',
    ref: '',
    refEnvVar: 'CALLBOT_DEVELOP_REF',
    credentialAppId: 'callbot',
    credentialAppIdEnvVar: 'CALLBOT_DEVELOP_SOURCE_APP_ID',
    officialRepo: 'thisiscortex/whatsapp_x_elevent_agent',
    officialBranch: 'main',
  },
  workspace: {
    root: DEFAULT_DEVELOP_ROOT,
    directoryName: 'CallBot',
    rootEnvVar: 'CORTEX_DEVELOP_ROOT',
    pathEnvVar: 'CALLBOT_DEVELOP_WORKSPACE',
  },
  release: {
    tagPrefix: 'callbot-v',
    distRepoName: 'callbot-dist',
    distRepoNameEnvVar: 'CALLBOT_BUILDER_DISTRIBUTION_REPO',
    sourceRepoName: 'CallBot',
    prerelease: true,
    install: {
      publicRepoEnv: 'CALLBOT_PUBLIC_REPO',
      sourceRepoEnv: 'CALLBOT_SOURCE_REPO',
      versionEnv: 'CALLBOT_VERSION',
      assetName: 'callbot-install.sh',
    },
  },
  identity: {
    bundleId: 'com.local.callbot.development',
    productName: 'CallBot Development',
    edits: [
      { file: 'package.json', kind: 'json-set', pointer: '/build/appId', value: '@bundleId' },
      { file: 'package.json', kind: 'json-set', pointer: '/build/productName', value: '@productName' },
      // Keeps a Builder-published dev build's own installer (once the user
      // runs it) from landing on top of an official /Applications/CallBot.app.
      {
        file: 'scripts/install-desktop-app.sh',
        kind: 'replace-literal',
        find: 'APP_NAME="CallBot"',
        replace: 'APP_NAME="CallBot Development"',
        required: true,
      },
    ],
    gate: [
      { kind: 'json', file: 'package.json', pointer: '/build/appId', equals: 'com.local.callbot.development' },
      { kind: 'json', file: 'package.json', pointer: '/build/appId', notEquals: ['com.agentsmarketcap.callbot'] },
    ],
  },
  preflight: {
    requiredFiles: [
      'package.json',
      'package-lock.json',
      'scripts/package-macos-release-assets.js',
      'scripts/verify-prebuilt-macos-release.js',
    ],
    requiredCommands: [
      { label: 'Xcode Command Line Tools', command: '/usr/bin/xcode-select', args: ['-p'], severity: 'required' },
    ],
    minFreeKb: 4 * 1024 * 1024,
    capabilities: [],
    hostPlatforms: ['darwin'],
  },
  dev: {
    packageScript: 'desktop:dev',
    command: { bin: 'bun', args: ['run', 'desktop:dev'] },
    portRange: [3200, 3299],
    portEnvVar: 'PORT',
    // The Electron app itself has no "ready" log line to watch for the way
    // Cortex's Next dev server does; readiness is "the process is still
    // running after a short grace period" rather than a printed marker. Use
    // Electron's own default startup line as a best-effort signal.
    readyPattern: String.raw`app\.(whenReady|isReady)`,
  },
  build: {
    steps: [
      { phase: 'Installing dependencies', command: 'bun', args: ['install'] },
      { phase: 'Building CoreAudio process tap', command: 'bun', args: ['run', 'build-coreaudio-process-tap'] },
      { phase: 'Building CoreAudio output player', command: 'bun', args: ['run', 'build-coreaudio-output-player'] },
      { phase: 'Building WA Audio Bridge driver', command: 'bun', args: ['run', 'build-botmic-driver'] },
      { phase: 'Building CallBot', command: 'bun', args: ['run', 'desktop:package'] },
      {
        phase: 'Qualifying prebuilt CallBot release',
        command: 'bun',
        args: [
          'scripts/package-macos-release-assets.js',
          '--release-input',
          'callbot-release-input.json',
          '--output',
          '.',
        ],
      },
    ],
  },
  versionStamp: {
    file: 'callbot-release-input.json',
    fields: ['tag', 'commit', 'builtAt', 'publishRepo'],
  },
  artifacts: [
    { kind: 'file', name: 'CallBot-arm64.zip', path: 'CallBot-arm64.zip', required: true },
    { kind: 'file', name: 'callbot-release.json', path: 'callbot-release.json', required: true },
  ],
  bundledAssets: [
    { bundledName: 'callbot-install.sh', uploadName: 'callbot-install.sh' },
  ],
  cleanupPaths: [
    'release',
    'node_modules/.cache',
    'CallBot-arm64.zip',
    'callbot-release.json',
    'callbot-release-input.json',
  ],
};
