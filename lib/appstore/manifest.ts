import { CORTEX_API_RANGE } from './api-version';
import { assertSafeAppId, readBoundedFile } from './fs';
import { isReservedPreviewExtension } from '../file-preview/reserved-extensions';
import { ENGINE_KINDS, type EngineKind } from '../engines/types';
import { AppModelsManifestError, validateAppModels, type AppModelDeclaration } from './manifest-models';

/**
 * `cortex-app.json` — the contract between Cortex and an App Store product.
 *
 * The point of this file is that a product becomes DATA. Everything the host
 * needs in order to install, run, surface and gate an app is declared here, so
 * adding an app stops meaning "edit six files in core".
 *
 * Validation follows the App Store's fail-closed house style:
 * unknown properties are rejected rather than ignored, every failure carries a
 * machine-readable code, and nothing is coerced. A manifest is written by a
 * third party and addresses the filesystem, so it is untrusted input.
 */

export const CORTEX_APP_MANIFEST_FILENAME = 'cortex-app.json';
export const MAX_MANIFEST_BYTES = 256 * 1024;

export type AppKind = 'addon' | 'app';
export type InstallStrategyName =
  | 'artifact'
  | 'npm-pin'
  | 'git-pin'
  | 'docker-compose'
  | 'bundled'
  | 'package-only';

/**
 * Closed set, deliberately. Default-deny is the whole guardrail: an app can
 * only reach a host function it named in advance, and adding a capability is a
 * reviewed change to this list plus an SDK major/minor bump — never something a
 * manifest can invent.
 */
export const APP_PERMISSIONS = [
  'settings:read',
  'settings:write',
  'llm:invoke',
  'session:write',
  'approvals:request',
  'notify',
  'events:read',
  'dialogs:pick-directory',
  'files:preview',
  // API 1.9 — the shared local model store (lib/models).
  'models:ensure',
  'models:ollama',
  // API 1.9 read-only browsing; API 1.10 separately gated interaction.
  'browser:background',
  'browser:interact',
  // API 1.11 — run the app's own signed page script in the user's signed-in
  // tab of one declared HTTPS origin (surfaces.siteBridge).
  'browser:site-bridge',
  // API 1.12 — report a long-running program's status to the user.
  'program:status',
  // API 1.14 — read the user's Google credential from Cortex's built-in
  // google_cloud MCP. Grants the directory path, so it holds a refresh token.
  'google-cloud:credentials',
  // API 1.19 — submit fixed, content-free app failure codes through Cortex's
  // consent, privacy projection and Sentry queue. The app never receives a DSN.
  'errors:report',
  // API 1.23 — control Cortex's host-owned Gmail Auto-Reply worker. Reserved
  // for the first-party gmail-auto-reply add-on; the bridge refuses other ids.
  'gmail:auto-reply',
] as const;
export type AppPermission = (typeof APP_PERMISSIONS)[number];

/** Tools the engine knows how to probe for before it starts work. */
export const PREFLIGHT_TOOLS = ['docker', 'git', 'node', 'npm', 'bun', 'python', 'ffmpeg', 'uv'] as const;
export type PreflightTool = (typeof PREFLIGHT_TOOLS)[number];
/** Tools Cortex downloads on demand (API 1.22); older hosts do not know them. */
export const MANAGED_PREFLIGHT_TOOLS: readonly PreflightTool[] = ['python', 'ffmpeg', 'uv'];

export interface PreflightRequirement {
  tool: PreflightTool;
  /** From `node>=22`; null when the manifest only requires presence. */
  minimumMajor: number | null;
}

/**
 * A pinned checkout fetched into the install directory before the strategy
 * runs. Orthogonal to the strategy on purpose: OpenBot is a compose stack whose
 * images are BUILT from pinned upstream source (upstream publishes no images),
 * so pinning by image digest alone cannot describe it.
 */
export interface AppSource {
  id: string;
  kind: 'git';
  repo: string;
  commit: string;
  /** Install-relative destination. */
  into: string;
}

export interface ComposeInstall {
  /** Install-relative path to the compose file. */
  file: string;
  /** service/image name → `sha256:…` digest. Empty when images are built locally. */
  images: Record<string, string>;
  /**
   * Environment variable name → settings key, for values the STACK needs at
   * boot rather than at runtime.
   *
   * An app reads its settings through the host bridge, but a container cannot:
   * it needs them in its environment before any code of the app's runs. The
   * mapping is declared rather than derived so the compose file stays readable
   * and the manifest stays the single place the two sides agree.
   */
  settingsEnv: Record<string, string>;
  /**
   * Compose profile name → the settings key that turns it on.
   *
   * Not every service in a stack always runs. OpenBot's full app sits behind a
   * profile because it is only meaningful once somebody has supplied CopilotKit
   * credentials; without this the engine starts the stack without that profile
   * and then waits for a service it deliberately did not start.
   *
   * A profile is active when its settings key holds a non-empty value.
   */
  profiles: Record<string, string>;
}

export interface NpmInstall {
  package: string;
  /** Exact version. Ranges are refused: a range is not a pin. */
  version: string;
  bin: string | null;
  /**
   * Environment for the install itself. Real packages need it: GitNexus is
   * installed with GITNEXUS_SKIP_OPTIONAL_GRAMMARS=1, and without a way to say
   * so the manifest could not describe the install Cortex already performs.
   */
  env: Record<string, string>;
}

export interface ArtifactInstall {
  /**
   * Install-relative path to a `runtime-descriptor.json`. Artifact pinning
   * (sha256, redirect hosts, archive policy) already has a validated format in
   * `lib/appstore/artifact-descriptor.ts`.
   */
  descriptorRef: string;
}

/** Runtime files already carried by the verified app package archive. */
export interface BundledInstall {
  expectedInstalledPaths: string[];
}

/**
 * A file the app ships that must be copied into the product's DATA directory
 * at install time.
 *
 * OpenBot needs this: its compose file and five tenant YAMLs are Cortex-owned
 * configuration that lives beside the pinned checkout, never inside it, so that
 * replacing the checkout when the pin moves never destroys configuration.
 * `into` is therefore resolved against `data/`, not `current/` — a template
 * copied into `current/` would be wiped by the next upgrade.
 */
export interface MaterializeEntry {
  /** Source path, relative to the installed product. */
  from: string;
  /** Destination path, relative to the product's data directory. */
  into: string;
}

/**
 * A secret the engine generates once and then preserves.
 *
 * OpenBot's installer already does this by hand: its SUPERVISOR_TOKEN,
 * COMPUTER_TOKEN and KEY_ENCRYPTION_KEY are read back from the existing env
 * file on every repair, because regenerating them would leave running
 * containers unable to authenticate and every stored credential undecryptable.
 *
 * Declaring it makes that property the engine's job rather than each app's.
 * Generated values live in the Cortex-owned settings file — outside `current/`,
 * so replacing the install on upgrade cannot lose them — and the app reads them
 * back through `host.settings.get()`, which means an app never needs write
 * access to its own secrets.
 */
