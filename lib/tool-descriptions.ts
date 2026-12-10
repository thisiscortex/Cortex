/**
 * One-line, plain-language descriptions of tool calls, for every provider.
 *
 * Two sources, in order:
 *  1. a description the provider already sent (`description`, `toolSummary`, ...),
 *     shown as written;
 *  2. an exact template for a tool we recognise, returned as a translation key
 *     plus values (`toolDescriptions` in messages/*.json), so the card reads in
 *     the user's language: "Read lib/paths.ts", "Lire lib/paths.ts".
 *
 * There is deliberately no guessing tier. A tool that matches neither returns
 * `null` and the caller keeps rendering it as it always did. Templates match an
 * exact tool name and require the input key they read to be a non-empty string,
 * so an unknown MCP tool can never be mislabelled by a substring of its name.
 * Shell commands get their meaning from `lib/tool-command-meanings.ts`.
 *
 * See plans/tool-call-descriptions/README.md for the survey behind the rules.
 */
import en from '../messages/en.json';
import {
  clip, commandDescription, hostAndPath, shortPath,
  type DescriptionValue, type ToolDescriptionKey,
} from './tool-command-meanings';

export { firstCommand, shortPath } from './tool-command-meanings';
export type { ToolDescriptionKey } from './tool-command-meanings';

/** Provider text (shown verbatim) or a translation key with values. */
export type ToolDescription = { text: string } | ToolDescriptionKey;
/** Formats one `toolDescriptions` message; next-intl's `t` in the app. */
export type ToolDescriptionTranslate = (key: string, values: Record<string, string | number>) => string;

type Input = Record<string, unknown>;
type Template = (input: Input, raw: unknown) => ToolDescriptionKey | null;

const PROVIDER_DESCRIPTION_KEYS = ['description', 'title', 'toolSummary', 'reason', 'summary', 'justification', 'action_summary'] as const;
// Prompt-sized text is task body, not a description of the call.
const MAX_PROVIDER_DESCRIPTION = 160;
const MAX_DESCRIPTION = 90;
// `description` on these is the task body or a document, not a call summary.
const NO_PROVIDER_DESCRIPTION = new Set(['taskupdate']);

export function normalizeToolInputObject(input: unknown): Input {
  if (!input) return {};
  if (typeof input === 'string') {
    try {
      const parsed: unknown = JSON.parse(input);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Input : {};
    } catch {
      return {};
    }
  }
  return typeof input === 'object' && !Array.isArray(input) ? input as Input : {};
}

