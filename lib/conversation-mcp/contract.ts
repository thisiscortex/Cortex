import path from 'node:path';
import { ENGINE_KINDS } from '../engines/types';
import { isUiConversationSource } from '../ui-conversation-sources';

export class ConversationMcpError extends Error {
  constructor(readonly code: string, message: string, readonly status = 400, readonly details: Record<string, unknown> = {}) { super(message); }
}
export type Arguments = Record<string, any>;
export interface ConversationAuthority { origin: string; turnId: string; sessionId: string; isActive: () => boolean }
export const MUTATIONS = new Set(['fork_create', 'conversation_import', 'merge_create', 'merge_discard', 'session_create']);
export const UI_ACTIONS = new Set(['session_open']);
const fields: Record<string, readonly string[]> = {
  conversation_search: ['query', 'sources', 'limit'], conversation_list: ['source', 'provider', 'cursor', 'limit'],
  transcript_read: ['source', 'provider', 'slug', 'conversationId', 'accountId', 'projectId', 'agentId', 'cursor', 'format', 'maxChars'],
  subagent_list: ['provider', 'slug', 'conversationId', 'offset', 'limit'], fork_create: ['sourceProvider', 'sourceSlug', 'sourceSessionId', 'targetProvider', 'clientRequestId', 'cutoff'],
  fork_read: ['forkId', 'offset', 'limit'], conversation_import: ['source', 'conversationId', 'targetDirectory', 'parentDirectory', 'clientRequestId'],
  merge_create: ['forkId', 'clientRequestId'], merge_list: ['provider', 'conversationId', 'offset', 'limit'],
  merge_discard: ['provider', 'conversationId', 'forkId', 'clientRequestId'], conversation_operation_status: ['operationId', 'waitMs'],
  session_open: ['provider', 'slug', 'conversationId', 'surface'],
  session_create: ['provider', 'cwd', 'message', 'open', 'clientRequestId'],
};
const fail = (message: string): never => { throw new ConversationMcpError('invalid_arguments', message); };
const object = (value: unknown): value is Arguments => !!value && typeof value === 'object' && !Array.isArray(value);
export function validateConversationTool(body: unknown): { tool: string; args: Arguments } {
  if (!object(body) || Object.keys(body).some((key) => !['tool', 'arguments'].includes(key)) || typeof body.tool !== 'string' || !Object.hasOwn(fields, body.tool) || !object(body.arguments)) fail('A known tool and arguments object are required.');
  const envelope = body as Arguments;
  const tool = envelope.tool as string, args = envelope.arguments as Arguments;
  if (Object.keys(args).some((key) => !fields[tool].includes(key))) fail('Unexpected argument.');
  for (const [key, value] of Object.entries(args)) {
    if (key === 'open') {
      if (typeof value !== 'boolean') fail('Invalid open.');
    } else if (['limit', 'offset', 'waitMs', 'maxChars'].includes(key)) {
      const bounds: Record<string, number[]> = { limit: [1, 50], offset: [0, 1000000], waitMs: [0, 25000], maxChars: [256, 24000] };
      if (!Number.isSafeInteger(value) || Number(value) < bounds[key][0] || Number(value) > bounds[key][1]) fail(`Invalid ${key}.`);
    } else if (key === 'sources') {
      if (!Array.isArray(value) || value.length < 1 || value.length > 5 || new Set(value).size !== value.length || value.some((s) => s !== 'local' && !isUiConversationSource(s))) fail('Invalid search sources.');
    } else if (key === 'cutoff') {
      if (!object(value) || Object.keys(value).length !== 2 || value.version !== 1 || typeof value.messageDigest !== 'string' || !/^[a-f0-9]{64}$/.test(String(value.messageDigest))) fail('Invalid fork cutoff.');
    } else {
      const max = ['cursor', 'targetDirectory', 'parentDirectory', 'cwd'].includes(key) ? 4096 : key === 'message' ? 8000 : key === 'query' ? 200 : 512;
      // A message is free text: allow newlines/tabs but still refuse other control characters.
      const control = key === 'message' ? /[\x00-\x08\x0b\x0c\x0e-\x1f]/ : /[\x00-\x1f]/;
      if (typeof value !== 'string' || !value.trim() || value.length > max || control.test(value)) fail(`Invalid ${key}.`);
      if (key === 'cwd' && !path.isAbsolute(value)) fail('The session directory must be absolute.');
      if (['slug', 'sourceSlug', 'conversationId', 'sourceSessionId', 'accountId', 'projectId', 'agentId', 'forkId'].includes(key) && (value === '.' || value === '..' || /[/\\]/.test(value))) fail(`Invalid ${key} identity.`);
      if (['provider', 'sourceProvider', 'targetProvider'].includes(key) && !ENGINE_KINDS.includes(value as any)) fail('Unsupported local provider.');
    }
  }
  const requireKeys = (...keys: string[]) => { for (const key of keys) if (args[key] === undefined) fail(`${key} is required.`); };
  if (MUTATIONS.has(tool)) requireKeys('clientRequestId');
  if (tool === 'conversation_search') requireKeys('query');
  if (tool === 'conversation_list' || tool === 'transcript_read') {
    requireKeys('source');
    if (!['local', 'cowork'].includes(args.source) && !isUiConversationSource(args.source)) fail('Unsupported history source.');
    if (args.source === 'local') requireKeys('provider');
    else if (args.provider !== undefined || args.slug !== undefined || args.agentId !== undefined) fail('Local identities are only valid for local history.');
    if (args.source !== 'cowork' && (args.accountId !== undefined || args.projectId !== undefined)) fail('Cowork identities are only valid for Cowork.');
  }
  if (tool === 'transcript_read') {
    requireKeys('conversationId');
    if (args.source === 'local') requireKeys('slug');
    if (args.source === 'cowork') requireKeys('accountId', 'projectId');
    if (args.format !== undefined && !['json', 'markdown'].includes(args.format)) fail('Invalid transcript format.');
  }
  if (tool === 'subagent_list') requireKeys('provider', 'slug', 'conversationId');
  if (tool === 'session_open') {
    requireKeys('provider', 'slug', 'conversationId');
    if (args.surface !== undefined && !['workspace', 'popup'].includes(args.surface)) fail('Invalid session surface.');
  }
  if (tool === 'session_create') requireKeys('provider', 'message');
  if (tool === 'fork_create') requireKeys('sourceProvider', 'sourceSlug', 'sourceSessionId', 'targetProvider');
  if (['fork_read', 'merge_create', 'merge_discard'].includes(tool)) {
    requireKeys('forkId'); if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{7,127}$/.test(args.forkId)) fail('Invalid fork id.');
  }
  if (['merge_list', 'merge_discard'].includes(tool)) requireKeys('provider', 'conversationId');
  if (tool === 'conversation_import') {
    requireKeys('source', 'conversationId');
    if (!isUiConversationSource(args.source)) fail('Unsupported import source.');
    if (!/^[A-Za-z0-9_-]{8,200}$/.test(args.conversationId)) fail('The import conversation id must match the existing archive contract.');
    if (!!args.targetDirectory === !!args.parentDirectory) fail('Supply exactly one targetDirectory or parentDirectory.');
    if (!path.isAbsolute(args.targetDirectory || args.parentDirectory)) fail('The import directory must be absolute.');
  }
  if (tool === 'conversation_operation_status') {
    requireKeys('operationId'); if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(args.operationId)) fail('Invalid operation id.');
  }
  return { tool, args };
}