export interface AppSecret {
  name: string;
  bytes: number;
  encoding: 'base64' | 'base64url' | 'hex';
}

export interface AppInstall {
  strategy: InstallStrategyName;
  preflight: PreflightRequirement[];
  sources: AppSource[];
  materialize: MaterializeEntry[];
  secrets: AppSecret[];
  /**
   * Install-relative path to an optional `cortex/adapter.mjs`.
   *
   * The escape hatch for work no declarative schema should try to express —
   * GitNexus rewrites a minified third-party web bundle on disk, and no
   * `install:` grammar is going to describe that honestly. The adapter lives in
   * the APP's repo and the engine runs it in a child process with a restricted
   * environment, so bespoke work stays out of core and out of the Next.js
   * runtime. Absence is the norm; a manifest that declares one is opting into
   * review.
   */
  adapter: string | null;
  compose: ComposeInstall | null;
  npm: NpmInstall | null;
  artifact: ArtifactInstall | null;
  bundled: BundledInstall | null;
}

export interface StandaloneRun {
  cmd: string;
  args: string[];
  port: 'auto' | number | null;
}

/**
 * One managed process/container Cortex supervises. A LIST rather than a single
 * port because real products are not single-service: OpenBot runs a supervisor
 * (4500) and an app (3001), each with its own health endpoint, and Postiz adds
 * Temporal alongside its own service.
 */
/**
 * How to start a service the strategy does not start by itself.
 *
 * Compose starts its own containers, so a docker-compose product declares
 * nothing here. Everything else — an npm package that serves, a pinned checkout
 * that runs — has to be spawned by something, and that something is Cortex.
 *
 * `${PORT}` in an argument is replaced with the port this service was given.
 * The process is spawned with the install directory as its working directory,
 * so a relative path in `args` means what it looks like it means.
 */
export interface ServiceStart {
  cmd: string;
  args: string[];
}

export interface ManagedService {
  id: string;
  /** Absent when the strategy starts this service itself, as compose does. */
  start: ServiceStart | null;
  /** Only a requested surface starts this process. Legacy manifests default to eager. */
  activation?: 'eager' | 'on-demand';
  /**
   * Compose profile this service belongs to, or null when it always runs. A
   * service behind an inactive profile is not started, so it is not waited for.
   */
  profile: string | null;
  healthPath: string;
  /** Ports tried in order; the engine records the one it bound. */
  portRange: [number, number];
  /** Host-owned product/mode block (API 1.17); legacy manifests keep their declared range. */
  portAllocation?: 'manifest' | 'host';
  /**
   * Environment variable the chosen port is published as, so the stack can bind
   * it. Declarable rather than derived because real products already have
   * names: OpenBot reads SUPERVISOR_PORT and OPENBOT_APP_PORT, and only the
   * first of those is what a derivation from the service id would produce.
   * Defaults to `<ID>_PORT`.
   */
  portEnv: string;
}

export interface ManagedRun {
  services: ManagedService[];
}

export interface AppRun {
  standalone: StandaloneRun | null;
  managed: ManagedRun | null;
}

/**
 * An MCP server the app exposes.
 *
 * There is no `env` field. A manifest cannot smuggle environment into a process
 * Cortex spawns; the engine injects the app's own directories and nothing else,
 * and a server that needs its settings reads them from the data directory it
 * was handed. A compose stack cannot do that — it is containers — which is why
 * `install.compose.settingsEnv` exists and this has no counterpart.
 */
export interface McpSurface {
  name: string;
  transport: 'stdio';
  cmd: string;
  args: string[];
  /** API 1.18: large or sensitive catalogs can require an explicit session opt-in. */
  activation: 'installed' | 'session';
  /** Empty means every local engine. */
  providers: EngineKind[];
  startupTimeoutSec: number | null;
  toolTimeoutSec: number | null;
}

export interface HostWindowSurface {
  route: string;
  title: string;
}

export interface ManagedWindowSurface {
  title: string;
  /** Managed service that resolves the app-owned window URL. */
  service: string;
  /** POST endpoint on that service; responds with `{ openUrl }`. */
  openPath: string;
}

/**
 * API 1.7: the app draws its own native window, so Cortex opens none.
 *
 * Open POSTs `launchPath` on the service to start (or focus) the app, then GETs
 * it until it reports ready; the answer is `{ state, message, log? }` and the
 * store card shows it as progress. For wrappers of native apps whose own
 * window is the product — a Cortex status page in front of it is noise.
 */
export interface LaunchWindowSurface {
  title: string;
  service: string;
  launchPath: string;
}

export type WindowSurface = HostWindowSurface | ManagedWindowSurface | LaunchWindowSurface;

export interface SettingsSurface {
  /** Install-relative HTML page for the app-owned settings UI. */
  entry: string;
  /** Native window title. The host never derives this from an untrusted path. */
  title: string;
  /** Managed service that serves the page and owns its actions. */
  service: string;
}

/**
 * API 1.8: the app renders documents Cortex itself cannot display.
 *
 * Cortex POSTs `openPath` on the named service with `{ path }` — already
 * canonicalised and containment-checked by `lib/file-preview/path.ts` — and the
 * app answers `{ openUrl }`. The URL *is* the document handle, so showing a
 * second document is a same-origin navigation of the window Cortex already
 * opened, not a hidden "current document" the two sides must keep in sync.
 *
 * Kept separate from `surfaces.window` rather than parameterising it: an app's
 * window is a singleton that `openSurface()` refocuses before it resolves
 * anything, which is exactly wrong for "open document B" — B would silently
 * refocus A. A distinct surface gets its own window key, coexists with a normal
 * `window` on the same service, and never becomes the store card's Open button.
 */
export interface FilePreviewSurface {
  /** Native window title suffix. The host never derives this from a path. */
  title: string;
  /** Managed service that mints document URLs and serves them. */
  service: string;
  /** POST endpoint on that service; body `{ path }`, response `{ openUrl }`. */
  openPath: string;
  /** Lowercase, dot-prefixed, deduplicated. Never a reserved core extension. */
  extensions: string[];
}

/** API 1.6: a host-delivered formatting preference with an installed package body. */
export interface ResponseStyleSurface {
  id: string;
  title: string;
  entry: string;
  activation: 'installed';
  command: string | null;
  normalAliases: string[];
}

/**
 * API 1.11: the one HTTPS origin whose signed-in Internal Browser tab this app
 * may drive, and the packaged script Cortex evaluates there. The script is a
 * file inside the signed package — never source supplied at runtime.
 */
export interface SiteBridgeSurface {
  origin: string;
  script: string;
}

