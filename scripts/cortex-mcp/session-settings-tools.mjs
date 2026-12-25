const object = (properties, required = []) => ({ type: 'object', additionalProperties: false, properties, required });

export const SESSION_SETTINGS_TOOLS = [
  {
    name: 'session_settings_read',
    description: 'Read this session\'s current tool settings (Computer control, computer-use provider, Obsidian, CapForge, REA, Ponytail mode, Chrome DevTools target). Use it before telling the user a tool is off, or before changing one.',
    inputSchema: object({}),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'session_settings_set',
    description: 'Turn session tools on or off when the user asks (e.g. "active Obsidian", "turn on computer control", "switch computer use to DeskDive", "switch to Jarvis Turbo", "ponytail on"). The user sees one approval card listing the changes. Only the fields you pass change. Permission mode cannot be changed here. Newly enabled tools attach on the next user message, so tell the user to send another message before relying on them; a macro replay needs computerControl enabled first.',
    inputSchema: object({
      computerControl: { type: 'boolean', description: 'Computer control (desktop automation, action macro replay). When the user wants you to see or operate their computer and this is off, turn it on yourself (the user only approves one card) instead of telling them to find the toggle.' },
      computerBackend: {
        type: 'string',
        enum: ['cua', 'deskdive', 'openai', 'skydive-reverse'],
        description: 'Which computer-use provider drives the computer: cua (Cortex driver, "CUA"), deskdive ("DeskDive"), openai ("OpenAI Computer Use", Codex only), skydive-reverse ("Skyreverse", Codex only). "Jarvis Turbo" or "Turbo" means skydive-reverse. When the user asks to switch provider, also set computerControl true.',
      },
      obsidian: { type: 'boolean' },
      capforge: { type: 'boolean' },
      rea: { type: 'boolean', description: 'Requires the REA app to be installed.' },
      ponytailMode: { type: 'string', enum: ['off', 'lite', 'full', 'ultra'] },
      chromeDevToolsTarget: { type: 'string', enum: ['isolated', 'cortex'] },
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'computer_permissions_read',
    description: 'macOS only: report whether Cortex currently holds the Accessibility and Screen Recording grants that Computer control needs (granted / denied / unknown). Read-only. Call it when a computer-use action fails or before asking the user about permissions; call it again after the user says they switched a grant on.',
    inputSchema: object({}),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'computer_permissions_open',
    description: 'macOS only: when a grant is denied, open the exact System Settings pane (or trigger the system prompt) for Cortex so the user only has to flip one switch. Shows one approval card first. Do this yourself instead of listing manual steps. Order: Accessibility first, then Screen Recording. You cannot grant it for the user; afterwards ask them to switch Cortex on, then verify with computer_permissions_read.',
    inputSchema: object({ target: { type: 'string', enum: ['accessibility', 'screen-recording'] } }, ['target']),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'composer_open_file_picker',
    description: 'Ask the user for files: shows one approval card and, when allowed, opens the Cortex composer\'s file picker ("Add files or photos") for them. Use when you need a file or image the user has not provided. It only opens the picker; the files arrive with the user\'s next message, so end your turn after calling it.',
    inputSchema: object({ reason: { type: 'string', maxLength: 200, description: 'Short note shown on the card, e.g. which file you need.' } }),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
];

export const SESSION_SETTINGS_TOOL_NAMES = new Set(SESSION_SETTINGS_TOOLS.map(({ name }) => name));

export async function callSessionSettingsTool(name, args, { request, capability, turnId }) {
  if (!SESSION_SETTINGS_TOOL_NAMES.has(name) || !capability || !turnId) {
    throw new Error('Session settings require an active Cortex turn.');
  }
  // The approval card waits on the user, so allow a long human-scale timeout.
  const value = await request('/api/session-settings/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Cortex-Capability': capability, 'X-Cortex-Turn-Id': turnId },
    body: JSON.stringify({ tool: name, arguments: args }),
  }, name === 'session_settings_read' || name === 'computer_permissions_read' ? 30_000 : 300_000);
  return { content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value, ...(value.ok === false ? { isError: true } : {}) };
}