function text(input: Input, keys: readonly string[]): string {
  for (const key of keys) {
    const value = input[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function normalizeName(name: string): string {
  return name.trim().toLowerCase();
}

const d = (key: string, values?: Record<string, DescriptionValue>): ToolDescriptionKey => (values ? { key, values } : { key });

/** A description the provider sent with the call, or ''. */
export function providerToolDescription(name: string, input: unknown): string {
  const lowerName = normalizeName(name);
  const values = normalizeToolInputObject(input);
  for (const key of PROVIDER_DESCRIPTION_KEYS) {
    if (key === 'description' && NO_PROVIDER_DESCRIPTION.has(lowerName)) continue;
    const candidate = values[key];
    if (typeof candidate !== 'string') continue;
    const value = clip(candidate, MAX_PROVIDER_DESCRIPTION + 1);
    if (!value || value.length > MAX_PROVIDER_DESCRIPTION || normalizeName(value) === lowerName) continue;
    return clip(value, MAX_DESCRIPTION);
  }
  return '';
}

function patchTargets(input: Input, raw: unknown): string[] {
  const body = typeof raw === 'string' && !raw.trim().startsWith('{')
    ? raw
    : text(input, ['patch', 'input', 'changes']);
  const files: string[] = [];
  for (const line of body.split(/\r?\n/)) {
    const match = line.match(/^\*\*\* (Add|Update|Delete) File: (.+)$/);
    if (match) files.push(match[2].trim());
  }
  const changes = input.changes;
  if (changes && typeof changes === 'object' && !Array.isArray(changes)) files.push(...Object.keys(changes as Input));
  return Array.from(new Set(files));
}

const READ_PATH = ['file_path', 'target_file', 'AbsolutePath', 'Path', 'path'] as const;

function readTemplate(keys: readonly string[], lines: boolean): Template {
  return (input) => {
    const file = text(input, keys);
    if (!file) return null;
    const offset = typeof input.offset === 'number' ? input.offset : null;
    const limit = typeof input.limit === 'number' ? input.limit : null;
    if (lines && offset !== null && limit !== null && Number.isInteger(offset) && Number.isInteger(limit) && offset >= 0 && limit > 0) {
      return d('readFileLines', { file: shortPath(file), from: offset + 1, to: offset + limit });
    }
    return d('readFile', { file: shortPath(file) });
  };
}

function fileTemplate(key: string, keys: readonly string[]): Template {
  return (input) => {
    const file = text(input, keys);
    return file ? d(key, { file: shortPath(file) }) : null;
  };
}

function patchDescription(input: Input, raw: unknown): ToolDescriptionKey | null {
  const files = patchTargets(input, raw);
  if (!files.length) return null;
  if (files.length === 1) {
    const body = typeof raw === 'string' ? raw : text(input, ['patch', 'input', 'changes']);
    const operation = body.match(/^\*\*\* (Add|Update|Delete) File:/m)?.[1];
    const change = input.changes && typeof input.changes === 'object' ? (input.changes as Input)[files[0]] : undefined;
    const changeType = change && typeof change === 'object' ? (change as Input).type : undefined;
    const key = operation === 'Add' || changeType === 'add' ? 'createFile'
      : operation === 'Delete' || changeType === 'delete' ? 'deletePath' : 'editFile';
    return d(key, key === 'deletePath' ? { target: shortPath(files[0]) } : { file: shortPath(files[0]) });
  }
  const pair = d('editTwoFiles', { first: shortPath(files[0]), second: shortPath(files[1]) });
  return files.length > 2 ? d('withMore', { description: pair, count: files.length - 2 }) : pair;
}

const shell = (keys: readonly string[]): Template => (input) => commandDescription(text(input, keys));

function webSearch(query: string): ToolDescriptionKey | null {
  return query ? d('webSearch', { query: clip(query, 60) }) : null;
}

function search(queryKeys: readonly string[], dirKeys: readonly string[]): Template {
  return (input) => {
    const query = text(input, queryKeys);
    const dir = text(input, dirKeys);
    if (!query) return null;
    return dir ? d('searchCodeIn', { query: clip(query, 40), target: shortPath(dir) }) : d('searchCode', { query: clip(query, 40) });
  };
}

function folder(keys: readonly string[]): Template {
  return (input) => {
    const dir = text(input, keys);
    return dir ? d('listFilesIn', { target: shortPath(dir) }) : null;
  };
}

function page(input: Input): ToolDescriptionKey | null {
  const host = hostAndPath(text(input, ['url']));
  return host ? d('fetchUrl', { host }) : null;
}

const TEMPLATES: Record<string, Template> = {
  read: readTemplate(READ_PATH, true),
  read_file: readTemplate(READ_PATH, true),
  view_file: readTemplate(READ_PATH, false),
  edit: fileTemplate('editFile', ['file_path']),
  multiedit: fileTemplate('editFile', ['file_path']),
  notebookedit: fileTemplate('editFile', ['notebook_path']),
  write: fileTemplate('writeFile', ['file_path', 'path']),
  apply_patch: patchDescription,
  monitor: shell(['command']),
  bash: shell(['command']),
  exec_command: shell(['command', 'cmd']),
  run_terminal_command: shell(['command']),
  run_command: shell(['CommandLine']),
  grep: search(['pattern'], ['path']),
  grep_search: search(['Query'], ['SearchPath']),
  glob: (input) => {
    const pattern = text(input, ['pattern']);
    return pattern ? d('findFilesNamed', { pattern: clip(pattern, 60) }) : null;
  },
  list_dir: folder(['target_directory', 'DirectoryPath', 'path']),
  ls: folder(['path']),
  websearch: (input) => webSearch(text(input, ['query'])),
  web_search: (input) => webSearch(text(input, ['query'])),
  search_tool: (input) => webSearch(text(input, ['query'])),
  search_web: (input) => webSearch(text(input, ['query'])),
  fetch: page,
  webfetch: page,
  view_image: fileTemplate('viewImage', ['path']),
  skill: (input) => {
    const skill = text(input, ['skill']);
    return skill ? d('useSkill', { skill: clip(skill, 60) }) : null;
  },
  toolsearch: (input) => {
    const query = text(input, ['query']);
    return query ? d('lookUpToolsFor', { query: clip(query, 60) }) : null;
  },
};

/**
 * Reads the JavaScript string literal whose opening quote is at `index`.
 * Template literals are read verbatim; `${...}` is not evaluated.
 */
function readStringLiteral(source: string, index: number): string | null {
  const quote = source[index];
  if (quote !== '"' && quote !== "'" && quote !== '`') return null;
  let out = '';
  for (let i = index + 1; i < source.length; i += 1) {
    const char = source[i];
    if (char === quote) return out;
    if (char !== '\\') { out += char; continue; }
    const next = source[i + 1];
    i += 1;
    if (next === undefined) return null;
    if (next === 'u' && /^[0-9a-fA-F]{4}$/.test(source.slice(i + 1, i + 5))) {
      out += String.fromCharCode(parseInt(source.slice(i + 1, i + 5), 16));
      i += 4;
    } else {
      out += ({ n: '\n', t: '\t', r: '\r' } as Record<string, string>)[next] ?? next;
    }
  }
  return null;
}

/** The string value of `key: "..."` (key optionally quoted) inside one call's arguments. */
function stringProperty(args: string, key: string): string | null {
  const match = new RegExp(`(?:^|[{,\\s])["']?${key}["']?\\s*:\\s*`).exec(args);
  return match ? readStringLiteral(args, match.index + match[0].length) : null;
}

const EXEC_TOOL_CALL = /\btools\.([A-Za-z0-9_]+)\s*\(/g;
// Waiting on a running process says least about what the script did.
const WAIT_OUTPUT = 'waitOutput';

function execToolCall(name: string, args: string, script: string): ToolDescriptionKey | null {
  if (name === 'exec_command') {
    const command = stringProperty(args, 'cmd') ?? stringProperty(args, 'command');
    return command ? commandDescription(command) : null;
  }
  if (name === 'write_stdin') {
    const chars = stringProperty(args, 'chars');
    return chars === null ? null : d(chars ? 'sendInput' : WAIT_OUTPUT);
  }
  if (name === 'apply_patch') {
    // The patch is often built first (`const patch = "*** Begin Patch..."`), so
    // read the file headers from the whole script, not just the call.
    const literal = readStringLiteral(args, args.search(/\S/));
    const headers = [...script.matchAll(/\*\*\* (Add|Update|Delete) File: ([^\\\n"'`]+)/g)]
      .map((match) => `*** ${match[1]} File: ${match[2].trim()}`).join('\n');
    const patch = literal || headers;
    return patch ? patchDescription({}, patch) : null;
  }
  if (name === 'web__run') return webSearch(stringProperty(args, 'q') || '');
  if (name === 'image_gen__imagegen') return d('generateImage');
  if (name === 'view_image') {
    const file = stringProperty(args, 'path');
    return file ? d('viewImage', { file: shortPath(file) }) : null;
  }
  // An MCP tool keeps its exact server and tool names; nothing is humanized.
  const mcp = /^mcp__(.+?)__(.+)$/.exec(name);
  return mcp ? d('mcpTool', { server: mcp[1], tool: mcp[2] }) : null;
}

/**
 * Codex code mode: the `exec` tool's input is a script calling
 * `tools.<name>({...})`. Describes the first recognised call, with a count of
 * the others. A script with no recognised call returns null (rendered as before).
 */
function codexExecDescription(raw: unknown): ToolDescriptionKey | null {
  if (typeof raw !== 'string') return null;
  const calls = [...raw.matchAll(EXEC_TOOL_CALL)];
  // A script that only filters the tool catalog is a tool lookup.
  if (!calls.length) return /\bALL_TOOLS\b/.test(raw) ? d('lookUpTools') : null;
  const described: ToolDescriptionKey[] = [];
  calls.forEach((call, i) => {
    const start = (call.index ?? 0) + call[0].length;
    const end = calls[i + 1]?.index ?? raw.length;
    const description = execToolCall(call[1], raw.slice(start, end), raw);
    if (description) described.push(description);
  });
  if (!described.length) return null;
  const first = described.find((item) => item.key !== WAIT_OUTPUT) || described[0];
  return described.length > 1 ? d('withMore', { description: first, count: described.length - 1 }) : first;
}

const BATCH_TOOLS = new Set([
  'computer_batch', 'mcp__computer-use__computer_batch',
  'app_batch', 'mcp__computer-use__app_batch',
  'mcp__claude_browser__browser_batch', 'mcp__claude-in-chrome__browser_batch',
]);

/** `3 steps: click, type, take a screenshot`, from each step's own `action` or `name`. */
function batchDescription(name: string, input: Input): ToolDescriptionKey | null {
  if (!BATCH_TOOLS.has(normalizeName(name)) || !Array.isArray(input.actions) || !input.actions.length) return null;
  const steps: ToolDescriptionKey[] = [];
  for (const step of input.actions) {
    if (!step || typeof step !== 'object') return null;
    const verb = text(step as Input, ['action', 'name']);
    if (!verb) return null;
    steps.push(stepVerb(verb));
  }
  return d(steps.length === 1 ? 'batchOne' : 'batch', {
    count: steps.length,
    steps: steps.slice(0, 3),
    more: steps.length > 3 ? d('moreCount', { count: steps.length - 3 }) : '',
  });
}

const STEP_KEYS: Record<string, string> = {
  screenshot: 'screenshot', zoom: 'zoom', left_click: 'click', click: 'click', double_click: 'doubleClick',
  triple_click: 'tripleClick', right_click: 'rightClick', left_click_drag: 'drag', hover: 'movePointer',
  mouse_move: 'movePointer', type: 'typeText', key: 'pressKeys', scroll: 'scroll', scroll_to: 'scroll', wait: 'waitPlain',
  navigate: 'openPage', find: 'findOnPagePlain', form_input: 'fillForm', read_page: 'readPage', get_page_text: 'readPage',
  javascript_tool: 'runPageScript',
};

/** A batch step's verb, translated when known and shown as sent otherwise. */
function stepVerb(verb: string): ToolDescriptionKey {
  const key = STEP_KEYS[verb];
  return key ? d(key) : d('stepName', { name: verb.replaceAll('_', ' ') });
}

/** One computer or browser pointer/keyboard step, from its own `action`. */
function computerAction(input: Input): ToolDescriptionKey | null {
  const action = text(input, ['action']);
  const typed = text(input, ['text']);
  const seconds = typeof input.duration === 'number' && input.duration >= 0 ? input.duration : null;
  switch (action) {
    case 'type': return typed ? d('typeTextValue', { text: clip(typed, 20) }) : null;
    case 'key': return typed ? d('pressKey', { key: clip(typed, 30) }) : null;
    case 'scroll': case 'scroll_to': {
      const direction = text(input, ['scroll_direction']);
      return ['up', 'down', 'left', 'right'].includes(direction) ? d(`scroll${direction[0].toUpperCase()}${direction.slice(1)}`) : d('scroll');
    }
    case 'wait': return seconds !== null ? d('waitSeconds', { seconds }) : null;
    default: return STEP_KEYS[action] && action !== 'wait' ? d(STEP_KEYS[action]) : null;
  }
}

function fileBase(value: unknown): string {
  return typeof value === 'string' && value.trim() ? shortPath(value.trim()) : '';
}

const fixed = (key: string): Template => () => d(key);
const BROWSERS = ['mcp__claude_browser__', 'mcp__claude-in-chrome__'];
const forBrowsers = (tool: string, template: Template): Record<string, Template> =>
  Object.fromEntries(BROWSERS.map((prefix) => [`${prefix}${tool}`, template]));
const withApp = (key: string): Template => (input) => {
  const app = text(input, ['app']);
  return app ? d(key, { app: clip(app, 40) }) : null;
};
const withTarget = (key: string): Template => (input) => {
  const target = text(input, ['target']);
  return target ? d(key, { target: clip(target, 40) }) : null;
};

/** Exact names of the Claude desktop / Claude Code / Codex harness tools that carry no description. */
const CLIENT_TEMPLATES: Record<string, Template> = {
  mcp_list: fixed('mcpList'),
  'mcp__cortex__mcp_list': fixed('mcpList'),
  mcp_add: (input) => {
    const name = text(input, ['name']);
    return name ? d('mcpAdd', { name: clip(name, 50) }) : null;
  },
  'mcp__cortex__mcp_add': (input) => {
    const name = text(input, ['name']);
    return name ? d('mcpAdd', { name: clip(name, 50) }) : null;
  },
  mcp_remove: (input) => {
    const name = text(input, ['name']);
    return name ? d('mcpRemove', { name: clip(name, 50) }) : null;
  },
  'mcp__cortex__mcp_remove': (input) => {
    const name = text(input, ['name']);
    return name ? d('mcpRemove', { name: clip(name, 50) }) : null;
  },
  mcp_confirm: fixed('mcpConfirm'),
  'mcp__cortex__mcp_confirm': fixed('mcpConfirm'),
  mcp_cancel: fixed('mcpCancel'),
  'mcp__cortex__mcp_cancel': fixed('mcpCancel'),
  'mcp__computer-use__screenshot': fixed('screenshot'),
  'mcp__computer-use__app_screenshot': fixed('screenshot'),
  'mcp__computer-use__zoom': fixed('zoom'),
  'mcp__computer-use__app_zoom': fixed('zoom'),
  'mcp__computer-use__wait': (input) => computerAction({ ...input, action: 'wait' }),
  'mcp__computer-use__left_click': fixed('click'),
  'mcp__computer-use__double_click': fixed('doubleClick'),
  'mcp__computer-use__right_click': fixed('rightClick'),
  'mcp__computer-use__type': (input) => computerAction({ ...input, action: 'type' }),
  'mcp__computer-use__key': (input) => computerAction({ ...input, action: 'key' }),
  'mcp__computer-use__scroll': (input) => computerAction({ ...input, action: 'scroll' }),
  'mcp__computer-use__write_clipboard': fixed('copyClipboard'),
  'mcp__computer-use__open_application': (input) => {
    const app = text(input, ['app']);
    return app ? d('openItem', { target: clip(app, 40) }) : null;
  },
  'mcp__computer-use__app_list_windows': withApp('listWindows'),
  'mcp__computer-use__app_menu': withApp('openMenu'),
  'mcp__computer-use__app_ax_find': (input) => {
    const title = text(input, ['title_contains']);
    return title ? d('findInApp', { title: clip(title, 40) }) : null;
  },
  ...forBrowsers('computer', computerAction),
  ...forBrowsers('navigate', page),
  ...forBrowsers('javascript_tool', fixed('runPageScript')),
  ...forBrowsers('read_page', fixed('readPage')),
  ...forBrowsers('get_page_text', fixed('readPage')),
  ...forBrowsers('find', (input) => {
    const query = text(input, ['query']);
    return query ? d('findOnPage', { query: clip(query, 60) }) : null;
  }),
  ...forBrowsers('tabs_create', fixed('newTab')),
  ...forBrowsers('tabs_select', fixed('switchTab')),
  ...forBrowsers('tabs_close', fixed('closeTab')),
  ...forBrowsers('tabs_context', fixed('listTabs')),
  ...forBrowsers('read_console_messages', fixed('readConsole')),
  ...forBrowsers('read_network_requests', fixed('readNetwork')),
  ...forBrowsers('resize_window', (input) => {
    const preset = text(input, ['preset']);
    return preset ? d('resizeWindowTo', { preset }) : d('resizeWindow');
  }),
  'mcp__claude_browser__preview_start': (input) => {
    const name = text(input, ['name']);
    return name ? d('startPreview', { name: clip(name, 40) }) : page(input);
  },
  'mcp__claude_browser__preview_stop': fixed('stopPreview'),
  // The recap is shown in its own box; the card only names the step.
  'mcp__ccd_turn__wrap_up': fixed('wrapUp'),
  'mcp__ccd_turn__update_plan': (input) => (Array.isArray(input.items) ? d('updatePlanSteps', { count: input.items.length }) : d('updatePlan')),
  'mcp__claude_code_ios_simulator__control': (input) => {
    const action = text(input, ['action']);
    return action ? d('simulator', { action: action.replaceAll('_', ' ') }) : null;
  },
  artifact: (input) => {
    const action = text(input, ['action']) || 'publish';
    if (action !== 'publish') return d('artifactAction', { action });
    const name = text(input, ['title']) || fileBase(input.file_path);
    return name ? d('publishPage', { name: clip(name, 60) }) : d('publishPagePlain');
  },
  senduserfile: (input) => {
    const files = Array.isArray(input.files) ? input.files.filter((file): file is string => typeof file === 'string' && !!file.trim()) : [];
    if (!files.length) return null;
    const first = d('sendFile', { file: fileBase(files[0]) });
    return files.length > 1 ? d('withMore', { description: first, count: files.length - 1 }) : first;
  },
  askuserquestion: (input) => {
    const first = Array.isArray(input.questions) ? input.questions[0] : null;
    const question = first && typeof first === 'object' ? text(first as Input, ['question']) : '';
    return question ? d('askUser', { question: clip(question, 70) }) : null;
  },
  taskcreate: (input) => {
    const subject = text(input, ['subject']);
    return subject ? d('addTask', { subject: clip(subject, 70) }) : null;
  },
  taskupdate: (input) => {
    const id = text(input, ['taskId']);
    const status = text(input, ['status']);
    const statusKey = ({ pending: 'statusPending', in_progress: 'statusInProgress', completed: 'statusCompleted', deleted: 'statusDeleted' } as Record<string, string>)[status];
    return id && statusKey ? d('updateTask', { id, status: d(statusKey) }) : null;
  },
  taskstop: fixed('stopTask'),
  exitplanmode: fixed('presentPlan'),
  // Codex harness tools (survey: spawn_agent, wait_agent, send_message, ...).
  sleep: (input) => (typeof input.duration_ms === 'number' && input.duration_ms >= 0 ? d('waitSeconds', { seconds: Math.round(input.duration_ms / 100) / 10 }) : null),
  wait: (input) => (input.cell_id !== undefined ? d(WAIT_OUTPUT) : null),
  wait_agent: fixed('waitAgents'),
  list_agents: fixed('listAgents'),
  spawn_agent: (input) => {
    const task = text(input, ['task_name']);
    return task ? d('delegate', { task: clip(task.replaceAll('_', ' '), 70) }) : null;
  },
  send_message: withTarget('messageAgent'),
  followup_task: withTarget('followUpAgent'),
  interrupt_agent: withTarget('interruptAgent'),
};

/** An exact template for a recognised tool, or `null` when nothing matches. */
export function templatedToolDescription(name: string, input: unknown): ToolDescriptionKey | null {
  const normalized = normalizeToolInputObject(input);
  const key = normalizeName(name);
  const template = Object.hasOwn(TEMPLATES, key) ? TEMPLATES[key]
    : Object.hasOwn(CLIENT_TEMPLATES, key) ? CLIENT_TEMPLATES[key] : undefined;
  if (template) return template(normalized, input);
  if (key === 'exec') return codexExecDescription(input);
  return batchDescription(name, normalized);
}

/**
 * Provider description if the call carried one, else an exact template, else
 * `null` (render the call as before).
 */
export function describeToolUse(tool: { name: string; input: unknown }): ToolDescription | null {
  const provided = providerToolDescription(tool.name, tool.input);
  return provided ? { text: provided } : templatedToolDescription(tool.name, tool.input);
}

const ENGLISH = en.toolDescriptions as Record<string, string>;

/** English formatting, for code without a translator (tests, dedupe keys). */
export const englishToolDescription: ToolDescriptionTranslate = (key, values) => {
  const template = ENGLISH[key];
  if (typeof template !== 'string') return key;
  return template.replace(/\{(\w+)\}/g, (_, name: string) => (name in values ? String(values[name]) : ''));
};

function formatValue(value: DescriptionValue, translate: ToolDescriptionTranslate): string | number {
  if (Array.isArray(value)) return value.map((item) => formatKey(item, translate)).join(', ');
  return typeof value === 'object' ? formatKey(value, translate) : value;
}

function formatKey(description: ToolDescriptionKey, translate: ToolDescriptionTranslate): string {
  const values: Record<string, string | number> = {};
  for (const [name, value] of Object.entries(description.values || {})) values[name] = formatValue(value, translate);
  // Shorten the main description, never the "(+N more)" count after it.
  if (description.key === 'withMore' && typeof values.description === 'string') {
    values.description = clip(values.description, MAX_DESCRIPTION - 14);
  }
  return translate(description.key, values);
}

/** The description as one line in the translator's language (max 90 chars). */
export function formatToolDescription(description: ToolDescription, translate: ToolDescriptionTranslate = englishToolDescription): string {
  if ('text' in description) return description.text;
  return clip(formatKey(description, translate), MAX_DESCRIPTION);
}

/**
 * False when the line only restates an unrecognised shell command
 * ("Run command: frobnicate"); the card then keeps its generic title and the
 * raw command, as for a tool with no description.
 */
export function isRecognizedToolDescription(description: ToolDescription): boolean {
  if ('text' in description) return true;
  if (description.key === 'runCommand') return false;
  const inner = description.key === 'withMore' ? description.values?.description : undefined;
  return inner && typeof inner === 'object' && !Array.isArray(inner) ? isRecognizedToolDescription(inner) : true;
}

/** Convenience: describe and format in one call, or `null`. */
export function describeToolUseText(tool: { name: string; input: unknown }, translate?: ToolDescriptionTranslate): string | null {
  const description = describeToolUse(tool);
  return description ? formatToolDescription(description, translate) : null;
}