export interface AppSurfaces {
  mcp: McpSurface[];
  window: WindowSurface | null;
  /** Explicit opt-out, or the app-owned Settings page. */
  settings: SettingsSurface | false;
  /** API 1.8: document types this app can display, or null. */
  filePreview: FilePreviewSurface | null;
  /** API 1.11: signed page script for one origin's signed-in tab, or null. */
  siteBridge: SiteBridgeSurface | null;
  skills: string[];
  responseStyles: ResponseStyleSurface[];
}

export const APP_EVENTS = ['turn.completed'] as const;
export type AppEventName = (typeof APP_EVENTS)[number];

export interface AppSubscriptions {
  events: AppEventName[];
}

export interface AppSignature {
  keyId: string;
  sig: string;
}

export interface CortexAppManifest {
  schemaVersion: 1;
  id: string;
  name: string;
  kind: AppKind;
  version: string;
  cortexApiRange: string;
  install: AppInstall;
  run: AppRun;
  surfaces: AppSurfaces;
  subscriptions: AppSubscriptions;
  permissions: AppPermission[];
  signature: AppSignature | null;
  /** API 1.4: app-owned cleanup before uninstall or replacement of current/. */
  lifecycle?: { beforeRemove: string };
  /** API 1.9: local models fetched into the shared store. Empty when undeclared. */
  models: AppModelDeclaration[];
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export class CortexAppManifestError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = 'CortexAppManifestError';
  }
}

function manifestError(message: string, code = 'manifest_invalid'): never {
  throw new CortexAppManifestError(message, code);
}

// ---------------------------------------------------------------------------
// Readers
// ---------------------------------------------------------------------------

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** A record whose keys must be exactly the required set plus a known optional set. */
function exactRecord(
  value: unknown,
  label: string,
  requiredKeys: readonly string[],
  optionalKeys: readonly string[] = [],
): Record<string, unknown> {
  if (!isPlainRecord(value)) return manifestError(`The ${label} is not an object.`);
  const allowed = new Set([...requiredKeys, ...optionalKeys]);
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string') return manifestError(`The ${label} has an unsupported property.`);
    if (!allowed.has(key)) {
      return manifestError(`The ${label} has an unknown property "${key}".`, 'manifest_unknown_property');
    }
  }
  for (const key of requiredKeys) {
    if (!(key in value)) return manifestError(`The ${label} is missing "${key}".`, 'manifest_missing_property');
  }
  return value;
}

function requireString(value: unknown, label: string, pattern?: RegExp): string {
  if (typeof value !== 'string' || !value.trim()) return manifestError(`The ${label} must be a non-empty string.`);
  if (pattern && !pattern.test(value)) return manifestError(`The ${label} is malformed.`);
  return value;
}

function optionalString(value: unknown, label: string, pattern?: RegExp): string | null {
  if (value === undefined) return null;
  return requireString(value, label, pattern);
}

function requireArray(value: unknown, label: string, maxLength = 64): unknown[] {
  if (!Array.isArray(value)) return manifestError(`The ${label} must be an array.`);
  if (value.length > maxLength) return manifestError(`The ${label} has too many entries.`);
  return value;
}

function optionalArray(value: unknown, label: string, maxLength = 64): unknown[] {
  if (value === undefined) return [];
  return requireArray(value, label, maxLength);
}

function requireEnum<T extends string>(value: unknown, label: string, allowed: readonly T[]): T {
  if (typeof value !== 'string' || !allowed.includes(value as T)) {
    return manifestError(`The ${label} must be one of: ${allowed.join(', ')}.`);
  }
  return value as T;
}

function optionalPositiveInteger(value: unknown, label: string, maximum: number): number | null {
  if (value === undefined) return null;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > maximum) {
    return manifestError(`The ${label} must be an integer from 1 to ${maximum}.`);
  }
  return value;
}

/**
 * An install-relative path. Absolute paths, traversal, backslashes and Windows
 * drive letters are all refused here rather than at use time, so a bad path
 * cannot reach the filesystem layer at all.
 */
function requireRelativePath(value: unknown, label: string): string {
  const raw = requireString(value, label);
  if (raw.startsWith('/') || raw.startsWith('\\') || /^[a-zA-Z]:/.test(raw)) {
    return manifestError(`The ${label} must be relative to the install directory.`, 'manifest_absolute_path');
  }
  if (raw.includes('\\')) return manifestError(`The ${label} must use forward slashes.`);
  if (raw.split('/').some((segment) => segment === '..')) {
    return manifestError(`The ${label} must not escape the install directory.`, 'manifest_path_escape');
  }
  return raw;
}

// ---------------------------------------------------------------------------
// Section validators
// ---------------------------------------------------------------------------

const EXACT_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const COMMIT_SHA = /^[0-9a-f]{40}$/;
const IMAGE_DIGEST = /^sha256:[0-9a-f]{64}$/;
const NPM_PACKAGE = /^(?:@[a-z0-9-][a-z0-9._-]*\/)?[a-z0-9-][a-z0-9._-]*$/;
const MCP_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
const SOURCE_ID = /^[a-z0-9][a-z0-9-]{0,31}$/;
const ROUTE = /^\/[A-Za-z0-9/_-]*$/;
/** A claimable document extension: lowercase, dotted, no separators. */
const FILE_PREVIEW_EXTENSION = /^\.[a-z0-9]{1,15}$/;

/**
 * The contract version and its grammar now live in `./api-version`, which
 * imports no Node built-in so the App Store card can compare against it too.
 * They are re-exported here because this module is the import path every app
 * repo's verification harness already reaches for
 * (`coreImport('lib/appstore/manifest')`), and that path is part of the
 * contract as much as the number is.
 */
export { CORTEX_APP_API_VERSION, supportsCortexAppApi } from './api-version';

function validatePreflight(value: unknown): PreflightRequirement[] {
  const entries = optionalArray(value, 'install.preflight', 16);
  return entries.map((entry) => {
    const raw = requireString(entry, 'install.preflight entry');
    const match = raw.match(/^([a-z]+)(?:>=(\d+))?$/);
    if (!match) return manifestError(`The preflight requirement "${raw}" is malformed.`);
    const tool = requireEnum(match[1], 'preflight tool', PREFLIGHT_TOOLS);
    return { tool, minimumMajor: match[2] ? Number(match[2]) : null };
  });
}

function validateSources(value: unknown): AppSource[] {
  const entries = optionalArray(value, 'install.sources', 8);
  const seen = new Set<string>();
  return entries.map((entry) => {
    const record = exactRecord(entry, 'install source', ['id', 'kind', 'repo', 'commit', 'into']);
    const id = requireString(record.id, 'source id', SOURCE_ID);
    if (seen.has(id)) return manifestError(`Duplicate install source "${id}".`);
    seen.add(id);
    const repo = requireString(record.repo, 'source repo');
    let url: URL;
    try {
      url = new URL(repo);
    } catch {
      return manifestError('The source repo must be an absolute URL.');
    }
    if (url.protocol !== 'https:') {
      return manifestError('The source repo must be fetched over https.', 'manifest_insecure_source');
    }
    if (url.username || url.password) {
      return manifestError('The source repo must not embed credentials.', 'manifest_insecure_source');
    }
    return {
      id,
      kind: requireEnum(record.kind, 'source kind', ['git'] as const),
      repo,
      commit: requireString(record.commit, 'source commit', COMMIT_SHA),
      into: requireRelativePath(record.into, 'source into'),
    };
  });
}

