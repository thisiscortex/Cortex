const object = (properties, required = []) => ({ type: 'object', additionalProperties: false, properties, required });

export const CLI_ANYTHING_TOOLS = [
  {
    name: 'cli_harness_search',
    description: 'Search the CLI-Anything catalog known to Cortex. Results distinguish qualified installable harnesses from unreviewed upstream metadata. This never installs or runs a harness.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: object({
      query: { type: 'string', maxLength: 120 },
      category: { type: 'string', maxLength: 80 },
      refresh: { type: 'boolean', description: 'Explicitly refresh the public upstream catalog. Omit to use the local cache and bundled qualified entries.' },
    }),
  },
  {
    name: 'cli_harness_status',
    description: 'List Cortex-managed CLI-Anything harnesses and verified entrypoint readiness. It omits environment paths, installer commands and credentials.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: object({}),
  },
];

export const CLI_ANYTHING_TOOL_NAMES = new Set(CLI_ANYTHING_TOOLS.map(({ name }) => name));

export async function callCliAnythingTool(name, rawArgs, { request, capability, turnId }) {
  if (!CLI_ANYTHING_TOOL_NAMES.has(name) || !capability || !turnId) throw new Error('CLI-Anything tools require an active Cortex turn.');
  const args = rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? rawArgs : {};
  if (name === 'cli_harness_status') {
    if (Object.keys(args).length) throw new Error('cli_harness_status does not accept arguments.');
    const value = await request('/api/cli-anything/tools', { headers: { 'X-Cortex-CLI-Anything-Check': '1' } });
    return result(value);
  }
  for (const key of Object.keys(args)) if (!['query', 'category', 'refresh'].includes(key)) throw new Error(`Unknown argument: ${key}`);
  const query = typeof args.query === 'string' ? args.query.slice(0, 120) : '';
  const category = typeof args.category === 'string' ? args.category.slice(0, 80) : '';
  const params = new URLSearchParams();
  if (query) params.set('q', query);
  if (category) params.set('category', category);
  if (args.refresh === true) params.set('refresh', '1');
  const value = await request(`/api/cli-anything/catalog${params.size ? `?${params}` : ''}`, {
    headers: { 'X-Cortex-CLI-Anything-Check': '1' },
  }, args.refresh === true ? 20_000 : 15_000);
  return result(value);
}

function result(value) {
  return { content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value };
}
