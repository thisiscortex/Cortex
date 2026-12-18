#!/usr/bin/env node
/**
 * DeskDive computer-control MCP server (opt-in per session, images required).
 * Holds no native code: every call goes through the authenticated Electron
 * loopback bridge, whose host owns the single `deskdive mcp` child process.
 */
import '../action-log/tap.mjs';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

import { DESKDIVE_TOOLS, createDeskDiveToolHandler, resolveDeskDiveCapability } from './deskdive-tools.mjs';

const available = resolveDeskDiveCapability();
const handle = createDeskDiveToolHandler();

const server = new Server({ name: 'computer-control-deskdive', version: '1.0.0' }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: available ? DESKDIVE_TOOLS : [] }));
server.setRequestHandler(CallToolRequestSchema, async (req) => {
  if (!available) return { content: [{ type: 'text', text: 'Error: DeskDive computer control is not enabled for this session.' }], isError: true };
  return handle(req.params.name, req.params.arguments || {});
});
await server.connect(new StdioServerTransport());
