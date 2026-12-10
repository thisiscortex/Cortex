const object = (properties, required = []) => ({ type: 'object', additionalProperties: false, properties, required });
const target = {
  provider: { type: 'string', enum: ['claude', 'codex', 'meta'], description: 'Omit provider, slug and conversationId together to use the session shown in Cortex.' },
  slug: { type: 'string', minLength: 1, maxLength: 512 },
  conversationId: { type: 'string', minLength: 1, maxLength: 200 },
};
const tool = (name, description, properties, required = [], write = false, idempotent = !write) => ({
  name,
  description,
  inputSchema: object(properties, required),
  annotations: { readOnlyHint: !write, destructiveHint: false, idempotentHint: idempotent, openWorldHint: false },
});

// The side chat is a read-only, ephemeral fork of a local session shown in a
// panel beside the main chat. These tools let an agent (and so Jarvis voice)
// open it, ask it, interrupt it and end it; every action shows in the panel.
export const SIDE_CHAT_TOOLS = [
  tool('side_chat_status', 'Read the side chat of the session shown in Cortex (or a named one): whether it is supported and running, whether it is answering, and the last question/answer an agent asked it.', target),
  tool('side_chat_open', 'Open the side chat panel next to the session shown in Cortex, optionally with text in its composer. Does not send anything. Use when the user asks to open or show the side chat.', {
    ...target,
    prefill: { type: 'string', minLength: 1, maxLength: 4000 },
  }, [], true, true),
  tool('side_chat_ask', 'Ask the side chat a question about the session shown in Cortex (or a named one) and return its answer. The side chat is a read-only fork: it sees the conversation and can read files in the session folder, but never writes to the main chat or changes files. Starts the side chat when needed and opens its panel unless openPanel is false. If state is "running" when this returns, read the answer later with side_chat_status. Use when the user asks to ask/use the side chat, or to ask a question about the current chat without interrupting it.', {
    ...target,
    question: { type: 'string', minLength: 1, maxLength: 20000 },
    openPanel: { type: 'boolean' },
    waitMs: { type: 'integer', minimum: 0, maximum: 40000, description: 'How long to wait for the answer; default 30000.' },
  }, ['question'], true, false),
  tool('side_chat_interrupt', 'Stop the side chat\'s current answer, keeping the side chat open. Only for the user\'s explicit request.', target, [], true, true),
  tool('side_chat_stop', 'End the side chat, forget its messages and close its panel. Only for the user\'s explicit request to close/end the side chat.', target, [], true, true),
];

export const SIDE_CHAT_TOOL_NAMES = new Set(SIDE_CHAT_TOOLS.map(({ name }) => name));

export async function callSideChatTool(name, args, { request, capability, turnId }) {
  if (!SIDE_CHAT_TOOL_NAMES.has(name) || !capability || !turnId) throw new Error('Side chat tools require an active Cortex turn.');
  const value = await request('/api/session-side-chat/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Cortex-Capability': capability, 'X-Cortex-Turn-Id': turnId },
    body: JSON.stringify({ tool: name, arguments: args }),
  }, 50_000);
  return { content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value, ...(value.ok === false ? { isError: true } : {}) };
}
