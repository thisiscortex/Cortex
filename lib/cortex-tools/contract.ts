import { normalizeYoutubeVideoUrl } from '@/lib/perspectives/youtube';
import { isCleanupProvider } from '@/lib/storage/types';

export class CortexToolError extends Error {
  constructor(readonly code: string, message: string, readonly status = 400) { super(message); }
}

export type CortexToolArguments = Record<string, unknown>;

const FIELDS: Record<string, readonly string[]> = {
  knowledge_search: ['query'],
  knowledge_neighbors: ['entityId'],
  knowledge_graph_status: [],
  usage_summary: ['from', 'to', 'groupBy', 'limit'],
  usage_sessions: ['project', 'day', 'from', 'to', 'provider', 'offset', 'limit'],
  quota_status: ['provider'],
  provider_cli_status: ['provider', 'refresh'],
  provider_cli_update: ['provider', 'action'],
  provider_cli_operation_status: ['operationId', 'waitMs'],
  provider_cli_update_cancel: ['operationId'],
  session_rename: ['provider', 'slug', 'conversationId', 'name'],
  session_pin: ['provider', 'slug', 'conversationId', 'pinned'],
  project_rename: ['provider', 'slug', 'name'],
  session_draft_open: ['provider', 'cwd', 'folderId'],
  folder_list: ['provider', 'offset', 'limit'],
  folder_create: ['provider', 'cwd', 'name'],
  folder_rename: ['provider', 'folderId', 'name'],
  folder_remove: ['provider', 'folderId'],
  font_size_get: [],
  font_size_set: ['size'],
  voice_provider_get: [],
  voice_provider_set: ['provider'],
  jarvis_live_open: [],
  cortex_menu: ['item', 'confirm', 'close'],
  cortex_click_block: ['blocked'],
  project_tag_list: ['provider', 'slug'],
  project_tag_create: ['name', 'color'],
  project_tag_update: ['tagId', 'name', 'color'],
  project_tag_delete: ['tagId'],
  project_appearance_set: ['provider', 'slug', 'color', 'tagId'],
  session_move: ['provider', 'slug', 'conversationId', 'folderId'],
  tooling_inventory: ['provider', 'refresh'],
  council_preview: ['members', 'chairman'],
  council_run: ['query', 'members', 'chairman', 'clientRequestId'],
  council_operation_status: ['operationId', 'waitMs'],
  council_cancel: ['operationId'],
  cortex_update_status: [],
};

