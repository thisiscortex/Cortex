#!/usr/bin/env node
/**
 * Postiz MCP bridge (stdio → HTTP).
 *
 * Postiz self-hosts an HTTP streaming MCP endpoint on the local stack. Cortex's
 * engine wiring only knows how to spawn stdio MCP servers (a {command,args,env}
 * triple), so this thin bridge speaks stdio to the CLI provider and proxies
 * every request to the local Postiz endpoint over Streamable HTTP, presenting
 * the Public API key as a bearer token.
 *
 * Environment:
 *   POSTIZ_MCP_URL   local Postiz MCP endpoint (e.g. http://127.0.0.1:5000/api/mcp)
 *   POSTIZ_API_KEY   Postiz Public API key (Settings → Developers → Public API)
 */
import '../action-log/tap.mjs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const MCP_URL = (process.env.POSTIZ_MCP_URL || '').trim();
const API_KEY = (process.env.POSTIZ_API_KEY || '').trim();

if (!MCP_URL || !API_KEY) {
  process.stderr.write('[postiz-mcp] POSTIZ_MCP_URL and POSTIZ_API_KEY are required.\n');
  process.exit(1);
}

/** Lazily-connected upstream client so the bridge starts even if Postiz is still booting. */
let upstream = null;
let connecting = null;

async function getUpstream() {
  if (upstream) return upstream;
  if (!connecting) {
    connecting = (async () => {
      const client = new Client({ name: 'cortex-postiz-bridge', version: '1.0.0' }, { capabilities: {} });
      const transport = new StreamableHTTPClientTransport(new URL(MCP_URL), {
        requestInit: { headers: { Authorization: `Bearer ${API_KEY}` } },
      });
      await client.connect(transport);
      upstream = client;
      return client;
    })().catch((err) => {
      connecting = null;
      throw err;
    });
  }
  return connecting;
}

const server = new Server(
  { name: 'postiz', version: '1.0.0' },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => {
  const client = await getUpstream();
  const result = await client.listTools();
  return { tools: result.tools ?? [] };
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const client = await getUpstream();
  return client.callTool({
    name: request.params.name,
    arguments: request.params.arguments ?? {},
  });
});

const transport = new StdioServerTransport();
await server.connect(transport);
