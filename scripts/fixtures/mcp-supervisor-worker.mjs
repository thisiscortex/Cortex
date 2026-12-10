#!/usr/bin/env node

const generation = Number(process.env.CORTEX_MCP_WORKER_GENERATION || 0);
let buffer = '';

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  let newline;
  while ((newline = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, newline);
    buffer = buffer.slice(newline + 1);
    if (!line.trim()) continue;
    const message = JSON.parse(line);
    if (message.method === 'initialize') {
      send({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'fixture', version: '1' } } });
    } else if (message.method === 'notifications/initialized' && generation > 1) {
      send({ jsonrpc: '2.0', id: 'reused-worker-id', method: 'sampling/createMessage', params: { generation } });
    } else if (message.method === 'tools/call' && generation === 1) {
      send({ jsonrpc: '2.0', id: 'reused-worker-id', method: 'sampling/createMessage', params: { generation } });
      setTimeout(() => process.exit(86), 25);
    } else if (!message.method && message.id === 'reused-worker-id') {
      send({ jsonrpc: '2.0', method: 'fixture/received', params: { generation, token: message.result?.token } });
    }
  }
});