function validateCompose(value: unknown): ComposeInstall {
  const record = exactRecord(value, 'install.compose', ['file'], ['images', 'settingsEnv', 'profiles']);
  const images: Record<string, string> = {};
  if (record.images !== undefined) {
    if (!isPlainRecord(record.images)) return manifestError('The install.compose images must be an object.');
    for (const [name, digest] of Object.entries(record.images)) {
      images[requireString(name, 'compose image name')] = requireString(digest, 'compose image digest', IMAGE_DIGEST);
    }
  }
  const settingsEnv: Record<string, string> = {};
  if (record.settingsEnv !== undefined) {
    if (!isPlainRecord(record.settingsEnv)) return manifestError('The install.compose settingsEnv must be an object.');
    for (const [name, key] of Object.entries(record.settingsEnv)) {
      settingsEnv[requireString(name, 'settingsEnv variable name', /^[A-Z][A-Z0-9_]{0,63}$/)] =
        requireString(key, 'settingsEnv settings key', /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/);
    }
  }
  const profiles: Record<string, string> = {};
  if (record.profiles !== undefined) {
    if (!isPlainRecord(record.profiles)) return manifestError('The install.compose profiles must be an object.');
    for (const [name, key] of Object.entries(record.profiles)) {
      profiles[requireString(name, 'compose profile name', /^[a-z0-9][a-z0-9-]{0,31}$/)] =
        requireString(key, 'compose profile settings key', /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/);
    }
  }
  return { file: requireRelativePath(record.file, 'install.compose file'), images, settingsEnv, profiles };
}

function validateNpm(value: unknown): NpmInstall {
  const record = exactRecord(value, 'install.npm', ['package', 'version'], ['bin', 'env']);
  const env: Record<string, string> = {};
  if (record.env !== undefined) {
    if (!isPlainRecord(record.env)) return manifestError('The install.npm env must be an object.');
    for (const [name, value_] of Object.entries(record.env)) {
      env[requireString(name, 'install.npm env name', /^[A-Z][A-Z0-9_]{0,63}$/)] =
        requireString(value_, 'install.npm env value');
    }
  }
  return {
    package: requireString(record.package, 'install.npm package', NPM_PACKAGE),
    version: requireString(record.version, 'install.npm version', EXACT_VERSION),
    bin: optionalString(record.bin, 'install.npm bin'),
    env,
  };
}

function validateBundled(value: unknown): BundledInstall {
  const record = exactRecord(value, 'install.bundled', ['expectedInstalledPaths']);
  const expectedInstalledPaths = requireArray(
    record.expectedInstalledPaths,
    'install.bundled expectedInstalledPaths',
    256,
  ).map((entry) => requireRelativePath(entry, 'install.bundled expectedInstalledPath'));
  if (expectedInstalledPaths.length === 0) {
    return manifestError('The install.bundled expectedInstalledPaths list is empty.', 'manifest_strategy_incomplete');
  }
  if (new Set(expectedInstalledPaths).size !== expectedInstalledPaths.length) {
    return manifestError('The install.bundled expectedInstalledPaths are duplicated.');
  }
  return { expectedInstalledPaths };
}

function validateInstall(value: unknown): AppInstall {
  const record = exactRecord(
    value,
    'install block',
    ['strategy'],
    ['preflight', 'sources', 'materialize', 'secrets', 'adapter', 'compose', 'npm', 'artifact', 'bundled'],
  );
  const strategy = requireEnum(record.strategy, 'install strategy', [
    'artifact',
    'npm-pin',
    'git-pin',
    'docker-compose',
    'bundled',
    'package-only',
  ] as const);
  const sources = validateSources(record.sources);
  const seenDestinations = new Set<string>();
  const materialize = optionalArray(record.materialize, 'install.materialize', 32).map((entry) => {
    const item = exactRecord(entry, 'install.materialize entry', ['from', 'into']);
    const into = requireRelativePath(item.into, 'materialize into');
    if (seenDestinations.has(into)) {
      return manifestError(`Two materialize entries write to "${into}".`, 'manifest_materialize_collision');
    }
    seenDestinations.add(into);
    return { from: requireRelativePath(item.from, 'materialize from'), into };
  });

  const seenSecrets = new Set<string>();
  const secrets = optionalArray(record.secrets, 'install.secrets', 32).map((entry) => {
    const item = exactRecord(entry, 'install.secrets entry', ['name', 'bytes', 'encoding']);
    const name = requireString(item.name, 'secret name', /^[A-Z][A-Z0-9_]{0,63}$/);
    if (seenSecrets.has(name)) return manifestError(`Duplicate secret "${name}".`);
    seenSecrets.add(name);
    // A secret shorter than 16 bytes is not a secret; longer than 64 is a
    // manifest asking the host to hold something it has no business holding.
    if (typeof item.bytes !== 'number' || !Number.isInteger(item.bytes) || item.bytes < 16 || item.bytes > 64) {
      return manifestError(`The secret "${name}" must declare between 16 and 64 bytes.`, 'manifest_secret_size');
    }
    return {
      name,
      bytes: item.bytes,
      encoding: requireEnum(item.encoding, 'secret encoding', ['base64', 'base64url', 'hex'] as const),
    };
  });

  const install: AppInstall = {
    strategy,
    preflight: validatePreflight(record.preflight),
    sources,
    materialize,
    secrets,
    adapter: record.adapter === undefined ? null : requireRelativePath(record.adapter, 'install.adapter'),
    compose: record.compose === undefined ? null : validateCompose(record.compose),
    npm: record.npm === undefined ? null : validateNpm(record.npm),
    artifact: record.artifact === undefined
      ? null
      : {
        descriptorRef: requireRelativePath(
          exactRecord(record.artifact, 'install.artifact', ['descriptorRef']).descriptorRef,
          'install.artifact descriptorRef',
        ),
      },
    bundled: record.bundled === undefined ? null : validateBundled(record.bundled),
  };

  // Each strategy needs its own block and must not carry another's.
  const blocks: Array<[InstallStrategyName, unknown]> = [
    ['docker-compose', install.compose],
    ['npm-pin', install.npm],
    ['artifact', install.artifact],
    ['bundled', install.bundled],
  ];
  for (const [owner, block] of blocks) {
    if (block && owner !== strategy) {
      return manifestError(`The "${strategy}" install must not declare a ${owner} block.`, 'manifest_strategy_mismatch');
    }
    if (!block && owner === strategy) {
      return manifestError(`The "${strategy}" install is missing its configuration block.`, 'manifest_strategy_incomplete');
    }
  }
  if (strategy === 'git-pin') {
    if (sources.length === 0) {
      return manifestError('The "git-pin" install must declare at least one source.', 'manifest_strategy_incomplete');
    }
    // A git-pin install IS a git fetch, so a missing git must fail in preflight
    // with the message that names the remedy, not deep inside `gitFetchSource`
    // as `source_fetch_failed`. Enforced for this strategy only: an existing
    // compose app also fetches sources, and tightening a rule under a shipped
    // manifest is not this change's business.
    if (!install.preflight.some((requirement) => requirement.tool === 'git')) {
      return manifestError(
        'A "git-pin" install must list "git" in its preflight.',
        'manifest_preflight_missing_git',
      );
    }
  }

  // The signed/local package itself is the complete runtime. This is useful
  // for reviewed instruction and asset packs that may be redistributed but
  // must not clone a broader upstream repository containing excluded content.
  // Sources would make the strategy name dishonest and re-open that boundary.
  if (strategy === 'package-only' && sources.length > 0) {
    return manifestError(
      'The "package-only" install must not declare external sources.',
      'manifest_strategy_mismatch',
    );
  }

  // Nothing may install from an unpinned origin. A compose stack pins either by
  // image digest (pulled) or by source commit (built) — with neither, "install"
  // means "whatever the registry serves today", which is not installable.
  if (strategy === 'docker-compose'
    && Object.keys(install.compose?.images ?? {}).length === 0
    && sources.length === 0) {
    return manifestError(
      'The "docker-compose" install must pin its images by digest or build from a pinned source.',
      'manifest_unpinned',
    );
  }

  return install;
}

