#!/usr/bin/env node

// Product-scoped MCP server for the OpenBot app.
//
// EVERY TOOL IS PREFIXED `openbot_`, AND THAT IS NOT DECORATION. The first
// version named them `browser_navigate`, `browser_click`, `shell` and so on —
// which is what they are, and which collides head-on with Cortex's own browser
// tools (scripts/cortex-mcp/server.mjs publishes `browser_navigate`,
// `browser_read`, `browser_act`, `browser_command`). Asked to open a page "in
// the bot", a model reached for Cortex's internal browser instead and rendered
// the site in the side panel: the right-looking answer, from the wrong machine,
// with the bot untouched. A name that reads as the generic capability will lose
// to the host's own every time.
//
// Every tool is a call to Cortex's own /api/openbot endpoints over loopback,
// which is where the gateway lives: the policy is evaluated, the audit row is
// written, and only then does anything reach a bot's container. This process
// deliberately holds NO computer or supervisor token and knows no container
// address, so a tool here cannot walk around the policy even if it wanted to.
// That is the same reason OpenBot's own framework bots call their deployment
// back rather than the vendor directly.
//
// Environment:
//   CORTEX_OPENBOT_BRIDGE_URL   Cortex's own loopback origin

import '../action-log/tap.mjs';
import readline from 'node:readline';

const BRIDGE_URL = (process.env.CORTEX_OPENBOT_BRIDGE_URL || '').replace(/\/$/, '');
const REQUEST_TIMEOUT_MS = 120_000;
const MAX_RESPONSE_CHARS = 200_000;

if (!BRIDGE_URL) {
  console.error('CORTEX_OPENBOT_BRIDGE_URL is required');
  process.exit(1);
}

const botId = {
  type: 'string',
  minLength: 1,
  maxLength: 64,
  pattern: '^[A-Za-z0-9][A-Za-z0-9_-]*$',
  description: 'Which bot. A bot keeps its container, browser profile and files between runs, so reusing a name reuses its logins.',
};

