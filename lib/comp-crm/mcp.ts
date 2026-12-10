import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { COMP_CRM_PRODUCT_ID } from '@/lib/appstore';
import { findNodeBin, SCRIPTS_DIR } from '@/lib/paths';
import { loadSettings } from '@/lib/settings';
import { verifyCompCrmInstallation } from './install-receipt';
import { actionLogEnv } from '../action-log';

export const COMP_CRM_READ_TOOLS = [
  'search_records', 'get_contact', 'get_company', 'get_deal', 'list_activities',
] as const;
export const COMP_CRM_WRITE_TOOLS = [
  'create_contact', 'update_contact', 'create_company', 'update_company',
  'create_deal', 'update_deal', 'set_deal_stage', 'attach_deal_contact',
  'detach_deal_contact', 'create_activity', 'complete_task',
] as const;
export const COMP_CRM_TOOLS = [...COMP_CRM_READ_TOOLS, ...COMP_CRM_WRITE_TOOLS] as const;
export const COMP_CRM_SETUP_READ_TOOLS = [
  'installation_status', 'configuration_readiness', 'runtime_status', 'test_model',
] as const;
export const COMP_CRM_SETUP_WRITE_TOOLS = ['install', 'start_runtime'] as const;
export const COMP_CRM_SETUP_TOOLS = [...COMP_CRM_SETUP_READ_TOOLS, ...COMP_CRM_SETUP_WRITE_TOOLS] as const;
export const COMP_CRM_MCP_TOOLS = [...COMP_CRM_SETUP_TOOLS, ...COMP_CRM_TOOLS] as const;
export type CompCrmToolName = typeof COMP_CRM_MCP_TOOLS[number];

export interface CrmMcpTurnCapability {
  token: string;
  sessionId: string;
  turnId: string;
  origin: string;
  expiresAt: number;
}

interface CapabilityRecord extends CrmMcpTurnCapability {}
const REGISTRY_KEY = '__cortexCompCrmMcpCapabilities';
const TTL_MS = 2 * 60 * 60_000;

function registry(): Map<string, CapabilityRecord> {
  const root = globalThis as any;
  root[REGISTRY_KEY] ||= new Map<string, CapabilityRecord>();
  return root[REGISTRY_KEY];
}

function canonicalOrigin(value: string): string {
  const url = new URL(value);
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('CRM MCP requires a loopback Cortex origin.');
  }
  return url.origin;
}

function identifier(value: string, max: number): string {
  const clean = value.trim();
  if (!clean || clean.length > max || !/^[\x21-\x7e]+$/.test(clean)) throw new Error('Invalid CRM MCP capability identifier.');
  return clean;
}

function prune(now = Date.now()): void {
  for (const [token, record] of registry()) if (record.expiresAt <= now) registry().delete(token);
  if (registry().size > 512) {
    const excess = [...registry().values()].sort((a, b) => a.expiresAt - b.expiresAt).slice(0, registry().size - 512);
    for (const record of excess) registry().delete(record.token);
  }
}

export function mintCrmMcpTurnCapability(input: { sessionId: string; turnId: string; origin: string }): CrmMcpTurnCapability {
  prune();
  const record: CapabilityRecord = {
    token: crypto.randomBytes(32).toString('hex'),
    sessionId: identifier(input.sessionId, 512),
    turnId: identifier(input.turnId, 128),
    origin: canonicalOrigin(input.origin),
    expiresAt: Date.now() + TTL_MS,
  };
  registry().set(record.token, record);
  return { ...record };
}

export function revokeCrmMcpTurnCapability(token: string): void {
  if (/^[a-f0-9]{64}$/.test(token)) registry().delete(token);
}

function same(left: string, right: string): boolean {
  const a = Buffer.from(left); const b = Buffer.from(right);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function requireCrmMcpTurnCapability(input: { token: string; sessionId: string; turnId: string }): CrmMcpTurnCapability {
  prune();
  const record = /^[a-f0-9]{64}$/.test(input.token) ? registry().get(input.token) : null;
  if (!record || record.expiresAt <= Date.now() || !same(record.sessionId, input.sessionId) || !same(record.turnId, input.turnId)) {
    throw Object.assign(new Error('The CRM MCP capability is invalid or expired.'), { code: 'crm_capability_invalid' });
  }
  return { ...record };
}

export function isCompCrmToolName(value: string): value is CompCrmToolName {
  return (COMP_CRM_MCP_TOOLS as readonly string[]).includes(value);
}

export function isCompCrmWriteTool(value: CompCrmToolName): boolean {
  return (COMP_CRM_WRITE_TOOLS as readonly string[]).includes(value)
    || (COMP_CRM_SETUP_WRITE_TOOLS as readonly string[]).includes(value);
}

export function isCompCrmSetupTool(value: CompCrmToolName): value is typeof COMP_CRM_SETUP_TOOLS[number] {
  return (COMP_CRM_SETUP_TOOLS as readonly string[]).includes(value);
}

export interface CrmMcpSpawnSpec { nodeBin: string; serverPath: string; env: Record<string, string> }

/**
 * `lease` (a Codex session process's scoped lease) replaces the turn's
 * token/session/turn in the env: the child resolves them per call, so the
 * process can serve later turns. The capability itself is still per turn.
 */
export function crmMcpSpawnSpec(capability: CrmMcpTurnCapability | null | undefined, lease?: string): CrmMcpSpawnSpec | null {
  if (!capability || loadSettings().installedProducts[COMP_CRM_PRODUCT_ID] !== true
    || !verifyCompCrmInstallation({}, { checkSource: false }).ok) return null;
  const serverPath = path.join(SCRIPTS_DIR, 'crm-mcp', 'server.mjs');
  if (!fs.existsSync(serverPath)) return null;
  try {
    return {
      nodeBin: findNodeBin(), serverPath,
      env: {
        ELECTRON_RUN_AS_NODE: '1',
        ...actionLogEnv(),
        CORTEX_CRM_MCP_URL: `${capability.origin}/api/appstore/crm/mcp`,
        ...(lease ? { CORTEX_CRM_MCP_LEASE: lease } : {
          CORTEX_CRM_MCP_TOKEN: capability.token,
          CORTEX_CRM_MCP_SESSION: capability.sessionId,
          CORTEX_CRM_MCP_TURN: capability.turnId,
        }),
        CORTEX_CRM_INSTALLED: '1',
      },
    };
  } catch { return null; }
}

export function codexCrmMcpArgs(spec: CrmMcpSpawnSpec): string[] {
  const env = Object.entries(spec.env).map(([key, value]) => `${JSON.stringify(key)}=${JSON.stringify(value)}`).join(',');
  return [
    '-c', `mcp_servers.crm.command=${JSON.stringify(spec.nodeBin)}`,
    '-c', `mcp_servers.crm.args=[${JSON.stringify(spec.serverPath)}]`,
    '-c', `mcp_servers.crm.env={${env}}`,
  ];
}
