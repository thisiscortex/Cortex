import fs from 'fs';
import path from 'path';
import { findNodeBin, SCRIPTS_DIR } from './paths';
import { MUSE_SUBSCRIPTION_EXCLUDED_GUIDES, listCortexSkillsForSurface } from './cortex-skills/registry';
import { isCodexSessionLease } from './codex-session-leases';
import type { CortexCapabilityContext } from './cortex-skills/types';
import { actionLogEnv } from './action-log';

export interface CortexContextMcpSpawnSpec {
  nodeBin: string;
  serverPath: string;
  env: Record<string, string>;
}

export const CORTEX_CONTEXT_MCP_NAME = 'cortex_context';
// Leave a real five-minute user wait plus enough transport/UI margin before
// Codex tears down the blocking MCP call.
export const CORTEX_CONTEXT_QUESTION_TOOL_TIMEOUT_SEC = 600;

const QUESTION_TURN_ID_PATTERN = /^[A-Za-z0-9._:-]{1,512}$/;

export function normalizeCortexCapabilityOrigin(value: string): string | null {
  try {
    const url = new URL(value);
    const hostname = url.hostname.toLowerCase();
    if (url.username || url.password || url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '::1', '[::1]'].includes(hostname)) {
      return null;
    }
    return url.origin;
  } catch {
    return null;
  }
}

export function cortexContextMcpSpawnSpec(
  context: CortexCapabilityContext,
): CortexContextMcpSpawnSpec | null {
  return buildCortexContextMcpSpawnSpec(context, false);
}

/**
 * Guide-only profile for backends that cannot host memory mutation or
 * question routing (Muse subscription). The server exposes
 * `list_capabilities` and `read_capability` only; guides whose bodies
 * instruct absent tools are not advertised. Never carries question routing.
 */
export function cortexContextGuideOnlyMcpSpawnSpec(
  context: CortexCapabilityContext,
): CortexContextMcpSpawnSpec | null {
  return buildCortexContextMcpSpawnSpec(context, true);
}

function buildCortexContextMcpSpawnSpec(
  context: CortexCapabilityContext,
  guideOnly: boolean,
): CortexContextMcpSpawnSpec | null {
  const origin = normalizeCortexCapabilityOrigin(context.origin);
  if (!origin) return null;
  const serverPath = path.join(SCRIPTS_DIR, 'cortex-context-mcp', 'launcher.mjs');
  const workerPath = path.join(SCRIPTS_DIR, 'cortex-context-mcp', 'server.mjs');
  const supervisorPath = path.join(SCRIPTS_DIR, 'mcp-worker-supervisor.mjs');
  if (!fs.existsSync(serverPath) || !fs.existsSync(workerPath) || !fs.existsSync(supervisorPath)) return null;
  // No longer gated on having capability guides: this server also carries the
  // long-term memory tools, which every surface needs even when its guide list
  // happens to be empty. The guide-only profile drops the guides whose bodies
  // instruct tools it does not expose.
  const skills = listCortexSkillsForSurface(context.surface)
    .filter((skill) => !guideOnly || !MUSE_SUBSCRIPTION_EXCLUDED_GUIDES.has(skill.name));
  let nodeBin: string;
  try {
    nodeBin = findNodeBin();
  } catch {
    return null;
  }
  return {
    nodeBin,
    serverPath,
    env: {
      ELECTRON_RUN_AS_NODE: '1',
      ...actionLogEnv(),
      CORTEX_CAPABILITY_ORIGIN: origin,
      CORTEX_CAPABILITY_SURFACE: context.surface,
      CORTEX_CAPABILITY_GUIDES: JSON.stringify(
        skills.map(({ name, description }) => ({ name, description })),
      ),
      ...(guideOnly ? { CORTEX_CONTEXT_GUIDE_ONLY: '1' } : questionRoutingEnv(context, origin)),
    },
  };
}

export function codexCortexContextMcpArgs(spec: CortexContextMcpSpawnSpec): string[] {
  const env = Object.entries(spec.env)
    .map(([key, value]) => `${tomlString(key)}=${tomlString(value)}`)
    .join(',');
  return [
    '-c', `mcp_servers.${CORTEX_CONTEXT_MCP_NAME}.command=${tomlString(spec.nodeBin)}`,
    '-c', `mcp_servers.${CORTEX_CONTEXT_MCP_NAME}.args=[${tomlString(spec.serverPath)}]`,
    '-c', `mcp_servers.${CORTEX_CONTEXT_MCP_NAME}.env={${env}}`,
    ...(hasCortexContextQuestionRouting(spec)
      ? ['-c', `mcp_servers.${CORTEX_CONTEXT_MCP_NAME}.tool_timeout_sec=${CORTEX_CONTEXT_QUESTION_TOOL_TIMEOUT_SEC}`]
      : []),
  ];
}

function questionRoutingEnv(context: CortexCapabilityContext, origin: string): Record<string, string> {
  // A leased process serves many turns; the server reads each call's turn from `_meta`.
  if (isCodexSessionLease(context.questionLease)) {
    return {
      CORTEX_QUESTION_LEASE: context.questionLease,
      CORTEX_QUESTION_BASE_URL: origin,
    };
  }
  const turnId = context.approvalTurnId;
  if (typeof turnId !== 'string' || !QUESTION_TURN_ID_PATTERN.test(turnId)) return {};
  return {
    CORTEX_QUESTION_TURN_ID: turnId,
    CORTEX_QUESTION_BASE_URL: origin,
  };
}

/** Only a per-turn or leased spec may authorize the question tool's host trust path. */
export function hasCortexContextQuestionRouting(spec: CortexContextMcpSpawnSpec | null | undefined): boolean {
  const turnId = spec?.env.CORTEX_QUESTION_TURN_ID;
  const capabilityOrigin = normalizeCortexCapabilityOrigin(spec?.env.CORTEX_CAPABILITY_ORIGIN || '');
  const questionOrigin = normalizeCortexCapabilityOrigin(spec?.env.CORTEX_QUESTION_BASE_URL || '');
  const routed = isCodexSessionLease(spec?.env.CORTEX_QUESTION_LEASE)
    || (typeof turnId === 'string' && QUESTION_TURN_ID_PATTERN.test(turnId));
  return routed
    && capabilityOrigin !== null
    && capabilityOrigin === questionOrigin;
}

function tomlString(value: string): string {
  return JSON.stringify(value);
}