const TOOLS = [
  {
    name: 'openbot_list_bots',
    description: 'List this machine\'s bot computers with their status, uptime and the limit on how many may run at once. Call before starting one, so you reuse a bot that already holds the logins you need instead of starting a fresh one.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'openbot_start_bot',
    description: 'Start a bot\'s computer, or return the one already running. Each bot gets its own container with its own Chromium, browser profile and /workspace, so two bots never share a login or a file. Fails when the running limit is reached; stop a bot rather than raising the limit unasked.',
    inputSchema: { type: 'object', properties: { botId }, required: ['botId'], additionalProperties: false },
  },
  {
    name: 'openbot_stop_bot',
    description: 'Stop a bot\'s computer. Its logins and files survive; starting it again resumes where it left off.',
    inputSchema: { type: 'object', properties: { botId }, required: ['botId'], additionalProperties: false },
  },
  {
    name: 'openbot_reset_bot',
    description: 'DESTRUCTIVE. Delete a bot\'s container, browser profile and workspace — every login it holds and every file it made. Never call this to fix a stuck page; stop and start the bot instead. Only call it when the user has asked for this bot to be wiped.',
    inputSchema: { type: 'object', properties: { botId }, required: ['botId'], additionalProperties: false },
  },
  {
    name: 'openbot_open_page',
    description: 'Open a URL in ONE BOT\'S OWN BROWSER, inside its container — not the Cortex internal browser, and not this machine. Use this whenever the user is talking about a bot. Returns the page title and its readable text. Every element reference from an earlier snapshot stops being valid here, so take a new snapshot before acting on the new page.',
    inputSchema: {
      type: 'object',
      properties: { botId, url: { type: 'string', minLength: 1, maxLength: 2048 } },
      required: ['botId', 'url'],
      additionalProperties: false,
    },
  },
  {
    name: 'openbot_page_elements',
    description: 'List what is on the current page of THIS BOT\'S browser that can be acted on, each with a ref. This is how you find something to click or type into — refs from a snapshot are the only thing the click and type tools accept, and they stop being valid as soon as the page changes.',
    inputSchema: { type: 'object', properties: { botId }, required: ['botId'], additionalProperties: false },
  },
  {
    name: 'openbot_click',
    description: 'Click one element from the most recent snapshot. If this is refused, the machine\'s policy forbade it — report what it said rather than looking for another way to press the same thing.',
    inputSchema: {
      type: 'object',
      properties: { botId, ref: { type: 'string', minLength: 1, maxLength: 64 } },
      required: ['botId', 'ref'],
      additionalProperties: false,
    },
  },
  {
    name: 'openbot_type',
    description: 'Type text into one element from the most recent snapshot. `submit` presses Enter afterwards, which is treated as pressing the form\'s button and is policed the same way.',
    inputSchema: {
      type: 'object',
      properties: {
        botId,
        ref: { type: 'string', minLength: 1, maxLength: 64 },
        text: { type: 'string', maxLength: 20_000 },
        submit: { type: 'boolean' },
      },
      required: ['botId', 'ref', 'text'],
      additionalProperties: false,
    },
  },
  {
    name: 'openbot_press_key',
    description: 'Press one key, such as Enter, Tab or ArrowDown. Enter and Space activate whatever has focus and are policed as activation, not as typing.',
    inputSchema: {
      type: 'object',
      properties: { botId, key: { type: 'string', minLength: 1, maxLength: 32 } },
      required: ['botId', 'key'],
      additionalProperties: false,
    },
  },
  {
    name: 'openbot_scroll',
    description: 'Scroll the page.',
    inputSchema: {
      type: 'object',
      properties: { botId, deltaY: { type: 'number' } },
      required: ['botId'],
      additionalProperties: false,
    },
  },
  {
    name: 'openbot_screenshot',
    description: 'A picture of what ONE BOT is looking at right now, inside its container, with the URL it is on. Use it to check what happened after an action; use openbot_page_elements when you need something to act on.',
    inputSchema: { type: 'object', properties: { botId }, required: ['botId'], additionalProperties: false },
  },
  {
    name: 'openbot_list_files',
    description: 'List a folder in this bot\'s /workspace. Paths are relative to the workspace and cannot escape it.',
    inputSchema: {
      type: 'object',
      properties: { botId, path: { type: 'string', maxLength: 1024 } },
      required: ['botId'],
      additionalProperties: false,
    },
  },
  {
    name: 'openbot_read_file',
    description: 'Read a file from this bot\'s /workspace.',
    inputSchema: {
      type: 'object',
      properties: { botId, path: { type: 'string', minLength: 1, maxLength: 1024 } },
      required: ['botId', 'path'],
      additionalProperties: false,
    },
  },
  {
    name: 'openbot_write_file',
    description: 'Write a file into this bot\'s /workspace. The workspace survives stop and start, so this is where a bot keeps work that must outlive one run.',
    inputSchema: {
      type: 'object',
      properties: {
        botId,
        path: { type: 'string', minLength: 1, maxLength: 1024 },
        content: { type: 'string', maxLength: 1_000_000 },
      },
      required: ['botId', 'path', 'content'],
      additionalProperties: false,
    },
  },
  {
    name: 'openbot_run_command',
    description: 'Run one command inside this bot\'s container. It runs in the container, not on the user\'s machine — but the container holds that bot\'s logged-in browser profile and files, so treat it as consequential. Many setups forbid this outright through policy.',
    inputSchema: {
      type: 'object',
      properties: { botId, command: { type: 'string', minLength: 1, maxLength: 4000 } },
      required: ['botId', 'command'],
      additionalProperties: false,
    },
  },
];

/** Which /api/openbot/act action each browser, file and openbot_run_command tool maps to. */
const ACT_TOOLS = {
  openbot_open_page: 'navigate',
  openbot_page_elements: 'snapshot',
  openbot_click: 'click',
  openbot_type: 'type',
  openbot_press_key: 'key',
  openbot_scroll: 'scroll',
  openbot_screenshot: 'screenshot',
  openbot_list_files: 'list_files',
  openbot_read_file: 'read_file',
  openbot_write_file: 'write_file',
  openbot_run_command: 'exec',
};

