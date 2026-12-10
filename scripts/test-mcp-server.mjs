#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

const server = new McpServer({
  name: 'cortex-test-mcp',
  version: '1.0.0',
});

server.registerTool(
  'echo',
  {
    title: 'Echo',
    description: 'Returns a short test message from the local MCP server.',
  },
  async () => ({
    content: [{ type: 'text', text: 'Hello from the Cortex test MCP server.' }],
  }),
);

server.registerResource(
  'status',
  'test://status',
  {
    title: 'Status',
    description: 'Static status resource for testing MCP resource discovery.',
    mimeType: 'text/plain',
  },
  async (uri) => ({
    contents: [{
      uri: uri.href,
      mimeType: 'text/plain',
      text: 'cortex-test-mcp is running',
    }],
  }),
);

await server.connect(new StdioServerTransport());
