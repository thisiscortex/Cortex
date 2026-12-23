#!/usr/bin/env node
/**
 * Skyreverse computer-control MCP server (opt-in per session).
 * One text-only tool, `run_screen_task`: delegates a screen job to the host
 * skyreverse binary (own WebRTC agent session, always executes). No voice or
 * audio is ever routed: Jarvis keeps its voice path, this tool takes text
 * and returns text.
 */
import '../action-log/tap.mjs';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

import { SKYDIVE_REVERSE_TOOLS, createSkydiveReverseToolHandler, resolveSkydiveReverseCapability } from './skydive-reverse-tools.mjs';

const available = resolveSkydiveReverseCapability();
const handle = createSkydiveReverseToolHandler();

const server = new Server({ name: 'computer-control-skydive-reverse', version: '1.0.0' }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: available ? SKYDIVE_REVERSE_TOOLS : [] }));
server.setRequestHandler(CallToolRequestSchema, async (req) => {
  if (!available) return { content: [{ type: 'text', text: 'Error: Skyreverse computer control is not enabled for this session.' }], isError: true };
  return handle(req.params.name, req.params.arguments || {});
});
await server.connect(new StdioServerTransport());