async function request(path, init = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(`${BRIDGE_URL}${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        ...(init.headers || {}),
        // Provenance for the activity log, so a refusal can be attributed to a
        // session rather than to the person at the dashboard.
        'x-openbot-actor': 'session',
        ...(init.body ? { 'content-type': 'application/json' } : {}),
      },
    });
    const body = await response.json().catch(() => ({}));
    // /api/openbot/act answers a policy refusal or a computer-side failure with
    // a JSON body carrying `ok: false` over a non-2xx status (403 for a
    // refusal, whatever the computer answered for a real failure) — that body
    // is the actual reason, and callTool()'s `body.ok === false` branch is what
    // turns it into a message the model can act on. Only when the body itself
    // has no `ok` field (an unreadable response, or an endpoint that never had
    // one) is the HTTP status all there is to report.
    if (!response.ok && typeof body?.ok !== 'boolean') {
      const error = new Error(body?.error || `Cortex answered ${response.status}`);
      error.code = 'OPENBOT_ERROR';
      throw error;
    }
    if (typeof body?.ok === 'boolean' && !body.ok) body._httpStatus = response.status;
    return body;
  } finally {
    clearTimeout(timer);
  }
}

function truncate(value) {
  const text = JSON.stringify(value);
  if (text.length <= MAX_RESPONSE_CHARS) return value;
  return { truncated: true, note: `The result was ${text.length} characters and has been cut.`, head: text.slice(0, MAX_RESPONSE_CHARS) };
}

async function callTool(name, args) {
  if (name === 'openbot_list_bots') {
    const body = await request('/api/openbot/bots');
    return {
      runningLimit: body.config?.containerCap,
      supervisor: body.health ? 'up' : 'not answering',
      bots: body.computers ?? [],
    };
  }
  if (name === 'openbot_start_bot' || name === 'openbot_stop_bot' || name === 'openbot_reset_bot') {
    const action = name === 'openbot_start_bot' ? 'ensure' : name === 'openbot_stop_bot' ? 'stop' : 'reset';
    return await request('/api/openbot/bots', {
      method: 'POST',
      body: JSON.stringify({ botId: args.botId, action }),
    });
  }

  const action = ACT_TOOLS[name];
  if (!action) {
    const error = new Error(`Unknown tool: ${name}`);
    error.code = 'UNKNOWN_TOOL';
    throw error;
  }

  const { botId: id, ...input } = args;
  const body = await request('/api/openbot/act', {
    method: 'POST',
    body: JSON.stringify({ botId: id, action, input }),
  });
  // A policy refusal comes back as a result, not a transport failure: the run
  // continues and says what it could not do, which is the only way a model can
  // report the refusal instead of retrying it.
  //
  // `decision.reason` explains the POLICY decision and is set whether that
  // decision was allow or deny, so it is only the right thing to show when the
  // policy is actually why nothing happened (`forward === false`). When the
  // policy allowed the action and it still failed, that reason would read as
  // "Permitted by policy." on a call that plainly did not go through — the
  // real explanation is whatever the bot's computer said, in `result`.
  if (body.ok === false) {
    if (body.decision?.forward === false) {
      return { refused: true, reason: body.decision?.reason, rule: body.decision?.matched ?? null };
    }
    const result = body.result && typeof body.result === 'object' ? body.result : {};
    const reason = result.error || result.message
      || (Object.keys(result).length ? JSON.stringify(result) : `The bot's computer answered ${body._httpStatus ?? 'with an error'}.`);
    return { failed: true, reason };
  }
  return truncate(body.result);
}

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

const lines = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
lines.on('line', async (line) => {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return;
  }
  if (!message || message.jsonrpc !== '2.0' || message.id === undefined) return;
  try {
    if (message.method === 'initialize') {
      send({
        jsonrpc: '2.0',
        id: message.id,
        result: {
          protocolVersion: message.params?.protocolVersion || '2025-03-26',
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'openbot', version: '1.0.0' },
        },
      });
      return;
    }
    if (message.method === 'ping') {
      send({ jsonrpc: '2.0', id: message.id, result: {} });
      return;
    }
    if (message.method === 'tools/list') {
      send({ jsonrpc: '2.0', id: message.id, result: { tools: TOOLS } });
      return;
    }
    if (message.method === 'tools/call') {
      try {
        const result = await callTool(message.params?.name, message.params?.arguments || {});
        send({ jsonrpc: '2.0', id: message.id, result: { content: [{ type: 'text', text: JSON.stringify(result) }] } });
      } catch (error) {
        send({
          jsonrpc: '2.0',
          id: message.id,
          result: {
            isError: true,
            content: [{
              type: 'text',
              text: JSON.stringify({ code: error.code || 'OPENBOT_ERROR', message: String(error.message || error).slice(0, 500) }),
            }],
          },
        });
      }
      return;
    }
    send({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'Method not found' } });
  } catch (error) {
    send({ jsonrpc: '2.0', id: message.id, error: { code: -32603, message: String(error.message || error).slice(0, 500) } });
  }
});