function validateRun(value: unknown): AppRun {
  if (value === undefined) return { standalone: null, managed: null };
  const record = exactRecord(value, 'run block', [], ['standalone', 'managed']);

  let standalone: StandaloneRun | null = null;
  if (record.standalone !== undefined) {
    const entry = exactRecord(record.standalone, 'run.standalone', ['cmd'], ['args', 'port']);
    let port: 'auto' | number | null = null;
    if (entry.port !== undefined) {
      if (entry.port === 'auto') port = 'auto';
      else if (typeof entry.port === 'number' && Number.isInteger(entry.port) && entry.port > 0 && entry.port < 65536) {
        port = entry.port;
      } else return manifestError('The run.standalone port must be "auto" or a valid port number.');
    }
    standalone = {
      cmd: requireString(entry.cmd, 'run.standalone cmd'),
      args: optionalArray(entry.args, 'run.standalone args', 32).map((a) => requireString(a, 'run.standalone arg')),
      port,
    };
  }

  let managed: ManagedRun | null = null;
  if (record.managed !== undefined) {
    const entry = exactRecord(record.managed, 'run.managed', ['services']);
    const seen = new Set<string>();
    const services = requireArray(entry.services, 'run.managed services', 8).map((value) => {
      const service = exactRecord(value, 'run.managed service', ['id', 'healthPath', 'portRange'], ['portEnv', 'profile', 'start', 'activation', 'portAllocation']);
      const id = requireString(service.id, 'managed service id', SOURCE_ID);
      if (seen.has(id)) return manifestError(`Duplicate managed service "${id}".`);
      seen.add(id);
      const range = requireArray(service.portRange, 'managed service portRange', 2);
      if (range.length !== 2) return manifestError('A managed service portRange must have exactly two entries.');
      const [low, high] = range.map((n) => {
        if (typeof n !== 'number' || !Number.isInteger(n) || n <= 0 || n >= 65536) {
          return manifestError('A managed service portRange must contain valid port numbers.');
        }
        return n;
      });
      if (low > high) return manifestError(`The portRange for managed service "${id}" is inverted.`);
      return {
        id,
        activation: service.activation === undefined
          ? 'eager' as const
          : requireEnum(service.activation, 'managed service activation', ['eager', 'on-demand'] as const),
        start: service.start === undefined
          ? null
          : (() => {
            const entry = exactRecord(service.start, 'managed service start', ['cmd'], ['args']);
            return {
              cmd: requireString(entry.cmd, 'managed service start cmd'),
              args: optionalArray(entry.args, 'managed service start args', 32)
                .map((arg) => requireString(arg, 'managed service start arg')),
            };
          })(),
        profile: service.profile === undefined
          ? null
          : requireString(service.profile, 'managed service profile', /^[a-z0-9][a-z0-9-]{0,31}$/),
        healthPath: requireString(service.healthPath, 'managed service healthPath', ROUTE),
        portRange: [low, high] as [number, number],
        portAllocation: service.portAllocation === undefined
          ? 'manifest' as const
          : requireEnum(service.portAllocation, 'managed service portAllocation', ['manifest', 'host'] as const),
        portEnv: service.portEnv === undefined
          ? `${id.replace(/-/g, '_').toUpperCase()}_PORT`
          : requireString(service.portEnv, 'managed service portEnv', /^[A-Z][A-Z0-9_]{0,63}$/),
      };
    });
    if (services.length === 0) return manifestError('The run.managed block declares no services.');
    managed = { services };
  }

  return { standalone, managed };
}

