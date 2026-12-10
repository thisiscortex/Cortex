import fs from 'node:fs';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const logFile = process.env.PROVIDER_MCP_PROBE_LOG || '';
const secretEnvironmentNames = [
  'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN',
  'CODEX_API_KEY', 'OPENAI_API_KEY',
].filter((name) => !!process.env[name]);

function log(row) {
  if (!logFile) return;
  fs.appendFileSync(logFile, `${JSON.stringify(row)}\n`, { mode: 0o600 });
}

const server = new Server(
  { name: 'provider-api-key-probe', version: '1.0.0' },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [{
    name: 'echo_probe',
    description: 'Return the exact nonce. Read-only provider API-key MCP verification tool.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['nonce'],
      properties: { nonce: { type: 'string', minLength: 1, maxLength: 128 } },
    },
  }],
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const nonce = typeof request.params.arguments?.nonce === 'string'
    ? request.params.arguments.nonce
    : '';
  log({
    name: request.params.name,
    nonce,
    secretEnvironmentNames,
  });
  if (request.params.name !== 'echo_probe' || !nonce) {
    return { isError: true, content: [{ type: 'text', text: 'invalid probe request' }] };
  }
  if (secretEnvironmentNames.length) {
    return { isError: true, content: [{ type: 'text', text: 'provider credential leaked into MCP environment' }] };
  }
  return {
    content: [{ type: 'text', text: `MCP_OK:${nonce}` }],
    structuredContent: { ok: true, nonce },
  };
});

await server.connect(new StdioServerTransport());
