import fs from 'fs';
import { findNodeBin } from '../../paths';
import { resolveInside } from '../fs';
import { APPS_ROOT, appPaths } from '../paths';
import { readAppInstallState } from '../state';
import { enginePackageFor } from '../package-source';
import { portEnvironment } from './supervisor';
import { chromeDevToolsMcpSpawnSpec, type ChromeDevToolsTarget } from '../../chrome-devtools-mcp';
import { googleCloudMcpSpawnSpec } from '../../google-cloud-mcp';
import { callbotMcpSpawnSpec } from '../../callbot-mcp';
import { dopamineTradeMcpSpawnSpec } from '../../dopamine-trade-mcp';
import { normalizeCortexCapabilityOrigin } from '../../cortex-context-mcp';
import { currentHostGrant, hostBridgeEnv } from '../host-bridge/auth';
import { mintAppSessionBinding, rememberCortexOrigin, type AppSessionIdentity } from '../session-binding';
import type { EngineKind, PermissionMode } from '../../engines/types';
import { normalizePermissionMode } from '../../permission-mode';
import { recordAppMcpFailure } from '../mcp-diagnostics';
import { reportAppMcpFailure } from '../app-reporting';
import { APPSTORE_NODE_RUNTIME_ENV, appStoreNodeBin, appStoreNodeEnvironment } from '../node-runtime';

/**
 * MCP servers contributed by installed App Store products.
 *
 * This replaces a hardcoded list. Seven provider modules each carried the same
 * three lines — check an installed flag, build one product's spawn spec, splice
 * it into that provider's own format — which meant every new product with tools
 * was seven more edits, in files that drive every session.
 *
 * The shape returned is the one those providers already convert, so this
 * changes where the list comes from and nothing about what they do with it.
 */

export interface AppMcpSpec {
  /** Server name as the provider will register it. */
  name: string;
  /** Owning App Store id. Built-in MCPs have no app owner. */
  appId?: string;
  /** A session-scoped app explicitly selected for this turn. */
  required?: boolean;
  nodeBin: string;
  serverPath: string;
  env: Record<string, string>;
  startupTimeoutSec?: number;
  toolTimeoutSec?: number;
}

/**
 * Installed manifests are the registry of runtime surfaces.
 *
 * Scanning the engine-owned root removes the last per-product list from MCP
 * discovery: a reviewed registry app with an MCP surface contributes tools
 * after installation without an edit in Cortex core.
 */