function validateSurfaces(value: unknown): AppSurfaces {
  if (value === undefined) return manifestError('The surfaces block is missing.', 'manifest_missing_property');
  const record = exactRecord(value, 'surfaces block', ['settings'], ['mcp', 'window', 'filePreview', 'siteBridge', 'skills', 'responseStyles']);

  const seen = new Set<string>();
  const mcp = optionalArray(record.mcp, 'surfaces.mcp', 8).map((entry) => {
    const server = exactRecord(
      entry,
      'surfaces.mcp entry',
      ['name', 'transport', 'cmd'],
      ['args', 'activation', 'providers', 'startupTimeoutSec', 'toolTimeoutSec'],
    );
    const name = requireString(server.name, 'mcp server name', MCP_NAME);
    if (seen.has(name)) return manifestError(`Duplicate MCP server "${name}".`);
    seen.add(name);
    const providers = optionalArray(server.providers, 'mcp providers', ENGINE_KINDS.length)
      .map((provider) => requireEnum(provider, 'mcp provider', ENGINE_KINDS));
    if (new Set(providers).size !== providers.length) return manifestError(`MCP server "${name}" repeats a provider.`);
    return {
      name,
      transport: requireEnum(server.transport, 'mcp transport', ['stdio'] as const),
      cmd: requireString(server.cmd, 'mcp cmd'),
      args: optionalArray(server.args, 'mcp args', 32).map((a) => requireString(a, 'mcp arg')),
      activation: server.activation === undefined
        ? 'installed' as const
        : requireEnum(server.activation, 'mcp activation', ['installed', 'session'] as const),
      providers,
      startupTimeoutSec: optionalPositiveInteger(server.startupTimeoutSec, 'mcp startupTimeoutSec', 3_600),
      toolTimeoutSec: optionalPositiveInteger(server.toolTimeoutSec, 'mcp toolTimeoutSec', 3_600),
    };
  });

  const window = record.window === undefined
    ? null
    : (() => {
      const raw = exactRecord(record.window, 'surfaces.window', ['title'], ['route', 'service', 'openPath', 'launchPath']);
      const title = requireString(raw.title, 'surfaces.window title');
      const hasRoute = raw.route !== undefined;
      const hasOpenPath = raw.openPath !== undefined;
      const hasLaunchPath = raw.launchPath !== undefined;
      const hasManaged = raw.service !== undefined || hasOpenPath || hasLaunchPath;
      if (hasRoute === hasManaged || (hasOpenPath && hasLaunchPath)) {
        return manifestError('surfaces.window must declare either route, service + openPath, or service + launchPath.');
      }
      if (hasRoute) return { route: requireString(raw.route, 'surfaces.window route', ROUTE), title };
      const service = requireString(raw.service, 'surfaces.window service', /^[a-z0-9][a-z0-9-]{0,31}$/);
      if (hasLaunchPath) {
        return { service, launchPath: requireString(raw.launchPath, 'surfaces.window launchPath', ROUTE), title };
      }
      return { service, openPath: requireString(raw.openPath, 'surfaces.window openPath', ROUTE), title };
    })();

  const settings = record.settings === false
    ? false
    : (() => {
      const entry = exactRecord(record.settings, 'surfaces.settings', ['entry', 'title', 'service']);
      return {
        entry: requireRelativePath(entry.entry, 'surfaces.settings entry'),
        title: requireString(entry.title, 'surfaces.settings title'),
        service: requireString(entry.service, 'surfaces.settings service', /^[a-z0-9][a-z0-9-]{0,31}$/),
      };
    })();

  const filePreview = record.filePreview === undefined
    ? null
    : (() => {
      const entry = exactRecord(record.filePreview, 'surfaces.filePreview', ['title', 'service', 'openPath', 'extensions']);
      const title = requireString(entry.title, 'surfaces.filePreview title');
      if (title.length > 80) return manifestError('The file preview title is too long.', 'manifest_file_preview_title');
      const claimed = requireArray(entry.extensions, 'surfaces.filePreview extensions', 16);
      if (claimed.length === 0) {
        return manifestError('A file preview surface must claim at least one extension.', 'manifest_file_preview_extensions');
      }
      const extensions: string[] = [];
      for (const candidate of claimed) {
        // Lowercase and dotted in the MANIFEST, not normalised on the way in:
        // the reviewable text and the matched value must be the same string, or
        // a reader cannot tell what an app claimed.
        const extension = requireString(candidate, 'surfaces.filePreview extension', FILE_PREVIEW_EXTENSION);
        if (extensions.includes(extension)) {
          return manifestError(`Duplicate file preview extension "${extension}".`, 'manifest_file_preview_duplicate');
        }
        if (isReservedPreviewExtension(extension)) {
          return manifestError(
            `The file preview extension "${extension}" is rendered by Cortex itself and cannot be claimed.`,
            'manifest_file_preview_extension_reserved',
          );
        }
        extensions.push(extension);
      }
      return {
        title,
        service: requireString(entry.service, 'surfaces.filePreview service', /^[a-z0-9][a-z0-9-]{0,31}$/),
        openPath: requireString(entry.openPath, 'surfaces.filePreview openPath', ROUTE),
        extensions,
      };
    })();

  const siteBridge = record.siteBridge === undefined
    ? null
    : (() => {
      const entry = exactRecord(record.siteBridge, 'surfaces.siteBridge', ['origin', 'script']);
      const origin = requireString(entry.origin, 'surfaces.siteBridge origin');
      let parsed: URL;
      try { parsed = new URL(origin); } catch { return manifestError('surfaces.siteBridge origin must be an HTTPS origin.', 'manifest_site_bridge_origin'); }
      // The origin is compared byte-for-byte against the tab's URL origin, so
      // it must already be canonical: no path, port-less default, no creds.
      if (parsed.protocol !== 'https:' || parsed.origin !== origin || parsed.username || parsed.password) {
        return manifestError('surfaces.siteBridge origin must be a canonical HTTPS origin such as "https://example.com".', 'manifest_site_bridge_origin');
      }
      if (/^(localhost|127\.|\[::1\]|0\.0\.0\.0)/.test(parsed.hostname)) {
        return manifestError('surfaces.siteBridge origin must be a public site.', 'manifest_site_bridge_origin');
      }
      return { origin, script: requireRelativePath(entry.script, 'surfaces.siteBridge script') };
    })();

  const responseStyleIds = new Set<string>();
  const responseStyles = optionalArray(record.responseStyles, 'surfaces.responseStyles', 1).map((entry) => {
    const style = exactRecord(entry, 'surfaces.responseStyles entry', ['id', 'title', 'entry', 'activation'], ['command', 'normalAliases']);
    const id = requireString(style.id, 'response style id', /^[a-z0-9][a-z0-9-]{0,63}$/);
    if (responseStyleIds.has(id)) return manifestError(`Duplicate response style "${id}".`, 'manifest_response_style_duplicate');
    responseStyleIds.add(id);
    const title = requireString(style.title, 'response style title');
    if (title.length > 80) return manifestError('The response style title is too long.', 'manifest_response_style_title');
    return {
      id,
      title,
      entry: requireRelativePath(style.entry, 'response style entry'),
      activation: requireEnum(style.activation, 'response style activation', ['installed'] as const),
      command: style.command === undefined ? null : requireString(style.command, 'response style command', /^[a-z0-9][a-z0-9-]{0,63}$/),
      normalAliases: optionalArray(style.normalAliases, 'response style normal aliases', 4).map((alias) => requireString(alias, 'response style normal alias').toLowerCase()),
    };
  });

  return {
    mcp,
    window,
    settings,
    filePreview,
    siteBridge,
    skills: optionalArray(record.skills, 'surfaces.skills', 16)
      .map((s) => requireRelativePath(s, 'surfaces.skills entry')),
    responseStyles,
  };
}

function validateSubscriptions(value: unknown): AppSubscriptions {
  if (value === undefined) return { events: [] };
  const record = exactRecord(value, 'subscriptions block', [], ['events']);
  const seen = new Set<AppEventName>();
  const events = optionalArray(record.events, 'subscriptions.events', APP_EVENTS.length).map((entry) => {
    const event = requireEnum(entry, 'subscription event', APP_EVENTS);
    if (seen.has(event)) return manifestError(`Duplicate subscription event "${event}".`);
    seen.add(event);
    return event;
  });
  return { events };
}

function validatePermissions(value: unknown): AppPermission[] {
  const entries = optionalArray(value, 'permissions', APP_PERMISSIONS.length);
  const seen = new Set<AppPermission>();
  for (const entry of entries) {
    const permission = requireEnum(entry, 'permission', APP_PERMISSIONS);
    if (seen.has(permission)) return manifestError(`Duplicate permission "${permission}".`);
    seen.add(permission);
  }
  return [...seen];
}

