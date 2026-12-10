const appId = { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{0,63}$', description: 'Exact id returned by appstore_list.' };
const object = (properties, required = []) => ({ type: 'object', additionalProperties: false, properties, required });
const mutation = (action) => ({
  name: `appstore_${action}`,
  description: `${action[0].toUpperCase() + action.slice(1)} one Cortex App Store app through its existing installer. Only use for the user's explicit request. Cortex presents the exact action for approval. Returns an operation id, not completion: poll appstore_status until succeeded, failed, or unknown. Unsupported actions are refused; never substitute another action. Uninstall may delete the app's managed data.`,
  inputSchema: object({ appId }, ['appId']),
  annotations: { readOnlyHint: false, destructiveHint: action === 'uninstall', idempotentHint: false, openWorldHint: true },
});

export const APPSTORE_TOOLS = [
  {
    name: 'appstore_list',
    description: 'Find Cortex App Store apps, their exact ids, installed state, and supported lifecycle actions. Includes installed apps when the display catalog is unavailable. Listing metadata is not installation authority.',
    inputSchema: object({
      query: { type: 'string', maxLength: 120 },
      offset: { type: 'integer', minimum: 0, maximum: 10000 },
      limit: { type: 'integer', minimum: 1, maximum: 100 },
    }),
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
  },
  {
    name: 'appstore_status',
    description: 'Read app installation and the exact lifecycle operation. Supply operationId from a mutation to avoid confusing an old install with the requested update. waitMs (up to 25000) waits for operation progress. checkUpdates explicitly refreshes the package update check. Unknown is not success; do not retry a mutation automatically.',
    inputSchema: object({
      appId,
      operationId: { type: 'string', format: 'uuid' },
      waitMs: { type: 'integer', minimum: 0, maximum: 25000 },
      checkUpdates: { type: 'boolean' },
    }, ['appId']),
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
  },
  ...['install', 'update', 'uninstall', 'repair'].map(mutation),
];

export const APPSTORE_TOOL_NAMES = new Set(APPSTORE_TOOLS.map((tool) => tool.name));

export async function callAppStoreTool(name, args, { request, capability, turnId }) {
  if (!APPSTORE_TOOL_NAMES.has(name) || !capability || !turnId) throw new Error('App Store tools require an active Cortex turn.');
  const value = await request('/api/appstore/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Cortex-Capability': capability, 'X-Cortex-Turn-Id': turnId },
    body: JSON.stringify({ tool: name, arguments: args }),
  }, 45_000);
  return { content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value, ...(value.ok === false ? { isError: true } : {}) };
}