function fail(message: string): never {
  throw new CortexToolError('invalid_arguments', message);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function validDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function validateCortexTool(body: unknown): { tool: string; args: CortexToolArguments } {
  if (isObject(body) && typeof body.tool === 'string' && body.tool.startsWith('storage_')) return validateStorageTool(body);
  if (isObject(body) && typeof body.tool === 'string' && body.tool.startsWith('brain_')) return validateBrainTool(body);
  if (!isObject(body) || Object.keys(body).some((key) => key !== 'tool' && key !== 'arguments')
    || typeof body.tool !== 'string' || !Object.hasOwn(FIELDS, body.tool) || !isObject(body.arguments)) {
    fail('A known tool and arguments object are required.');
  }
  const tool = body.tool as string;
  const args = body.arguments as CortexToolArguments;
  if (Object.keys(args).some((key) => !FIELDS[tool].includes(key))) fail('Unexpected argument.');

  for (const [key, value] of Object.entries(args)) {
    if (value === undefined) continue;
    if (key === 'blocked') {
      if (typeof value !== 'boolean') fail('Invalid blocked.');
      continue;
    }
    if (key === 'limit') {
      if (!Number.isSafeInteger(value) || Number(value) < 1 || Number(value) > 100) fail('Invalid limit.');
      continue;
    }
    if (key === 'offset' || key === 'waitMs') {
      const maximum = key === 'waitMs' ? 25_000 : 1_000_000;
      if (!Number.isSafeInteger(value) || Number(value) < 0 || Number(value) > maximum) fail(`Invalid ${key}.`);
      continue;
    }
    if (key === 'from' || key === 'to' || key === 'day') {
      if (!validDay(value)) fail(`Invalid ${key}.`);
      continue;
    }
    if (key === 'groupBy') {
      if (!['project', 'provider', 'model'].includes(String(value))) fail('Invalid groupBy.');
      continue;
    }
    if (key === 'provider') {
      const providers = tool.startsWith('provider_cli_')
        ? ['claude', 'codex', 'meta', 'antigravity', 'grok', 'kimi']
        : ['session_rename', 'session_pin', 'project_rename', 'session_draft_open', 'folder_list', 'folder_create', 'folder_rename', 'folder_remove', 'session_move', 'tooling_inventory', 'project_tag_list', 'project_appearance_set'].includes(tool)
          ? ['claude', 'codex', 'meta', 'local', 'antigravity', 'grok', 'kimi']
          : ['claude', 'codex', 'meta', 'antigravity'];
      if (!providers.includes(String(value))) fail('Invalid provider.');
      continue;
    }
    if (key === 'refresh') {
      if (typeof value !== 'boolean') fail('Invalid refresh.');
      continue;
    }
    if (key === 'confirm' || key === 'close') {
      if (typeof value !== 'boolean') fail(`Invalid ${key}.`);
      continue;
    }
    if (key === 'pinned') {
      if (typeof value !== 'boolean') fail('Invalid pinned.');
      continue;
    }
    if (key === 'size') {
      if (!['small', 'large', 'larger'].includes(String(value))) fail('size must be small, large or larger.');
      continue;
    }
    if (key === 'color') {
      // project_appearance_set accepts null to clear the folder's own color.
      if (value === null && tool === 'project_appearance_set') continue;
      if (typeof value !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(value)) fail('color must look like #rrggbb.');
      continue;
    }
    if (key === 'tagId') {
      if (value === null && tool === 'project_appearance_set') continue;
      if (typeof value !== 'string' || !value.trim() || value.length > 512 || /[\x00-\x1f\x7f]/.test(value)) fail('Invalid tagId.');
      continue;
    }
    if (key === 'name') {
      if (typeof value !== 'string' || value.length > 120 || /[\x00-\x1f\x7f]/.test(value)) fail('Invalid name.');
      continue;
    }
    if (key === 'action') {
      if (value !== 'install' && value !== 'update') fail('Invalid action.');
      continue;
    }
    if (key === 'members') {
      if (!Array.isArray(value) || value.length < 1 || value.length > 7) fail('Invalid members.');
      const seen = new Set<string>();
      for (const member of value) {
        if (!isObject(member) || Object.keys(member).some((field) => field !== 'provider' && field !== 'model')
          || typeof member.provider !== 'string' || !['claude', 'codex', 'meta', 'local', 'antigravity', 'grok', 'kimi'].includes(member.provider)
          || seen.has(member.provider) || member.model !== undefined && (typeof member.model !== 'string' || !member.model.trim() || member.model.length > 200 || /[\x00-\x1f\x7f]/.test(member.model))) fail('Invalid members.');
        seen.add(member.provider);
      }
      continue;
    }
    if (key === 'chairman') {
      if (typeof value !== 'string' || !['claude', 'codex', 'meta', 'local', 'antigravity', 'grok', 'kimi'].includes(value)) fail('Invalid chairman.');
      continue;
    }
    if (typeof value !== 'string' || !value.trim() || value.length > (key === 'project' || key === 'cwd' ? 4096 : key === 'query' && tool === 'council_run' ? 4000 : key === 'query' ? 200 : 512)
      || /[\x00-\x1f\x7f]/.test(value)) fail(`Invalid ${key}.`);
  }

  if (tool === 'knowledge_search' && args.query === undefined) fail('query is required.');
  if (tool === 'knowledge_neighbors' && args.entityId === undefined) fail('entityId is required.');
  if (tool === 'quota_status') {
    if (args.provider === undefined) fail('provider is required.');
    if (args.provider === 'meta') fail('Meta does not expose the dashboard quota contract.');
  }
  if (tool === 'provider_cli_update') {
    if (args.provider === undefined) fail('provider is required.');
    if (args.action === undefined) fail('action is required.');
  }
  if (tool === 'provider_cli_operation_status' || tool === 'provider_cli_update_cancel') {
    if (typeof args.operationId !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(args.operationId)) fail('Invalid operationId.');
  }
  if (tool === 'session_rename') {
    if (args.name === undefined) fail('name is required.');
    const identity = ['provider', 'slug', 'conversationId'];
    const supplied = identity.filter((key) => args[key] !== undefined);
    if (supplied.length > 0 && supplied.length < identity.length) fail('provider, slug, and conversationId must be supplied together.');
  }
  if (tool === 'session_pin') {
    for (const key of ['provider', 'slug', 'conversationId']) if (args[key] === undefined) fail(`${key} is required.`);
    if (typeof args.pinned !== 'boolean') fail('pinned is required.');
  }
  if (tool === 'project_rename') {
    for (const key of ['provider', 'slug', 'name']) if (args[key] === undefined) fail(`${key} is required.`);
  }
  const requiredSidebarFields: Record<string, string[]> = {
    folder_list: ['provider'], folder_create: ['provider', 'cwd'], folder_rename: ['provider', 'folderId', 'name'],
    folder_remove: ['provider', 'folderId'], session_move: ['provider', 'slug', 'conversationId', 'folderId'],
  };
  for (const key of requiredSidebarFields[tool] || []) if (args[key] === undefined) fail(`${key} is required.`);
  if (tool === 'font_size_set' && args.size === undefined) fail('size is required.');
  if (tool === 'voice_provider_set' && args.provider === undefined) fail('provider is required.');
  if (tool === 'project_tag_create') for (const key of ['name', 'color']) if (args[key] === undefined) fail(`${key} is required.`);
  if (tool === 'project_tag_update' || tool === 'project_tag_delete') if (args.tagId === undefined) fail('tagId is required.');
  if (tool === 'project_tag_update' && args.name === undefined && args.color === undefined) fail('name or color is required.');
  if (tool === 'project_tag_list' && (args.provider === undefined) !== (args.slug === undefined)) fail('provider and slug must be supplied together.');
  if (tool === 'project_appearance_set') {
    for (const key of ['provider', 'slug']) if (args[key] === undefined) fail(`${key} is required.`);
    if (args.color === undefined && args.tagId === undefined) fail('color or tagId is required (null clears).');
  }
  if (tool === 'session_draft_open' && args.cwd !== undefined && args.folderId !== undefined) fail('Choose cwd or folderId, not both.');
  if (tool === 'session_draft_open' && args.provider === undefined) fail('provider is required.');
  if (tool === 'tooling_inventory' && args.provider === undefined) fail('provider is required.');
  if (tool === 'council_run' && args.query === undefined) fail('query is required.');
  if (tool === 'council_run' && args.clientRequestId !== undefined && (typeof args.clientRequestId !== 'string' || args.clientRequestId.length < 8 || args.clientRequestId.length > 256)) fail('clientRequestId must be 8-256 characters.');
  if (tool === 'council_operation_status' || tool === 'council_cancel') {
    if (typeof args.operationId !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(args.operationId)) fail('Invalid operationId.');
  }
  if (args.from && args.to && String(args.from) > String(args.to)) fail('from must not be after to.');
  return { tool, args };
}

const BRAIN_FIELDS: Record<string, string[]> = {
  brain_list: ['offset', 'limit', 'query', 'category', 'builtIn'], brain_read: ['id'],
  brain_editor_read: ['id', 'revision', 'fileId', 'offset', 'limit'], brain_editor_save: ['id', 'revision', 'fileId', 'content'],
  brain_update: ['id', 'revision', 'name', 'summary', 'categories', 'domains', 'markdown'],
  brain_delete: ['id'], brain_duplicate: ['id', 'name', 'revision'], brain_avatar_get: ['id'],
  brain_avatar_set: ['id', 'mimeType', 'dataBase64'],
  brain_selection_get: ['provider', 'slug', 'conversationId', 'historyBefore', 'historyAfter', 'historyCursor', 'historyLimit'], brain_selection_set: ['provider', 'slug', 'conversationId', 'ref'],
  brain_preferences_get: [], brain_preferences_set: ['pinnedIds', 'view'], brain_youtube_scan: ['channelUrl'],
  brain_youtube_resolve: ['url'],
  brain_build_start: ['requestId', 'kind', 'name', 'categories', 'channelUrl', 'videoUrl', 'videoIds', 'sources'],
  brain_rebuild_start: ['id', 'requestId', 'revision', 'sourceIds'], brain_media_transcribe: ['requestId', 'filePath'],
  brain_build_status: ['jobId'], brain_build_cancel: ['jobId'],
};
const BRAIN_CATEGORIES = ['marketers', 'indie-hackers', 'ai-builders', 'operators', 'ceos', 'investors', 'thinkers', 'health'];
function validateBrainTool(body: Record<string, unknown>): { tool: string; args: CortexToolArguments } {
  const tool = String(body.tool);
  if (!Object.hasOwn(BRAIN_FIELDS, tool) || Object.keys(body).some((key) => !['tool', 'arguments'].includes(key)) || !isObject(body.arguments)) fail('A known Brain tool and arguments object are required.');
  const args = body.arguments as CortexToolArguments;
  if (Object.keys(args).some((key) => !BRAIN_FIELDS[tool].includes(key))) fail('Unexpected Brain argument.');
  const text = (value: unknown, max: number, min = 1) => typeof value === 'string' && value.trim().length >= min && value.length <= max && !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value);
  const id = (value: unknown) => typeof value === 'string' && /^[a-z0-9][a-z0-9-]{0,79}$/.test(value);
  const arr = (value: unknown, max: number, check: (v: unknown) => boolean, min = 0) => Array.isArray(value) && value.length >= min && value.length <= max && value.every(check);
  for (const [key, value] of Object.entries(args)) {
    let valid = false;
    if (key === 'id') valid = id(value);
    else if (key === 'revision') valid = Number.isSafeInteger(value) && Number(value) > 0;
    else if (key === 'offset') valid = Number.isSafeInteger(value) && Number(value) >= 0 && Number(value) <= (tool === 'brain_editor_read' ? 2 * 1024 * 1024 : 1000000);
    else if (key === 'limit') valid = Number.isSafeInteger(value) && Number(value) >= 1 && Number(value) <= (tool === 'brain_editor_read' ? 16384 : 100);
    else if (key === 'historyLimit') valid = Number.isSafeInteger(value) && Number(value) >= 1 && Number(value) <= 100;
    else if (key === 'historyBefore' || key === 'historyAfter') valid = Number.isSafeInteger(value) && Number(value) >= 0;
    else if (key === 'historyCursor') valid = text(value, 512) && /^[A-Za-z0-9_.:-]+$/.test(String(value));
    else if (key === 'builtIn') valid = typeof value === 'boolean';
    else if (key === 'fileId') valid = typeof value === 'string' && /^(?:perspective\.md|manifest\.json|sources\.json|reference\.md|transcript:(?:0|[1-9]\d{0,2}))$/.test(value);
    else if (key === 'content') valid = typeof value === 'string' && value.length <= 131072 && !value.includes('\0');
    else if (key === 'sourceIds') valid = arr(value, 20, v => text(v, 512) && !/[\x00-\x1f\x7f]/.test(String(v)), 1) && new Set(value as string[]).size === (value as string[]).length;
    else if (key === 'categories') valid = arr(value, 8, (v) => BRAIN_CATEGORIES.includes(String(v)), 1);
    else if (key === 'category') valid = BRAIN_CATEGORIES.includes(String(value));
    else if (key === 'domains') valid = arr(value, 20, (v) => text(v, 200));
    else if (key === 'pinnedIds') valid = arr(value, 100, id) && new Set(value as string[]).size === (value as string[]).length;
    else if (key === 'view') valid = value === 'list' || value === 'categories';
    else if (key === 'kind') valid = value === 'youtube' || value === 'youtube-video' || value === 'manual';
    else if (key === 'url') valid = text(value, 2048) && !/[\x00-\x1f\x7f]/.test(String(value));
    else if (key === 'videoUrl') {
      valid = text(value, 2048) && !/[\x00-\x1f\x7f]/.test(String(value));
      if (valid) { try { normalizeYoutubeVideoUrl(value as string); } catch { valid = false; } }
    }
    else if (key === 'provider') valid = ['claude', 'codex', 'meta', 'local', 'antigravity', 'grok', 'kimi'].includes(String(value));
    else if (key === 'ref') valid = value === null || isObject(value) && Object.keys(value).every((field) => ['id', 'revision'].includes(field)) && id(value.id) && Number.isSafeInteger(value.revision) && Number(value.revision) > 0;
    else if (key === 'mimeType') valid = ['image/jpeg', 'image/png', 'image/webp'].includes(String(value));
    else if (key === 'dataBase64') valid = text(value, 1398104) && /^[A-Za-z0-9+/]+={0,2}$/.test(String(value)) && String(value).length % 4 === 0;
    else if (key === 'requestId') valid = typeof value === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(value);
    else if (key === 'videoIds') valid = arr(value, 20, (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{11}$/.test(v), 1) && new Set(value as string[]).size === (value as string[]).length;
    else if (key === 'sources') valid = arr(value, 20, (v) => isObject(v) && Object.keys(v).every((field) => ['title', 'transcript'].includes(field)) && text(v.title, 300) && text(v.transcript, 131072, 200), 1);
    else valid = text(value, key === 'name' ? 100 : key === 'summary' ? 500 : key === 'markdown' ? 32768 : key === 'channelUrl' ? 2048 : key === 'filePath' ? 4096 : key === 'query' ? 200 : key === 'requestId' ? 100 : 512);
    if (!valid) fail(`Invalid ${key}.`);
  }
  let required: string[] = [];
  if (['brain_read', 'brain_editor_read', 'brain_editor_save', 'brain_update', 'brain_delete', 'brain_duplicate', 'brain_avatar_get', 'brain_avatar_set', 'brain_rebuild_start'].includes(tool)) required.push('id');
  if (tool === 'brain_editor_save') required.push('revision', 'fileId', 'content');
  if (tool === 'brain_editor_read' && (args.offset !== undefined || args.limit !== undefined) && args.fileId === undefined) fail('fileId is required for content pagination.');
  if (tool === 'brain_update') {
    required.push('revision');
    if (!['name', 'summary', 'categories', 'domains', 'markdown'].some((key) => args[key] !== undefined)) fail('At least one update field is required.');
  }
  if (tool === 'brain_avatar_set') required.push('mimeType', 'dataBase64');
  if (tool.startsWith('brain_selection_')) required.push('provider', 'slug', 'conversationId');
  if (tool === 'brain_selection_set') required.push('ref');
  if (tool === 'brain_youtube_scan') required.push('channelUrl');
  if (tool === 'brain_youtube_resolve') required.push('url');
  if (tool === 'brain_preferences_set' && args.pinnedIds === undefined && args.view === undefined) fail('pinnedIds or view is required.');
  if (tool === 'brain_build_start') {
    required.push('requestId', 'kind', 'categories');
    if (args.kind === 'youtube') { required.push('channelUrl', 'videoIds'); if (args.sources !== undefined || args.videoUrl !== undefined) fail('Channel builds do not accept manual sources or videoUrl.'); }
    if (args.kind === 'youtube-video') {
      required.push('videoUrl', 'videoIds');
      if (args.channelUrl !== undefined || args.sources !== undefined) fail('Video builds do not accept channelUrl or manual sources.');
      if (typeof args.videoUrl === 'string' && Array.isArray(args.videoIds)) {
        const seedId = new URL(normalizeYoutubeVideoUrl(args.videoUrl)).searchParams.get('v');
        if (!args.videoIds.includes(seedId)) fail('videoIds must include the supplied video.');
      }
    }
    if (args.kind === 'manual') { required.push('sources'); if (args.channelUrl !== undefined || args.videoUrl !== undefined || args.videoIds !== undefined) fail('Manual builds do not accept YouTube inputs.'); }
  }
  if (tool === 'brain_rebuild_start') required.push('requestId');
  if (tool === 'brain_media_transcribe') required.push('requestId', 'filePath');
  if (tool === 'brain_build_cancel') required.push('jobId');
  for (const key of required) if (args[key] === undefined) fail(`${key} is required.`);
  return { tool, args };
}

const STORAGE_FIELDS: Record<string, readonly string[]> = {
  storage_usage: ['refresh'],
  storage_models_list: [],
  storage_session_cleanup_preview: ['provider', 'olderThanDays'],
  storage_session_cleanup_run: ['provider', 'token'],
  storage_model_delete: ['key', 'force'],
};

/** Storage tools take ids and tokens only: never a path. */
function validateStorageTool(body: Record<string, unknown>): { tool: string; args: CortexToolArguments } {
  const tool = String(body.tool);
  if (!Object.hasOwn(STORAGE_FIELDS, tool) || Object.keys(body).some((key) => !['tool', 'arguments'].includes(key)) || !isObject(body.arguments)) fail('A known storage tool and arguments object are required.');
  const args = body.arguments as CortexToolArguments;
  if (Object.keys(args).some((key) => !STORAGE_FIELDS[tool].includes(key))) fail('Unexpected storage argument.');
  for (const [key, value] of Object.entries(args)) {
    if (value === undefined) continue;
    let valid = false;
    if (key === 'refresh' || key === 'force') valid = typeof value === 'boolean';
    else if (key === 'provider') valid = isCleanupProvider(value);
    else if (key === 'olderThanDays') valid = value === 30 || value === 60 || value === 90;
    else if (key === 'token') valid = typeof value === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(value);
    else if (key === 'key') valid = typeof value === 'string' && value.length <= 300 && /^(hf|ollama|whisper-pt|gguf|ggml):[A-Za-z0-9._:/@+-]+$/.test(value) && !value.includes('..');
    if (!valid) fail(`Invalid ${key}.`);
  }
  if (tool === 'storage_session_cleanup_preview' && (args.provider === undefined || args.olderThanDays === undefined)) fail('provider and olderThanDays are required.');
  if (tool === 'storage_session_cleanup_run' && (args.provider === undefined || args.token === undefined)) fail('provider and token are required.');
  if (tool === 'storage_model_delete' && args.key === undefined) fail('key is required.');
  return { tool, args };
}