// ---------------------------------------------------------------------------
// Entry points
// ---------------------------------------------------------------------------

export function validateCortexAppManifest(value: unknown): CortexAppManifest {
  const record = exactRecord(
    value,
    'manifest',
    ['schemaVersion', 'id', 'name', 'kind', 'version', 'cortexApiRange', 'install'],
    ['run', 'surfaces', 'subscriptions', 'permissions', 'signature', 'lifecycle', 'models'],
  );

  if (record.schemaVersion !== 1) {
    return manifestError('The manifest schemaVersion is unsupported.', 'manifest_schema_version');
  }

  const manifest: CortexAppManifest = {
    schemaVersion: 1,
    id: assertSafeAppId(record.id),
    name: requireString(record.name, 'manifest name'),
    kind: requireEnum(record.kind, 'manifest kind', ['addon', 'app'] as const),
    version: requireString(record.version, 'manifest version', EXACT_VERSION),
    cortexApiRange: requireString(record.cortexApiRange, 'manifest cortexApiRange', CORTEX_API_RANGE),
    install: validateInstall(record.install),
    run: validateRun(record.run),
    surfaces: validateSurfaces(record.surfaces),
    subscriptions: validateSubscriptions(record.subscriptions),
    permissions: validatePermissions(record.permissions),
    signature: record.signature === undefined
      ? null
      : (() => {
        const entry = exactRecord(record.signature, 'manifest signature', ['keyId', 'sig']);
        return {
          keyId: requireString(entry.keyId, 'signature keyId'),
          sig: requireString(entry.sig, 'signature sig'),
        };
      })(),
    models: (() => {
      try {
        return validateAppModels(record.models);
      } catch (error) {
        if (error instanceof AppModelsManifestError) return manifestError(error.message, error.code);
        throw error;
      }
    })(),
  };

  if (record.lifecycle !== undefined) {
    const entry = exactRecord(record.lifecycle, 'lifecycle', ['beforeRemove']);
    manifest.lifecycle = { beforeRemove: requireRelativePath(entry.beforeRemove, 'lifecycle.beforeRemove') };
    const minimumMinor = Number(/>=1\.(\d+)/.exec(manifest.cortexApiRange)?.[1] ?? 0);
    if (minimumMinor < 4) {
      return manifestError('Lifecycle cleanup requires cortexApiRange >=1.4 <2.', 'manifest_lifecycle_api_range');
    }
  }

  if (manifest.surfaces.responseStyles.length > 0) {
    const minimumMinor = Number(/>=1\.(\d+)/.exec(manifest.cortexApiRange)?.[1] ?? 0);
    if (minimumMinor < 6) {
      return manifestError('Response styles require cortexApiRange >=1.6 <2.', 'manifest_response_styles_api_range');
    }
  }

  if (manifest.surfaces.mcp.some((surface) => (
    surface.activation === 'session'
    || surface.providers.length > 0
    || surface.startupTimeoutSec !== null
    || surface.toolTimeoutSec !== null
  ))) {
    const minimumMinor = Number(/>=1\.(\d+)/.exec(manifest.cortexApiRange)?.[1] ?? 0);
    if (minimumMinor < 18) {
      return manifestError('Session-scoped MCP surfaces require cortexApiRange >=1.18 <2.', 'manifest_session_mcp_api_range');
    }
  }

  if (manifest.surfaces.window && 'launchPath' in manifest.surfaces.window) {
    const minimumMinor = Number(/>=1\.(\d+)/.exec(manifest.cortexApiRange)?.[1] ?? 0);
    if (minimumMinor < 7) {
      return manifestError('A launch window surface requires cortexApiRange >=1.7 <2.', 'manifest_window_launch_api_range');
    }
  }

  // API 1.13: only launch surfaces currently acquire a dormant service.
  // Keep other service consumers eager until they have an explicit demand path.
  const onDemandServices = manifest.run.managed?.services.filter((service) => service.activation === 'on-demand') ?? [];
  if (onDemandServices.length > 0) {
    const minimumMinor = Number(/>=1\.(\d+)/.exec(manifest.cortexApiRange)?.[1] ?? 0);
    if (minimumMinor < 13) {
      return manifestError('On-demand services require cortexApiRange >=1.13 <2.', 'manifest_on_demand_api_range');
    }
    for (const service of onDemandServices) {
      if (!service.start || service.profile !== null
        || !manifest.surfaces.window || !('launchPath' in manifest.surfaces.window)
        || manifest.surfaces.window.service !== service.id) {
        return manifestError('An on-demand service must back the launch window surface.', 'manifest_on_demand_service_invalid');
      }
    }
  }

  const hostAllocatedServices = manifest.run.managed?.services.filter(
    (service) => service.portAllocation === 'host',
  ) ?? [];
  if (hostAllocatedServices.length > 0) {
    const minimumMinor = Number(/>=1\.(\d+)/.exec(manifest.cortexApiRange)?.[1] ?? 0);
    if (minimumMinor < 17) {
      return manifestError(
        'Host-owned ports require cortexApiRange >=1.17 <2.',
        'manifest_host_ports_api_range',
      );
    }
  }

  // An `app` is something a person opens; without a window or a standalone run
  // there is nothing to open, and the product is really an addon.
  if (manifest.kind === 'app' && !manifest.surfaces.window && !manifest.run.standalone) {
    return manifestError('An "app" must declare a window surface or a standalone run.', 'manifest_app_without_surface');
  }
  const settingsSurface = manifest.surfaces.settings;
  if (
    settingsSurface !== false
    && !manifest.run.managed?.services.some((service) => service.id === settingsSurface.service)
  ) {
    return manifestError('The Settings surface references an unknown managed service.', 'manifest_settings_service_missing');
  }
  const windowSurface = manifest.surfaces.window;
  if (
    windowSurface && 'service' in windowSurface
    && !manifest.run.managed?.services.some((service) => service.id === windowSurface.service)
  ) {
    return manifestError('The Window surface references an unknown managed service.', 'manifest_window_service_missing');
  }
  if (manifest.surfaces.filePreview) {
    const minimumMinor = Number(/>=1\.(\d+)/.exec(manifest.cortexApiRange)?.[1] ?? 0);
    if (minimumMinor < 8) {
      return manifestError('A file preview surface requires cortexApiRange >=1.8 <2.', 'manifest_file_preview_api_range');
    }
    if (!manifest.run.managed?.services.some((service) => service.id === manifest.surfaces.filePreview!.service)) {
      return manifestError('The file preview surface references an unknown managed service.', 'manifest_file_preview_service_missing');
    }
    // Unlike every other permission this one gates nothing mechanically — the
    // app receives paths because Cortex POSTs them, not because it asked. It is
    // required anyway: `permissions` is the list the store card shows before
    // install, and "reads files from your home directory" is a materially
    // larger grant than any of the Cortex-mediated host-bridge calls.
    if (!manifest.permissions.includes('files:preview')) {
      return manifestError('A file preview surface requires the "files:preview" permission.', 'manifest_file_preview_permission_missing');
    }
  }

  const hasSiteBridgePermission = manifest.permissions.includes('browser:site-bridge');
  if (manifest.surfaces.siteBridge || hasSiteBridgePermission) {
    const minimumMinor = Number(/>=1\.(\d+)/.exec(manifest.cortexApiRange)?.[1] ?? 0);
    if (minimumMinor < 11) {
      return manifestError('A site bridge requires cortexApiRange >=1.11 <2.', 'manifest_site_bridge_api_range');
    }
    // The two travel together: the permission is what the store card shows,
    // the surface is what bounds it to one origin and one packaged script.
    if (!manifest.surfaces.siteBridge || !hasSiteBridgePermission) {
      return manifestError('A site bridge needs both surfaces.siteBridge and the "browser:site-bridge" permission.', 'manifest_site_bridge_incomplete');
    }
  }

  if (manifest.permissions.includes('program:status')) {
    const minimumMinor = Number(/>=1\.(\d+)/.exec(manifest.cortexApiRange)?.[1] ?? 0);
    if (minimumMinor < 12) {
      return manifestError('A program status indicator requires cortexApiRange >=1.12 <2.', 'manifest_program_status_api_range');
    }
  }

  if (manifest.permissions.includes('google-cloud:credentials')) {
    const minimumMinor = Number(/>=1\.(\d+)/.exec(manifest.cortexApiRange)?.[1] ?? 0);
    if (minimumMinor < 14) {
      return manifestError('Reading the Google credential requires cortexApiRange >=1.14 <2.', 'manifest_google_cloud_api_range');
    }
  }

  if (manifest.install.preflight.some((requirement) => MANAGED_PREFLIGHT_TOOLS.includes(requirement.tool))) {
    const minimumMinor = Number(/>=1\.(\d+)/.exec(manifest.cortexApiRange)?.[1] ?? 0);
    if (minimumMinor < 22) {
      return manifestError('Managed python, ffmpeg and uv preflight tools require cortexApiRange >=1.22 <2.', 'manifest_managed_runtime_api_range');
    }
  }

  if (manifest.permissions.includes('gmail:auto-reply')) {
    const minimumMinor = Number(/>=1\.(\d+)/.exec(manifest.cortexApiRange)?.[1] ?? 0);
    if (minimumMinor < 23) {
      return manifestError('Controlling Gmail Auto-Reply requires cortexApiRange >=1.23 <2.', 'manifest_gmail_auto_reply_api_range');
    }
  }

  if (manifest.permissions.includes('errors:report')) {
    const minimumMinor = Number(/>=1\.(\d+)/.exec(manifest.cortexApiRange)?.[1] ?? 0);
    if (minimumMinor < 19) {
      return manifestError('Host-mediated error reporting requires cortexApiRange >=1.19 <2.', 'manifest_error_reporting_api_range');
    }
  }

  if (
    manifest.models.length > 0
    || manifest.permissions.includes('models:ensure')
    || manifest.permissions.includes('models:ollama')
  ) {
    const minimumMinor = Number(/>=1\.(\d+)/.exec(manifest.cortexApiRange)?.[1] ?? 0);
    if (minimumMinor < 9) {
      return manifestError('Shared local models require cortexApiRange >=1.9 <2.', 'manifest_models_api_range');
    }
  }

  if (manifest.subscriptions.events.length > 0 && !manifest.permissions.includes('events:read')) {
    return manifestError('Event subscriptions require the "events:read" permission.', 'manifest_event_permission_missing');
  }

  return manifest;
}

