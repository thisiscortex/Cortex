// Type-only module for Cortex Builder's target manifest. Kept dependency-free
// (no imports) so lib/cortex-develop-source.ts can define CORTEX_BUILDER_TARGET
// without a cycle back into lib/builder/targets.ts.

export type IdentityEditValue = '@bundleId' | '@productName' | { literal: string };

export type IdentityEdit =
  | { file: string; kind: 'json-set'; pointer: string; value: IdentityEditValue }
  | { file: string; kind: 'replace-literal'; find: string; replace: string; required: boolean };

export type IdentityGate =
  | { kind: 'json'; file: string; pointer: string; equals: string }
  | { kind: 'json'; file: string; pointer: string; notEquals: string[] }
  | { kind: 'grep'; file: string; pattern: string; mustMatch: boolean };

export interface BuilderTargetIdentity {
  bundleId: string;
  productName: string;
  edits: IdentityEdit[];
  gate: IdentityGate[];
}

/** Files Builder's "App name & logo" card writes in the source. The display
 *  name goes to the profile's marketingName and branding text; the logo
 *  replaces the profile's mac/windows icons and becomes the in-app logo. The
 *  bundle id, executable name and data directories never change. */
export interface BuilderTargetBranding {
  /** Product profile, relative to the workspace (products/<id>/profile.json). */
  profile: string;
  /** In-app logo written under public/ and referenced by branding.appIcon. */
  webLogo: string;
}

export interface BuilderTargetSource {
  /** Curated upstream clone URL. Compiled in — never accepted as caller input. */
  repositoryUrl: string;
  /** Local-testing-only override (e.g. a personal fork behind a test GitHub
   *  App, before the production app is installed on the real upstream repo).
   *  Never settable by a request; only a shell environment variable. */
  repositoryUrlEnvVar?: string;
  /** Empty means "whatever the repository's default branch is". */
  ref: string;
  refEnvVar?: string;
  /** app_id passed to requestGitHubSourceCredential(). */
  credentialAppId: string;
  credentialAppIdEnvVar?: string;
  /** owner/repo the source-clean flow resets back to. */
  officialRepo: string;
  officialBranch: string;
  /** Once officialRepo is public, new checkouts keep upstream history and the
   *  user's GitHub repository is a fork of officialRepo (see
   *  lib/builder/source-mode.ts). Only for a target developed on officialRepo's
   *  default branch: a fork's own default branch is what releases build. */
  forkWhenPublic?: boolean;
  /** Local-testing-only, like repositoryUrlEnvVar: a shell environment
   *  variable naming another public `owner/repo` to stand in for officialRepo
   *  (clone URL included) — e.g. to exercise the fork flow before the real
   *  upstream is public. Never settable by a request. */
  officialRepoEnvVar?: string;
}

export interface BuilderTargetWorkspace {
  root: string;
  directoryName: string;
  rootEnvVar?: string;
  pathEnvVar?: string;
}

export interface BuilderTargetReleaseInstall {
  publicRepoEnv: string;
  sourceRepoEnv: string;
  versionEnv: string;
  assetName: string;
}

export interface BuilderTargetRelease {
  tagPrefix: string;
  distRepoName: string;
  distRepoNameEnvVar?: string;
  sourceRepoName: string;
  /** Whether releases are GitHub prereleases. A prerelease is never "Latest",
   *  so its installers must pin the exact tag; a stable one is what installers,
   *  `releases/latest` links and the in-app updater pick up. */
  prerelease: boolean;
  install: BuilderTargetReleaseInstall;
}

export interface BuilderTargetRequiredCommand {
  label: string;
  command: string;
  args?: string[];
  severity: 'required' | 'advisory';
}

export interface BuilderTargetPreflight {
  requiredFiles: string[];
  requiredCommands: BuilderTargetRequiredCommand[];
  minFreeKb: number;
  capabilities: ('dmg' | 'signing')[];
  /** Host OSes this target's release build can run from. Absent means
   *  ['darwin'] (today's default for every existing target). */
  hostPlatforms?: NodeJS.Platform[];
}

export interface BuilderTargetDev {
  packageScript?: string;
  command: { bin: 'bun' | 'node' | 'bash'; args: string[] };
  /** Extra environment for the development app, such as the product it is. */
  env?: Record<string, string>;
  portRange: [number, number];
  portEnvVar: string;
  /** The server is up. Without appReadyPattern this is also "ready". */
  readyPattern: string;
  /** Printed only once the app window has really loaded (seen after
   *  readyPattern). A broken main process prints readyPattern but never this. */
  appReadyPattern?: string;
  /** Output that means the app failed even though the process lives on (an
   *  Electron main-process load error keeps its error dialog open). */
  failPattern?: string;
}

/** Which macOS architectures a release builds: both, or one of them. */
export type MacArch = 'both' | 'arm64' | 'x64';

export const MAC_ARCHES: readonly MacArch[] = ['both', 'arm64', 'x64'];

export function isMacArch(value: unknown): value is MacArch {
  return typeof value === 'string' && (MAC_ARCHES as readonly string[]).includes(value);
}

export interface BuilderTargetBuildStep {
  phase: string;
  command: string;
  args: string[];
  env?: Record<string, string>;
  signedEnv?: Record<string, string>;
  /** The same step building only one architecture, for a target that can
   *  release Apple Silicon or Intel on its own. */
  singleArch?: Record<'arm64' | 'x64', { phase: string; command: string; args: string[] }>;
}

export interface BuilderTargetVersionStamp {
  file: string;
  fields: ('tag' | 'commit' | 'builtAt' | 'publishRepo')[];
  verifyEmbedded?: {
    artifact: string;
    artifacts?: string[];
    memberTemplate: string;
    field: 'tag';
  };
}

export type BuilderArtifact =
  | { kind: 'app-zip'; name: string; arch?: 'arm64' | 'x64'; findGlob: string; required: true }
  | { kind: 'tar'; name: string; include: string[]; required: boolean }
  | { kind: 'file'; name: string; path: string; required: boolean };

export interface BuilderTargetBundledAsset {
  bundledName: string;
  uploadName: string;
  capability?: 'dmg';
}

export interface BuilderInstallPhase {
  match: string;
  progress: number;
  label: string;
}

export interface BuilderTarget {
  /** ^[a-z][a-z0-9-]{0,31}$ */
  id: string;
  /** Matches a lib/appstore.ts StoreProduct id. */
  productId: string;
  displayName: string;
  source: BuilderTargetSource;
  workspace: BuilderTargetWorkspace;
  release: BuilderTargetRelease;
  /** null is only legal alongside allowSharedIdentity: true. */
  identity: BuilderTargetIdentity | null;
  allowSharedIdentity?: boolean;
  /** Absent means this target's name and logo are not editable in Builder. */
  branding?: BuilderTargetBranding;
  preflight: BuilderTargetPreflight;
  /** Absent means this target has no development-run command. */
  dev: BuilderTargetDev | null;
  build: { steps: BuilderTargetBuildStep[] };
  versionStamp: BuilderTargetVersionStamp | null;
  artifacts: BuilderArtifact[];
  bundledAssets: BuilderTargetBundledAsset[];
  /** Filename the build phase writes a freshly built DMG installer to, when
   *  BUILD_DMG=1. Only meaningful when preflight.capabilities includes 'dmg'. */
  dmgArtifactName?: string;
  /** File name the DMG builder script writes (default "Cortex AI Installer.dmg"). */
  dmgBuiltName?: string;
  cleanupPaths: string[];
  installPhases?: BuilderInstallPhase[];
}
