// What the mini_app_* tools of the cortex MCP may ask for. The MCP schema is a
// hint to the model; this is the check the server trusts.

import { isBumpKind, type BumpKind } from '../builder/core';
import { isMacArch, type MacArch } from '../builder/target-types';

export class MiniAppAgentError extends Error {
  constructor(readonly code: string, message: string, readonly status = 400) { super(message); }
}

export const RELEASE_ACTIONS = ['sync', 'publish', 'stop', 'retry_windows'] as const;
export const MANAGE_ACTIONS = [
  'open', 'close', 'check_update', 'update', 'run_status', 'dev_status', 'dev_diagnostics', 'dev_start', 'dev_restart', 'dev_stop',
  'prepare_runtime', 'install_dependencies', 'build_status', 'build', 'native_status', 'install_native', 'set_permission', 'uninstall', 'delete',
] as const;
export type ReleaseAction = typeof RELEASE_ACTIONS[number];
export type ManageAction = typeof MANAGE_ACTIONS[number];

const RELEASE_OPTIONS = ['kind', 'signed', 'macArch', 'buildWindows'];
const FIELDS: Record<string, string[]> = {
  mini_app_list: [],
  mini_app_get: ['key'],
  mini_app_create: ['template', 'idea'],
  mini_app_add: ['path'],
  mini_app_repositories: ['key', 'fullName'],
  mini_app_check: ['key', ...RELEASE_OPTIONS],
  mini_app_release: ['action', 'key', 'overwriteRemote', ...RELEASE_OPTIONS],
  mini_app_install: ['path', 'title'],
  mini_app_manage: ['action', 'key', 'level'],
  mini_app_operation: ['operationId', 'waitMs'],
  mini_app_open_builder: ['key'],
};

export function parseMiniAppTool(body: unknown): { tool: string; args: Record<string, unknown> } {
  const { tool, arguments: args = {} } = (body ?? {}) as { tool?: unknown; arguments?: unknown };
  if (typeof tool !== 'string' || !Object.hasOwn(FIELDS, tool)) throw new MiniAppAgentError('unknown_tool', 'Unknown mini app tool.');
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw new MiniAppAgentError('invalid_request', 'Tool arguments must be an object.');
  const extra = Object.keys(args).find((key) => !FIELDS[tool].includes(key));
  if (extra) throw new MiniAppAgentError('invalid_request', `Unexpected argument: ${extra}`);
  return { tool, args: args as Record<string, unknown> };
}

export function text(value: unknown, name: string, max = 1024): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new MiniAppAgentError('invalid_request', `${name} is required.`);
  return value.trim();
}

export function releaseOptions(args: Record<string, unknown>): { kind: BumpKind; signed: boolean; macArch: MacArch; buildWindows: boolean } {
  const kind = args.kind ?? 'patch';
  const macArch = args.macArch ?? 'both';
  if (!isBumpKind(kind)) throw new MiniAppAgentError('invalid_request', 'kind must be patch, minor or major.');
  if (!isMacArch(macArch)) throw new MiniAppAgentError('invalid_request', 'macArch must be both, arm64 or x64.');
  return { kind, macArch, signed: args.signed === true, buildWindows: args.buildWindows === true };
}
