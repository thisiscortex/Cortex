import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { findNodeBin, SCRIPTS_DIR } from './paths';
import { normalizeCortexCapabilityOrigin } from './cortex-context-mcp';
import type { CortexCapabilityContext } from './cortex-skills/types';
import { AGENT_INTERNAL_BROWSER_ACTIONS } from './internal-browser-actions';
import { mintInternalBrowserCapability } from './internal-browser-capability';
import { chromeDevToolsMcpRuntimeStatus } from './chrome-devtools-mcp';
import { ACTIVE_PRODUCT_ID } from './product/profile';
import { actionLogEnv } from './action-log';

export interface CortexMcpSpawnSpec {
  nodeBin: string;
  serverPath: string;
  args: string[];
  env: Record<string, string>;
  /** Public loopback host identity used by the provider approval adapter. Never a bearer. */
  origin: string;
  handoffPath: string;
  /** Digest of the handed-off environment: what the child runs with, unlike the one-use handoff path. */
  identity: string;
}

export const CORTEX_MCP_NAME = 'cortex';
const HANDOFF_TTL_MS = 60_000;

function createCortexMcpHandoff(env: Record<string, string>): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-mcp-handoff-'));
  fs.chmodSync(directory, 0o700);
  const file = path.join(directory, 'capability.json');
  fs.writeFileSync(file, JSON.stringify({ version: 1, expiresAt: Date.now() + HANDOFF_TTL_MS, env }), {
    encoding: 'utf8', flag: 'wx', mode: 0o600,
  });
  const cleanup = setTimeout(() => {
    try { fs.unlinkSync(file); } catch { /* The launcher normally consumes it first. */ }
    try { fs.rmdirSync(directory); } catch { /* Best-effort crash cleanup. */ }
  }, HANDOFF_TTL_MS);
  cleanup.unref?.();
  return file;
}

/**
 * First-party Cortex actions. Builder deliberately gets its own product MCP;
 * mixing the two browser/state owners would make a valid tool call act on the
 * wrong application surface.
 */
