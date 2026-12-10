const object = (properties, required = []) => ({ type: 'object', additionalProperties: false, properties, required });

// Only W3I exposes these: the spawn spec sets CORTEX_DOPAMINE_LINK_ENABLED for the W3I product.
export const DOPAMINE_LINK_LIVE_ACK = 'SEND_LIVE_SIGNAL';

export const DOPAMINE_LINK_TOOLS = [
  {
    name: 'dopamine_link_status',
    description: 'Read whether this W3I desktop is paired with the Dopamine mobile app: paired, account label, webhook host and the last test result. Never returns the saved API key and sends nothing.',
    inputSchema: object({}),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'dopamine_link_check_push',
    description: 'Check that signals can be pushed to the Dopamine mobile app after pairing. Posts one TEST signal to the saved webhook URL with the saved key (a test signal never trades). verdict "accepted" means the Dopamine webhook accepted it, not that the phone received it: confirm on the phone, whose connection status page shows the last test signal. "rejected" carries the error code; "not-paired" means the user must scan the phone QR first.',
    inputSchema: object({}),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  },
  {
    name: 'dopamine_link_send_live_signal',
    description: `Send a LIVE strategy signal to the paired phone through the saved webhook. The phone decides whether it trades; when the user enabled Live execution, has the subscription and a free strategy slot, this can open a REAL order with real funds. Call it only when the user explicitly asked for this exact live signal, and pass acknowledgement "${DOPAMINE_LINK_LIVE_ACK}". Use dopamine_link_check_push for harmless connectivity checks.`,
    inputSchema: object({
      acknowledgement: { type: 'string', const: DOPAMINE_LINK_LIVE_ACK, description: 'Required. Supply only when the current user explicitly requested this live signal.' },
      coinpair: { type: 'string', pattern: '^[A-Z0-9]{2,15}USDT?$', description: 'Coin pair such as BTCUSD.' },
      resolution: { type: 'string', enum: ['1m', '7m', '15m', '30m', '45m', '1h', '4h', '9h', '1d'] },
      signalType: { type: 'string', enum: ['buy', 'sell', 'bigBuy', 'closeBuy', 'closeSell'] },
      strategyId: { type: 'string', pattern: '^[a-zA-Z0-9._-]{1,64}$', description: 'Stable strategy id.' },
      strategyName: { type: 'string', maxLength: 64, description: 'Display name; defaults to the id.' },
    }, ['acknowledgement', 'coinpair', 'resolution', 'signalType', 'strategyId']),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  },
];

export const DOPAMINE_LINK_TOOL_NAMES = new Set(DOPAMINE_LINK_TOOLS.map((tool) => tool.name));

export async function callDopamineLinkTool(name, args, { request, capability, turnId }) {
  if (!DOPAMINE_LINK_TOOL_NAMES.has(name) || !capability || !turnId) throw new Error('Dopamine Mobile tools require an active Cortex turn.');
  const value = await request('/api/dopamine-mobile-link/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Cortex-Capability': capability, 'X-Cortex-Turn-Id': turnId },
    body: JSON.stringify({ tool: name, arguments: args }),
  }, 45_000);
  return { content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value, ...(value.ok === false ? { isError: true } : {}) };
}
