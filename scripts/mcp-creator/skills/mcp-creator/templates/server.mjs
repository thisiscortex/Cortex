#!/usr/bin/env node
// Stdio MCP server scaffold. stdout carries the protocol: log to stderr only.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const server = new McpServer({ name: '__NAME__', version: '0.1.0' });

// Replace this example with the tools the user asked for. Read secrets from
// process.env (registered with `--env KEY=VALUE`), never from source.
server.registerTool(
  'echo',
  {
    title: 'Echo',
    description: 'Returns the given text. Replace with a real tool.',
    inputSchema: { text: z.string().describe('Text to echo back') },
  },
  async ({ text }) => ({ content: [{ type: 'text', text }] }),
);

process.on('uncaughtException', (error) => {
  process.stderr.write(`__NAME__: ${error?.stack || error}\n`);
  process.exit(1);
});

await server.connect(new StdioServerTransport());
