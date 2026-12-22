'use strict';

// The MCP server the tunnel speaks to: tool list and JSON-RPC answers.
const { CONNECTOR_NAME } = require('./connector');

const SERVER_INFO = { name: CONNECTOR_NAME, version: '0.1' };
const int = { type: 'integer' };
const tool = (name, description, properties, required) => ({
  name,
  description,
  inputSchema: { type: 'object', properties, required, additionalProperties: false },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
});

const TOOLS = [
  tool('click', 'Click at a point of the shared screen video. x and y are pixels of the video, which is 1280 pixels wide, origin top left.', { x: int, y: int }, ['x', 'y']),
  tool('type_text', 'Type text into the focused field. Click the field first.', { text: { type: 'string' } }, ['text']),
  tool('press_key', 'Press one key.', { key: { type: 'string', enum: ['return', 'tab', 'space', 'delete', 'escape', 'left', 'right', 'up', 'down'] } }, ['key']),
  tool('stop_control', 'Stop operating the computer for the rest of this call. Use when the user says stop.', {}, []),
  tool('scroll', 'Scroll at a point of the video. dy is in wheel steps: positive scrolls down, negative up; 3 to 5 is usual, at most 20.', { x: int, y: int, dy: int }, ['x', 'y', 'dy']),
];

/** Arguments exactly as the tool declares them, or null. */
function validArguments(name, args) {
  const schema = TOOLS.find((item) => item.name === name)?.inputSchema;
  if (!schema || !args || typeof args !== 'object' || Array.isArray(args)) return null;
  if (schema.required.some((key) => args[key] === undefined)) return null;
  for (const [key, value] of Object.entries(args)) {
    const rule = schema.properties[key];
    if (!rule) return null;
    if (rule.type === 'integer' ? !Number.isInteger(value) : typeof value !== 'string') return null;
    if (rule.enum && !rule.enum.includes(value)) return null;
  }
  return args;
}

async function answerRpc(message, callTool) {
  if (!message?.method || message.id === undefined) return null;
  const reply = (result) => ({ jsonrpc: '2.0', id: message.id, result });
  const params = message.params || {};
  switch (message.method) {
    // Answering discover skips the initialize round trips (~2.6s per call).
    case 'server/discover':
      return reply({ resultType: 'complete', supportedVersions: ['2026-07-28'], capabilities: { tools: {} }, _meta: { 'io.modelcontextprotocol/serverInfo': SERVER_INFO }, ttlMs: 3_600_000, cacheScope: 'private' });
    case 'initialize':
      return reply({ protocolVersion: params.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: SERVER_INFO });
    case 'tools/list':
      return reply({ resultType: 'complete', tools: TOOLS, ttlMs: 300_000, cacheScope: 'private' });
    case 'tools/call': {
      let text;
      let isError = false;
      try {
        text = await callTool(params.name, params.arguments || {});
      } catch (error) {
        text = error.message;
        isError = true;
      }
      return reply({ resultType: 'complete', content: [{ type: 'text', text }], isError });
    }
    default:
      return { jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'Method not found' } };
  }
}

module.exports = { TOOLS, validArguments, answerRpc };
