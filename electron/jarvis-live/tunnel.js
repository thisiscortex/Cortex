'use strict';

// Private tunnel: register once per install, long-poll only while a call is on.
const crypto = require('crypto');
const { API_BASE } = require('./api');
const { answerRpc } = require('./mcp');

const CLIENT_HEADERS = { 'X-Tunnel-Client-Name': 'codex-chrome-mcp-server', 'X-Tunnel-Client-Version': '1.26.1211.11435' };
const POLLERS = 3;
const LOST_AFTER_MS = 10_000;

async function ensureTunnel({ api, store }) {
  const { tunnel } = store.read();
  if (tunnel) return tunnel;
  const { data } = await api.need('Registering the tunnel', 'POST', `${API_BASE}browser-use/sessions`, {
    body: { device_name: 'Cortex', instance_id: crypto.randomUUID() },
  });
  const next = { id: data.tunnel_id, baseUrl: data.base_url };
  // The base URL comes from the server and receives the token.
  if (!/^https:\/\/api\.openai\.com(\/|$)/.test(next.baseUrl)) throw new Error('Unexpected tunnel address');
  store.update({ tunnel: next });
  return next;
}

const pause = (ms, signal) => new Promise((resolve) => {
  const timer = setTimeout(resolve, ms);
  signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
});

function startPolling({ api, tunnel, callTool, onControl = () => {}, retryMs = 2000, now = Date.now }) {
  const stop = new AbortController();
  const base = new URL(`/v1/tunnels/${encodeURIComponent(tunnel.id)}/`, tunnel.baseUrl);
  const pollUrl = `${new URL('poll', base)}?limit=1&timeout_ms=15000`;
  const responseUrl = String(new URL('response', base));
  let failingSince = 0;
  let lost = false;

  async function respond(command) {
    const reply = await answerRpc(command.jsonrpc, callTool);
    const body = { channel: command.channel, request_id: command.request_id, ...(reply
      ? { resp_code: 200, resp_type: 'jsonrpc_response', resp_headers: { 'Content-Type': ['application/json'] }, resp_json: reply }
      : { resp_code: 202, resp_type: 'notify_ack' }) };
    const headers = command.shard_token ? { ...CLIENT_HEADERS, 'X-Tunnel-Shard-Token': command.shard_token } : CLIENT_HEADERS;
    await api.need('Answering the tunnel', 'POST', responseUrl, { body, headers, signal: stop.signal });
  }

  async function loop() {
    while (!stop.signal.aborted) {
      try {
        const { status, data } = await api.request('GET', pollUrl, { headers: CLIENT_HEADERS, signal: stop.signal, timeoutMs: 30_000 });
        if (status !== 200 && status !== 204) throw new Error(`HTTP ${status}`);
        failingSince = 0;
        if (lost) { lost = false; onControl(true); }
        for (const command of data.commands || []) await respond(command);
      } catch {
        if (stop.signal.aborted) return;
        failingSince ||= now();
        if (!lost && now() - failingSince >= LOST_AFTER_MS) { lost = true; onControl(false); }
        await pause(retryMs, stop.signal);
      }
    }
  }

  const loops = Array.from({ length: POLLERS }, loop);
  return { stop: async () => { stop.abort(); await Promise.all(loops); } };
}

module.exports = { ensureTunnel, startPolling };
