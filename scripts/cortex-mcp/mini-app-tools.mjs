const object = (properties, required = []) => ({ type: 'object', additionalProperties: false, properties, required });
const key = { type: 'string', maxLength: 128, description: 'Exact key returned by mini_app_list (gen:… or app:…).' };
const release = {
  kind: { type: 'string', enum: ['patch', 'minor', 'major'] },
  signed: { type: 'boolean', description: 'Developer ID signing and notarization. Default false.' },
  macArch: { type: 'string', enum: ['both', 'arm64', 'x64'], description: 'Default both. One architecture only when the user asks.' },
  buildWindows: { type: 'boolean', description: 'Also build a Windows installer on GitHub Actions (uses the user’s minutes). Only when asked.' },
};
const read = { readOnlyHint: true, destructiveHint: false, openWorldHint: true };
const write = { readOnlyHint: false, destructiveHint: false, openWorldHint: true };

export const MINI_APP_TOOLS = [
  {
    name: 'mini_app_list',
    description: 'Cortex mini apps (apps made in a chat or added with “Install as app”): key, name, folder, entry, whether installed, plus Cortex Builder, GitHub and Builder Pass state. Start here for any request about the user’s mini apps. Use these mini_app_* tools for every mini app action; never drive Builder or install apps with shell, git, gh or computer control.',
    inputSchema: object({}),
    annotations: read,
  },
  {
    name: 'mini_app_get',
    description: 'One mini app and its release: GitHub repository, last synced commit, and the current or last release job (state, phase, assets, error, log tail). Poll this while a release runs.',
    inputSchema: object({ key }, ['key']),
    annotations: read,
  },
  {
    name: 'mini_app_create',
    description: 'Start a new mini app in its own folder under Documents/Cortex Mini Apps (needs Cortex Builder). Returns the folder and a brief; then write the app there yourself.',
    inputSchema: object({ template: { type: 'string', enum: ['blank', 'assistant', 'dashboard', 'utility'] }, idea: { type: 'string', maxLength: 2000 } }, ['template', 'idea']),
    annotations: write,
  },
  {
    name: 'mini_app_add',
    description: 'Add a folder that already holds an app (index.html or cortex-miniapp.json) to Cortex Builder so it can be synced and released. Changes nothing in the folder.',
    inputSchema: object({ path: { type: 'string', maxLength: 1024, description: 'Absolute folder path.' } }, ['path']),
    annotations: write,
  },
  {
    name: 'mini_app_repositories',
    description: 'Without fullName: list the GitHub repositories a mini app can be pushed to. With key and fullName: choose that repository, or fullName "new" for a new private one made at the first sync.',
    inputSchema: object({ key, fullName: { type: 'string', maxLength: 200 } }),
    annotations: write,
  },
  {
    name: 'mini_app_check',
    description: 'Run the release checks of a mini app without publishing, and read the next version (candidate).',
    inputSchema: object({ key, ...release }, ['key']),
    annotations: read,
  },
  {
    name: 'mini_app_release',
    description: 'Release actions. sync: add Builder’s packaging files, commit and push the app to GitHub (overwriteRemote only after the user agreed to replace GitHub’s commits). publish: build and publish a GitHub release of the synced commit (needs an active Builder Pass). retry_windows: rebuild the Windows installer. stop: stop the running release. sync, publish and retry_windows show an approval card in this chat and return an operationId; the card is the user’s confirmation, so call this once and do not ask again in text. If sync reports the app needs changes (for example its AI only works inside Cortex), fix the code as the error says and sync again.',
    inputSchema: object({ action: { type: 'string', enum: ['sync', 'publish', 'stop', 'retry_windows'] }, key, overwriteRemote: { type: 'boolean' }, ...release }, ['action', 'key']),
    annotations: write,
  },
  {
    name: 'mini_app_install',
    description: '“Install as app” for an HTML app this chat wrote or presented. The user approves a card in this chat. Returns an operationId.',
    inputSchema: object({ path: { type: 'string', maxLength: 1024, description: 'Absolute path of the app’s HTML file.' }, title: { type: 'string', maxLength: 80 } }, ['path']),
    annotations: write,
  },
  {
    name: 'mini_app_manage',
    description: 'Run and manage a mini app on this computer (desktop only). open, close, run_status. check_update, update (apply the folder’s current files). Native Electron/Tauri apps, in order: prepare_runtime, install_dependencies, build, install_native (build_status, native_status read progress); dev_start, dev_restart, dev_stop, dev_status, dev_diagnostics. set_permission with level 1 (AI only), 2 (desktop integrations) or 3 (files and processes). uninstall removes the installed copy; delete removes the app and moves its folder to the Trash. Actions that change something show Cortex’s own confirmation to the user; those slow ones return an operationId.',
    inputSchema: object({
      action: { type: 'string', enum: ['open', 'close', 'check_update', 'update', 'run_status', 'dev_status', 'dev_diagnostics', 'dev_start', 'dev_restart', 'dev_stop', 'prepare_runtime', 'install_dependencies', 'build_status', 'build', 'native_status', 'install_native', 'set_permission', 'uninstall', 'delete'] },
      key,
      level: { type: 'integer', enum: [1, 2, 3] },
    }, ['action', 'key']),
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
  },
  {
    name: 'mini_app_operation',
    description: 'Read an operation started by a mini_app_* tool: awaiting_approval, running, succeeded or failed, with its result or error. waitMs (up to 25000) waits for it to finish. Keep calling in the same turn while it is awaiting approval or running.',
    inputSchema: object({ operationId: { type: 'string', format: 'uuid' }, waitMs: { type: 'integer', minimum: 0, maximum: 25000 } }, ['operationId']),
    annotations: read,
  },
  {
    name: 'mini_app_open_builder',
    description: 'Show Cortex Builder’s Mini app studio to the user, on one app when key is given. Use it when they ask to see or open Builder, or for what only they can do there: connect GitHub, enter a Builder Pass key.',
    inputSchema: object({ key }),
    annotations: write,
  },
];

export const MINI_APP_TOOL_NAMES = new Set(MINI_APP_TOOLS.map((tool) => tool.name));

export async function callMiniAppTool(name, args, { request, capability, turnId }) {
  if (!MINI_APP_TOOL_NAMES.has(name) || !capability || !turnId) throw new Error('Mini app tools require an active Cortex turn.');
  let value;
  try {
    value = await request('/api/mini-apps/agent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Cortex-Capability': capability, 'X-Cortex-Turn-Id': turnId },
      body: JSON.stringify({ tool: name, arguments: args }),
    }, 120_000);
  } catch (error) {
    // A refusal is the tool's answer, so the model reads why and what to do.
    return { content: [{ type: 'text', text: String(error?.message || error).slice(0, 1000) }], isError: true };
  }
  return { content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value, ...(value.ok === false ? { isError: true } : {}) };
}
