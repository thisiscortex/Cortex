const object = (properties, required = []) => ({ type: 'object', additionalProperties: false, properties, required });
const provider = { type: 'string', enum: ['claude', 'codex', 'meta', 'local', 'antigravity', 'grok', 'kimi'] };
const batchId = { type: 'string', minLength: 1, maxLength: 128 };
const tool = (name, description, properties, required = [], write = false, idempotent = !write) => ({
  name, description, inputSchema: object(properties, required),
  annotations: { readOnlyHint: !write, destructiveHint: name === 'session_delegate_cancel', idempotentHint: idempotent, openWorldHint: true },
});

export const SESSION_DELEGATION_TOOLS = [
  tool('session_delegate_start', 'Start one to ten approved child tasks in local providers. At most three provider processes run at once, so extra read tasks queue; write tasks run one at a time in the parent project after the reads. Use antigravity for the local Gemini-backed provider. Returns a batch receipt; then wait and read it.', {
    clientRequestId: { type: 'string', minLength: 8, maxLength: 256 },
    tasks: { type: 'array', minItems: 1, maxItems: 10, items: object({
      id: { type: 'string', minLength: 1, maxLength: 64 }, provider,
      prompt: { type: 'string', minLength: 1, maxLength: 20000 },
      access: { type: 'string', enum: ['read', 'write'], description: 'Defaults to read.' },
    }, ['id', 'provider', 'prompt']) },
  }, ['clientRequestId', 'tasks'], true, false),
  tool('session_delegate_wait', 'Wait for a delegation batch to change or finish. Running is not success; call again or read the current states.', {
    batchId, waitMs: { type: 'integer', minimum: 0, maximum: 25000 },
  }, ['batchId']),
  tool('session_delegate_read', 'Read ordered final answers, errors and child session identities for a delegation batch owned by this session. A large batch returns each answer cut to its share of one response (answerTruncated: true); pass taskId to read one task\'s whole stored answer.', {
    batchId, taskId: { type: 'string', minLength: 1, maxLength: 64 },
  }, ['batchId']),
  tool('session_delegate_cancel', 'Cancel one delegated task or the whole batch. Only use for an explicit user Stop/cancel request or when abandoning the batch is necessary to fulfill the current request.', {
    batchId, taskId: { type: 'string', minLength: 1, maxLength: 64 },
  }, ['batchId'], true, true),
];

export const SESSION_DELEGATION_TOOL_NAMES = new Set(SESSION_DELEGATION_TOOLS.map(({ name }) => name));

export async function callSessionDelegationTool(name, args, { request, capability, turnId }) {
  if (!SESSION_DELEGATION_TOOL_NAMES.has(name) || !capability || !turnId) throw new Error('Session delegation requires an active Cortex turn.');
  const value = await request('/api/session-delegation/mcp', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex-Capability': capability, 'X-Cortex-Turn-Id': turnId },
    body: JSON.stringify({ tool: name, arguments: args }),
  }, name === 'session_delegate_wait' ? 30_000 : 60_000);
  return { content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value, ...(value.ok === false ? { isError: true } : {}) };
}