export function cortexMcpSpawnSpec(context: CortexCapabilityContext): CortexMcpSpawnSpec | null {
  if (context.surface !== 'cortex') return null;
  const origin = normalizeCortexCapabilityOrigin(context.origin);
  if (!origin) return null;
  const serverPath = path.join(SCRIPTS_DIR, 'cortex-mcp', 'server.mjs');
  const launcherPath = path.join(SCRIPTS_DIR, 'cortex-mcp', 'launcher.mjs');
  if (!fs.existsSync(serverPath) || !fs.existsSync(launcherPath)) return null;

  let nodeBin: string;
  try {
    nodeBin = findNodeBin();
  } catch {
    return null;
  }

  const voiceSessionId = typeof context.voiceSessionId === 'string'
    && /^[a-zA-Z0-9._:-]{1,512}$/.test(context.voiceSessionId)
    ? context.voiceSessionId
    : '';
  const sessionId = typeof context.sessionId === 'string' && context.sessionId.trim()
    ? context.sessionId.trim()
    : voiceSessionId || 'cortex-session';
  const capabilitySessionId = sessionId.replace(/[^a-zA-Z0-9._:-]/g, '-').slice(0, 512) || 'cortex-session';
  const requestedBrowserOwner = typeof context.browserWorkspaceOwner === 'string'
    ? context.browserWorkspaceOwner.trim()
    : '';
  const browserWorkspaceOwner = requestedBrowserOwner
    && requestedBrowserOwner.length <= 512
    && /^(?:session|conversation):[^\s\x00-\x1f\x7f]+$/.test(requestedBrowserOwner)
    ? requestedBrowserOwner
    : `session:${sessionId}`;
  const browserCapability = mintInternalBrowserCapability(sessionId, origin, browserWorkspaceOwner);
  const subagent = context.subagent && Number.isInteger(context.subagent.level) && context.subagent.level > 0 ? context.subagent : null;
  const chromeDevToolsEnabled = !subagent && context.chromeDevToolsTarget === 'cortex'
    && chromeDevToolsMcpRuntimeStatus().installed;
  const browserActions = subagent ? [] : chromeDevToolsEnabled
    ? AGENT_INTERNAL_BROWSER_ACTIONS
    : AGENT_INTERNAL_BROWSER_ACTIONS.filter((action) => ![
      'devtools-read', 'devtools-evaluate', 'devtools-emulate', 'devtools-profile', 'devtools-cleanup',
      'fill-form', 'handle-dialog',
    ].includes(action));
  const approvalTurnId = typeof context.approvalTurnId === 'string' && context.approvalTurnId.trim()
    ? context.approvalTurnId.trim().slice(0, 512)
    : '';
  const codexLease = approvalTurnId && /^[a-f0-9]{64}$/.test(context.codexLease ?? '') ? context.codexLease! : '';
  const workspaceRoot = typeof context.workspaceRoot === 'string' && path.isAbsolute(context.workspaceRoot)
    ? context.workspaceRoot
    : '';
  const iosSimulatorOrigin = subagent ? '' : normalizeCortexCapabilityOrigin(context.iosSimulator?.origin ?? '');
  const iosSimulatorToken = typeof context.iosSimulator?.token === 'string'
    && /^[A-Za-z0-9_-]{32,512}$/.test(context.iosSimulator.token)
    ? context.iosSimulator.token
    : '';
  const androidEmulatorOrigin = subagent ? '' : normalizeCortexCapabilityOrigin(context.androidEmulator?.origin ?? '');
  const androidEmulatorToken = typeof context.androidEmulator?.token === 'string'
    && /^[A-Za-z0-9_-]{32,512}$/.test(context.androidEmulator.token)
    ? context.androidEmulator.token
    : '';

  const env = {
    ELECTRON_RUN_AS_NODE: '1',
    ...actionLogEnv(),
    CORTEX_CAPABILITY_ORIGIN: origin,
    CORTEX_BROWSER_CAPABILITY: browserCapability,
    CORTEX_CAPABILITY: browserCapability,
    CORTEX_CAPABILITY_SESSION_ID: capabilitySessionId,
    ...(context.mcpManagementOnly ? { CORTEX_MCP_MANAGEMENT_ONLY: '1' } : {}),
    CORTEX_BROWSER_AGENT_ACTIONS: JSON.stringify(browserActions),
    ...(subagent ? { CORTEX_SUBAGENT_LEVEL: String(subagent.level), CORTEX_SUBAGENT_CAN_DELEGATE: subagent.canDelegate ? '1' : '0' } : {}),
    CORTEX_LOCAL_LLM_AGENT_ENABLED: voiceSessionId ? '0' : '1',
    // Dopamine Mobile signal tools belong to the W3I product only.
    ...(ACTIVE_PRODUCT_ID === 'w3i' ? { CORTEX_DOPAMINE_LINK_ENABLED: '1' } : {}),
    ...(chromeDevToolsEnabled ? { CORTEX_BROWSER_DEVTOOLS_ENABLED: '1' } : {}),
    // A Codex session process resolves each call's turn through its lease instead.
    ...(codexLease ? { CORTEX_CODEX_LEASE: codexLease } : approvalTurnId ? { CORTEX_BROWSER_DEVTOOLS_APPROVAL_TURN_ID: approvalTurnId } : {}),
    ...(workspaceRoot ? { CORTEX_BROWSER_DEVTOOLS_WORKSPACE_ROOT: workspaceRoot } : {}),
    ...(voiceSessionId ? { CORTEX_REALTIME_VOICE_SESSION_ID: voiceSessionId } : {}),
    ...(iosSimulatorOrigin && iosSimulatorToken ? {
      CORTEX_IOS_SIMULATOR_ORIGIN: iosSimulatorOrigin,
      CORTEX_IOS_SIMULATOR_CAPABILITY: iosSimulatorToken,
      ...(context.iosSimulator?.mutations === true && workspaceRoot && approvalTurnId
        ? { CORTEX_IOS_SIMULATOR_MUTATIONS: '1' }
        : {}),
    } : {}),
    ...(androidEmulatorOrigin && androidEmulatorToken ? {
      CORTEX_ANDROID_EMULATOR_ORIGIN: androidEmulatorOrigin,
      CORTEX_ANDROID_EMULATOR_CAPABILITY: androidEmulatorToken,
      ...(context.androidEmulator?.mutations === true && workspaceRoot && approvalTurnId
        ? { CORTEX_ANDROID_EMULATOR_MUTATIONS: '1' }
        : {}),
    } : {}),
  };
  const handoffPath = createCortexMcpHandoff(env);
  return {
    nodeBin,
    serverPath: launcherPath,
    args: [launcherPath, handoffPath],
    // Capabilities stay in the one-use handoff, but ELECTRON_RUN_AS_NODE must be
    // set at exec time: when nodeBin is the packaged app binary, the launcher
    // reads the handoff too late and the binary boots as a second app instance
    // (a Dock tile that appears and quits on the single-instance lock).
    env: { ELECTRON_RUN_AS_NODE: '1' },
    origin,
    handoffPath,
    identity: crypto.createHash('sha256')
      .update(JSON.stringify(Object.entries(env).sort(([a], [b]) => a.localeCompare(b))))
      .digest('hex'),
  };
}

export function codexCortexMcpArgs(spec: CortexMcpSpawnSpec): string[] {
  const env = Object.entries(spec.env)
    .map(([key, value]) => `${tomlString(key)}=${tomlString(value)}`)
    .join(',');
  return [
    '-c', `mcp_servers.${CORTEX_MCP_NAME}.command=${tomlString(spec.nodeBin)}`,
    '-c', `mcp_servers.${CORTEX_MCP_NAME}.args=[${spec.args.map(tomlString).join(',')}]`,
    '-c', `mcp_servers.${CORTEX_MCP_NAME}.env={${env}}`,
  ];
}

function tomlString(value: string): string {
  return JSON.stringify(value);
}
