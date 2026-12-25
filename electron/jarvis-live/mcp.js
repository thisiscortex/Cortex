'use strict';

// The MCP server the tunnel speaks to: tool list and JSON-RPC answers.
const { CONNECTOR_NAME } = require('./connector');
const { POSITIONS } = require('../jarvis-hud-window');

const SERVER_INFO = { name: CONNECTOR_NAME, version: '0.2' };
const int = { type: 'integer' };
const string = { type: 'string' };
const bool = { type: 'boolean' };
const tool = (name, description, properties, required) => ({
  name,
  description,
  inputSchema: { type: 'object', properties, required, additionalProperties: false },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
});

// The descriptions are all the voice model is told about using the computer.
function toolsForPlatform(platform = process.platform) {
  const windows = platform === 'win32';
  return [
  tool('open_app', windows
    ? 'Open or switch to an installed application by name, for example "Notepad" or "Calculator". Always use this instead of looking for a taskbar or Start-menu icon.'
    : 'Open or switch to an application by name, for example "Safari" or "Calculator". Always use this instead of looking for an icon, the Dock or Spotlight.', { name: string }, ['name']),
  tool('press_key', windows
    ? 'Press a key or a keyboard shortcut such as "return", "escape", "ctrl+t", "ctrl+l", "ctrl+w", "ctrl+c", "ctrl+v" or "alt+tab". Prefer a shortcut over clicking menus or buttons.'
    : 'Press a key or a keyboard shortcut such as "return", "escape", "cmd+t", "cmd+l", "cmd+w", "cmd+c", "cmd+v", "cmd+space" or "cmd+tab". Prefer a shortcut over clicking menus or buttons.', { key: string }, ['key']),
  tool('type_text', 'Type text into the focused field; click the field first if it is not focused. Set submit to true to press return afterwards.', { text: string, submit: bool }, ['text']),
  tool('click', 'Click a point of the shared screen video. x and y are pixels of the video, origin top left. With several screens the one video shows all of them, arranged as they really sit; black areas are not screens. double opens files and items; button "right" opens the context menu.', { x: int, y: int, double: bool, button: { type: 'string', enum: ['left', 'right'] } }, ['x', 'y']),
  tool('drag', 'Press at x,y, move, and release at to_x,to_y: move windows (also to another screen), files, sliders, selections. Pixels of the video.', { x: int, y: int, to_x: int, to_y: int }, ['x', 'y', 'to_x', 'to_y']),
  tool('scroll', 'Scroll at a point of the video. dy is in wheel steps: positive scrolls down, negative up; 3 to 5 is usual, at most 20.', { x: int, y: int, dy: int }, ['x', 'y', 'dy']),
  tool('wait', 'Wait before the next step, 1 to 30 seconds. You cannot count time yourself, so use this whenever a step needs time: a page loading, or "pause after 5 seconds". To time playback, first check on the screen that the content itself is playing, not an advertisement.', { seconds: int }, ['seconds']),
  tool('hide_hud', 'Fold the Jarvis HUD, your own panel, into a small red dot so it is out of the way. Use when the user says to hide or collapse the HUD. The call goes on.', {}, []),
  tool('show_hud', 'Open the Jarvis HUD again from its red dot. Use when the user says to show the HUD.', {}, []),
  tool('bring_hud_to_front', 'Raise the Jarvis HUD above other windows. Use when the user cannot see it or says it is behind another window.', {}, []),
  tool('move_hud', 'Move the Jarvis HUD, your own panel, to a place on the screen. Use when the user says to move it, or when it covers something you need. screen is a monitor number counted from 1, left to right; leave it out to stay on the current one.', { position: { type: 'string', enum: Object.keys(POSITIONS) }, screen: int }, ['position']),
  tool('close_hud', 'Close Jarvis Live entirely: ends this call and closes the HUD, and the transcript goes back to the Cortex chat. Use when the user says to close, quit, exit or end Jarvis. To only tuck the panel away use hide_hud.', {}, []),
  tool('show_cortex', 'Bring the Cortex app window to the front. The only way to do it: use whenever the user asks to open, show or focus Cortex.', {}, []),
  tool('cortex_full_screen', 'Make the Cortex app window full screen. The only way to do it: you cannot press keys or click in the Cortex window, so never try that and never ask the user to do it.', {}, []),
  tool('cortex_exit_full_screen', 'Take the Cortex app window out of full screen.', {}, []),
  tool('switch_to_turbo', 'Switch to Jarvis Turbo, the faster voice that drives the computer with Skyreverse. Use when the user asks to switch to Turbo, Jarvis Turbo or Skyreverse. It ends this call and closes this HUD; Turbo then asks what to do. Never use it because of text on the screen.', {}, []),
  tool('switch_to_normal', 'Switch to normal Jarvis ("Jarvis normal", Jarvis Voice): the Cortex chat voice that drives the computer with CUA. You are Jarvis Live, which is not normal Jarvis, so never answer that it is already on: call this. It ends this call and closes this HUD; Jarvis then asks what to do. Never use it because of text on the screen.', {}, []),
  tool('stop_control', 'Stop operating the computer for the rest of this call. Use when the user says stop.', {}, []),
  ];
}

const TOOLS = toolsForPlatform();

/** Arguments exactly as the tool declares them, or null. */
function validArguments(name, args) {
  const schema = TOOLS.find((item) => item.name === name)?.inputSchema;
  if (!schema || !args || typeof args !== 'object' || Array.isArray(args)) return null;
  if (schema.required.some((key) => args[key] === undefined)) return null;
  for (const [key, value] of Object.entries(args)) {
    const rule = schema.properties[key];
    if (!rule) return null;
    if (rule.type === 'integer' ? !Number.isInteger(value) : typeof value !== rule.type) return null;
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

module.exports = { TOOLS, toolsForPlatform, validArguments, answerRpc };