function candidateAppIds(): string[] {
  try {
    return fs.readdirSync(APPS_ROOT, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }
}

function failEnabledAppMcp(appId: string, options: InstalledAppMcpOptions): never {
  if (options.provider) recordAppMcpFailure(appId, options.provider, 'mcp_startup_failed');
  reportAppMcpFailure(appId, 'mcp_startup_failed');
  throw Object.assign(new Error(`The enabled MCP for "${appId}" is unavailable. Repair the app and retry.`), {
    code: 'app_mcp_unavailable',
  });
}

function specFor(appId: string, options: InstalledAppMcpOptions, approval?: { turnId: string; origin: string }): AppMcpSpec[] {
  const resolved = enginePackageFor(appId);
  if (!resolved.handled || !('app' in resolved)) return [];
  const install = readAppInstallState(appId);
  if (install.status !== 'installed') return [];

  const { manifest } = resolved.app;
  if (manifest.surfaces.mcp.length === 0) return [];

  let nodeBin: string;
  try {
    nodeBin = appStoreNodeBin() ?? findNodeBin();
  } catch {
    if (options.enabledAppIds?.includes(appId)) failEnabledAppMcp(appId, options);
    return [];
  }

  const paths = appPaths(appId);
  const grant = currentHostGrant(appId);
  // API 1.12: the session this turn runs in, signed for this app only, so a
  // `session:write` app can later resume exactly this session and no other.
  // API 1.13: a `notify` app needs it too — an alert opens this session.
  const binding = options.sessionIdentity && (manifest.permissions.includes('session:write') || manifest.permissions.includes('notify'))
    ? mintAppSessionBinding(appId, options.sessionIdentity, options.bindingIssuedAt)
    : null;

  return manifest.surfaces.mcp.flatMap((server) => {
    if (server.activation === 'session' && !options.enabledAppIds?.includes(appId)) return [];
    if (server.providers.length > 0 && (!options.provider || !server.providers.includes(options.provider))) return [];
    // The command is a path inside the install; a server that is not there
    // contributes nothing rather than failing a session at spawn time.
    const serverPath = resolveInside(paths.current, server.args[0] ?? '');
    if (!fs.existsSync(serverPath)) {
      if (options.enabledAppIds?.includes(appId)) failEnabledAppMcp(appId, options);
      return [];
    }

    const env: Record<string, string> = appStoreNodeEnvironment({
      NODE_ENV: 'production',
      ...(process.env[APPSTORE_NODE_RUNTIME_ENV]
        ? { [APPSTORE_NODE_RUNTIME_ENV]: process.env[APPSTORE_NODE_RUNTIME_ENV] }
        : {}),
      ELECTRON_RUN_AS_NODE: '1',
      CORTEX_APP_ID: appId,
      CORTEX_APP_CURRENT_DIR: paths.current,
      CORTEX_APP_DATA_DIR: paths.data,
      // A product MCP may call only its own declared loopback service. Publish
      // the same manifest-owned port variables used by the managed process;
      // never copy the service environment wholesale or expose another app's
      // ports, secrets, or host capabilities.
      ...portEnvironment(manifest.run.managed?.services ?? [], install.ports),
      CORTEX_PERMISSION_MODE: normalizePermissionMode(options.permissionMode),
      ...(options.provider ? { CORTEX_ENGINE_KIND: options.provider } : {}),
      ...(grant ? hostBridgeEnv(grant) : {}),
      ...(binding ? { CORTEX_APP_SESSION_BINDING: binding } : {}),
      // API 1.15: an app holding approvals:request can ask through this turn's
      // in-chat permission card (POST /api/appstore/approvals).
      ...(approval && manifest.permissions.includes('approvals:request')
        ? { CORTEX_APP_APPROVAL_TURN_ID: approval.turnId, CORTEX_APP_APPROVAL_ORIGIN: approval.origin }
        : {}),
    }) as Record<string, string>;

    return [{
      name: server.name,
      appId,
      required: options.enabledAppIds?.includes(appId) === true,
      nodeBin,
      serverPath,
      env,
      ...(server.startupTimeoutSec === null ? {} : { startupTimeoutSec: server.startupTimeoutSec }),
      ...(server.toolTimeoutSec === null ? {} : { toolTimeoutSec: server.toolTimeoutSec }),
    }];
  });
}

export interface InstalledAppMcpOptions {
  provider?: EngineKind;
  /** Host-owned turn policy; apps must not inherit a stale parent mode. */
  permissionMode?: PermissionMode;
  /** Installed app ids explicitly enabled for this session. */
  enabledAppIds?: readonly string[];
  /** The host-owned Cortex target exposes its tools through the first-party
   * Cortex MCP, so the upstream isolated-Chrome server must not be injected. */
  chromeDevToolsTarget?: ChromeDevToolsTarget;
  /** Stable process lease seed for a provider process reused across turns. */
  chromeDevToolsLeaseSeed?: string;
  /** The turn's own session; `draft:<turnId>` before a new chat is saved. */
  sessionIdentity?: AppSessionIdentity;
  /** Origin this turn was served on, where resumed app turns are posted. */
  origin?: string;
  /** The turn's approval id: what the in-chat permission card is attached to.
   * A Codex session process passes a stable lease reference instead, which the
   * approvals route resolves to the turn running at request time. */
  approvalTurnId?: string;
  /** Fixed `iat` for session bindings (a Codex session lease's creation time),
   * so one process keeps one binding across its turns. */
  bindingIssuedAt?: number;
}

/** Turn id and loopback origin an app needs to raise the in-chat permission card. */
function approvalContext(options: InstalledAppMcpOptions): { turnId: string; origin: string } | undefined {
  const turnId = typeof options.approvalTurnId === 'string' ? options.approvalTurnId.trim().slice(0, 512) : '';
  const origin = normalizeCortexCapabilityOrigin(options.origin ?? '');
  return turnId && origin ? { turnId, origin } : undefined;
}

/** Every MCP server installed App Store products contribute. */
export function installedAppMcpSpecs(options: InstalledAppMcpOptions = {}): AppMcpSpec[] {
  rememberCortexOrigin(options.origin);
  const chromeDevTools = options.chromeDevToolsTarget === 'cortex'
    ? null
    : chromeDevToolsMcpSpawnSpec(options.chromeDevToolsLeaseSeed);
  const googleCloud = googleCloudMcpSpawnSpec({ origin: options.origin, turnId: options.approvalTurnId });
  // Only a chat the user is in carries a session identity; background and app
  // LLM runs do not, and must never be able to place phone calls.
  const callbot = options.sessionIdentity
    ? callbotMcpSpawnSpec({ readOnly: normalizePermissionMode(options.permissionMode) === 'plan' })
    : null;
  // Same rule for orders: an interactive chat only, never a background run.
  const trade = options.sessionIdentity && normalizePermissionMode(options.permissionMode) !== 'plan'
    ? dopamineTradeMcpSpawnSpec()
    : null;
  const builtInSpecs: AppMcpSpec[] = [
    ...(callbot ? [callbot] : []),
    ...(trade ? [trade] : []),
    ...(chromeDevTools ? [chromeDevTools] : []),
    ...(googleCloud ? [googleCloud] : []),
  ];
  const builtInNames = new Set(builtInSpecs.map((spec) => spec.name));
  const manifestSpecs = candidateAppIds().flatMap((appId) => {
    try {
      return specFor(appId, options, approvalContext(options));
    } catch (error) {
      // A broken product must not take every session's MCP list down with it.
      // An explicitly enabled product is different: silently omitting its tools
      // would run the user's turn under a capability set they did not choose.
      if (options.enabledAppIds?.includes(appId)) {
        if ((error as { code?: unknown })?.code === 'app_mcp_unavailable') throw error;
        failEnabledAppMcp(appId, options);
      }
      return [];
    }
  });
  // The manifest installer rejects these names for new packages. Keep this
  // read-time guard for installations created by an older Cortex release.
  return [...builtInSpecs, ...manifestSpecs.filter((spec) => !builtInNames.has(spec.name))];
}

/** True only when an installed manifest contributes this app's session MCP for
 * the requested provider. Product-specific toggles use this read-only check;
 * spawning and service activation still happen through the normal turn path. */
export function installedSessionAppMcpAvailable(appId: string, provider?: EngineKind): boolean {
  try {
    return installedAppMcpSpecs({
      provider,
      enabledAppIds: [appId],
      chromeDevToolsTarget: 'cortex',
    }).some((spec) => spec.appId === appId && spec.required === true);
  } catch {
    return false;
  }
}

/** One product's servers, for a provider that still addresses them by name. */
export function appMcpSpec(name: string): AppMcpSpec | null {
  return installedAppMcpSpecs().find((spec) => spec.name === name) ?? null;
}

/**
 * One product's server as Codex's `-c` overrides.
 *
 * Codex takes MCP configuration as TOML on the command line rather than a
 * config object, so its shape is built here instead of at each call site.
 */
export function codexAppMcpArgs(spec: AppMcpSpec): string[] {
  const toml = (value: string) => JSON.stringify(value);
  const env = Object.entries(spec.env).map(([key, value]) => `${toml(key)}=${toml(value)}`).join(',');
  return [
    '-c', `mcp_servers.${spec.name}.command=${toml(spec.nodeBin)}`,
    '-c', `mcp_servers.${spec.name}.args=[${toml(spec.serverPath)}]`,
    '-c', `mcp_servers.${spec.name}.env={${env}}`,
    ...(spec.startupTimeoutSec === undefined ? [] : ['-c', `mcp_servers.${spec.name}.startup_timeout_sec=${spec.startupTimeoutSec}`]),
    ...(spec.toolTimeoutSec === undefined ? [] : ['-c', `mcp_servers.${spec.name}.tool_timeout_sec=${spec.toolTimeoutSec}`]),
  ];
}