/** Reject duplicate object keys: `JSON.parse` silently keeps the last one, so a
 *  reviewed manifest could differ from the parsed one. */
function assertNoDuplicateJsonObjectKeys(source: string): void {
  let offset = 0;
  const fail = (): never => manifestError('The manifest is unreadable.', 'manifest_unreadable');
  const skipWhitespace = (): void => {
    while (offset < source.length && /\s/.test(source[offset]!)) offset += 1;
  };
  const parseString = (): string => {
    if (source[offset] !== '"') return fail();
    offset += 1;
    let out = '';
    while (offset < source.length) {
      const character = source[offset]!;
      if (character === '\\') {
        out += source.slice(offset, offset + 2);
        offset += 2;
        continue;
      }
      if (character === '"') {
        offset += 1;
        return out;
      }
      out += character;
      offset += 1;
    }
    return fail();
  };
  const parseValue = (): void => {
    skipWhitespace();
    const character = source[offset];
    if (character === '{') {
      offset += 1;
      const keys = new Set<string>();
      skipWhitespace();
      if (source[offset] === '}') { offset += 1; return; }
      for (;;) {
        skipWhitespace();
        const key = parseString();
        if (keys.has(key)) {
          manifestError(`The manifest declares "${key}" twice.`, 'manifest_duplicate_key');
        }
        keys.add(key);
        skipWhitespace();
        if (source[offset] !== ':') return fail();
        offset += 1;
        parseValue();
        skipWhitespace();
        if (source[offset] === ',') { offset += 1; continue; }
        if (source[offset] === '}') { offset += 1; return; }
        return fail();
      }
    }
    if (character === '[') {
      offset += 1;
      skipWhitespace();
      if (source[offset] === ']') { offset += 1; return; }
      for (;;) {
        parseValue();
        skipWhitespace();
        if (source[offset] === ',') { offset += 1; continue; }
        if (source[offset] === ']') { offset += 1; return; }
        return fail();
      }
    }
    if (character === '"') { parseString(); return; }
    const literal = source.slice(offset).match(/^(?:true|false|null|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/);
    if (!literal) return fail();
    offset += literal[0].length;
  };
  parseValue();
  skipWhitespace();
  if (offset !== source.length) fail();
}

export function parseCortexAppManifestBytes(sourceBytes: Buffer): CortexAppManifest {
  if (sourceBytes.length > MAX_MANIFEST_BYTES) {
    return manifestError('The manifest exceeds its size limit.', 'manifest_too_large');
  }
  const source = sourceBytes.toString('utf8');
  if (!Buffer.from(source, 'utf8').equals(sourceBytes)) {
    return manifestError('The manifest is not valid UTF-8.', 'manifest_unreadable');
  }
  let value: unknown;
  try {
    assertNoDuplicateJsonObjectKeys(source);
    value = JSON.parse(source);
  } catch (error) {
    if (error instanceof CortexAppManifestError) throw error;
    return manifestError('The manifest is unreadable.', 'manifest_unreadable');
  }
  return validateCortexAppManifest(value);
}

/** Read and validate a manifest. Returns null when the file is absent. */
export function readCortexAppManifest(filePath: string): CortexAppManifest | null {
  const bytes = readBoundedFile(filePath, MAX_MANIFEST_BYTES);
  if (!bytes) return null;
  return parseCortexAppManifestBytes(bytes);
}
