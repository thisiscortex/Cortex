#!/usr/bin/env node
import '../action-log/tap.mjs';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { readCodexLease, resolveCodexLease } from '../codex-lease-client.mjs';

const URL = (process.env.CORTEX_CRM_MCP_URL || '').trim();
const TOKEN = (process.env.CORTEX_CRM_MCP_TOKEN || '').trim();
const SESSION = (process.env.CORTEX_CRM_MCP_SESSION || '').trim();
const TURN = (process.env.CORTEX_CRM_MCP_TURN || '').trim();
const INSTALLED = process.env.CORTEX_CRM_INSTALLED === '1';
// A Codex session process holds a lease instead and gets each turn's capability per call.
const LEASE = readCodexLease(process.env.CORTEX_CRM_MCP_LEASE);
if (!URL || !(LEASE || (TOKEN && SESSION && TURN))) {
  process.stderr.write('[crm-mcp] turn capability environment is required.\n');
  process.exit(1);
}

async function turnCapability(meta) {
  if (!LEASE) return { token: TOKEN, sessionId: SESSION, turnId: TURN };
  const { credentials } = await resolveCodexLease(new globalThis.URL(URL).origin, LEASE, meta);
  if (!credentials.token || !credentials.sessionId || !credentials.turnId) throw new Error('CRM is unavailable for this turn.');
  return credentials;
}

const object = (properties, required = []) => ({ type: 'object', additionalProperties: false, properties, required });
const id = { type: 'string', minLength: 1, maxLength: 200 };
const text = { type: 'string', maxLength: 10_000 };
const nullableId = { anyOf: [id, { type: 'null' }] };
const nullableText = { anyOf: [text, { type: 'null' }] };
const nullableDate = { anyOf: [{ type: 'string', format: 'date-time' }, { type: 'string', format: 'date' }, { type: 'null' }] };
const stage = { enum: ['DEMO_BOOKED', 'QUALIFIED_TO_BUY', 'UNQUALIFIED_TO_BUY', 'DECISION_MAKER_BOUGHT_IN', 'CONTRACT_SENT', 'CLOSED_WON', 'CLOSED_LOST'] };
const amountCents = { anyOf: [{ type: 'integer', minimum: 0, maximum: 99_999_999_999_999 }, { type: 'null' }] };
const currency = { type: 'string', pattern: '^[A-Za-z]{3}$' };
const contactUpdate = object({ firstName: text, lastName: text, email: { type: 'string', maxLength: 320 }, phone: text, title: text, linkedinUrl: text, twitterUrl: text, githubUrl: text, companyId: nullableId });
contactUpdate.minProperties = 1;
const companyUpdate = object({ name: text, domain: text, website: text, description: text, industry: text, city: text, stateCode: text, country: text, phone: text, email: text, linkedinUrl: text });
companyUpdate.minProperties = 1;
const dealUpdate = object({ name: text, description: nullableText, companyId: id, amountCents, currency, expectedCloseDate: nullableDate });
dealUpdate.minProperties = 1;
const recordScope = {
  companyId: id, contactId: id, dealId: id,
  filter: { enum: ['all', 'history', 'notes', 'upcoming', 'done', 'email', 'meetings'] },
  cursor: id, limit: { type: 'integer', minimum: 1, maximum: 100 },
};
const exactlyOneRecordAnchor = [
  { required: ['companyId'], not: { anyOf: [{ required: ['contactId'] }, { required: ['dealId'] }] } },
  { required: ['contactId'], not: { anyOf: [{ required: ['companyId'] }, { required: ['dealId'] }] } },
  { required: ['dealId'], not: { anyOf: [{ required: ['companyId'] }, { required: ['contactId'] }] } },
];
const setupTools = [
  { name: 'installation_status', description: 'Read Comp AI CRM installation progress and safe diagnostics.', inputSchema: object({}) },
  { name: 'configuration_readiness', description: 'Read redacted OAuth and Cortex model readiness. Secrets are never returned or accepted.', inputSchema: object({}) },
  { name: 'runtime_status', description: 'Read Comp AI CRM app, API, agent, and database runtime readiness.', inputSchema: object({}) },
  { name: 'test_model', description: 'Run a synthetic, tool-disabled readiness probe through the saved Cortex CLI model. No CRM records are sent.', inputSchema: object({}) },
  { name: 'install', description: 'Install or reactivate Comp AI CRM after explicit Cortex approval. This never configures secrets or purges data.', inputSchema: object({}) },
  { name: 'start_runtime', description: 'Start the configured Comp AI CRM runtime after explicit Cortex approval.', inputSchema: object({}) },
];
const recordTools = [
  { name: 'search_records', description: 'Search CRM contacts, companies, and deals.', inputSchema: object({ query: { type: 'string', minLength: 2, maxLength: 200 } }, ['query']) },
  { name: 'get_contact', description: 'Get one contact and its CRM relationships.', inputSchema: object({ id }, ['id']) },
  { name: 'get_company', description: 'Get one company and its CRM relationships.', inputSchema: object({ id }, ['id']) },
  { name: 'get_deal', description: 'Get one deal and its CRM relationships.', inputSchema: object({ id }, ['id']) },
  { name: 'list_activities', description: 'List activities attached to exactly one contact, company, or deal.', inputSchema: { ...object(recordScope), oneOf: exactlyOneRecordAnchor } },
  { name: 'create_contact', description: 'Create a CRM contact. Requires Cortex approval.', inputSchema: object({ firstName: text, lastName: text, email: text, phone: text, title: text, companyId: nullableId }, ['firstName']) },
  { name: 'update_contact', description: 'Update allowed fields on a CRM contact. Requires Cortex approval.', inputSchema: object({ id, data: contactUpdate }, ['id', 'data']) },
  { name: 'create_company', description: 'Create a CRM company. Requires Cortex approval.', inputSchema: object({ name: text, domain: text }, ['name']) },
  { name: 'update_company', description: 'Update allowed fields on a CRM company. Requires Cortex approval.', inputSchema: object({ id, data: companyUpdate }, ['id', 'data']) },
  { name: 'create_deal', description: 'Create a CRM deal. Cortex assigns an existing human CRM user as owner; the agent is used only for history attribution.', inputSchema: object({ name: text, companyId: id, stage, amountCents, currency, expectedCloseDate: nullableDate }, ['name', 'companyId']) },
  { name: 'update_deal', description: 'Update allowed non-owner fields on a CRM deal. Requires Cortex approval.', inputSchema: object({ id, data: dealUpdate }, ['id', 'data']) },
  { name: 'set_deal_stage', description: 'Change a deal stage with Cortex Agent-attributed history. Requires Cortex approval.', inputSchema: object({ id, stage, closedReason: text }, ['id', 'stage']) },
  { name: 'attach_deal_contact', description: 'Attach a contact to a deal. Requires Cortex approval.', inputSchema: object({ dealId: id, contactId: id, role: { type: ['string', 'null'], maxLength: 80 } }, ['dealId', 'contactId']) },
  { name: 'detach_deal_contact', description: 'Detach a contact from a deal. Requires Cortex approval.', inputSchema: object({ dealId: id, contactId: id }, ['dealId', 'contactId']) },
  { name: 'create_activity', description: 'Create a Cortex Agent-attributed note, call, email, meeting, or task about at least one CRM record. Requires Cortex approval.', inputSchema: { ...object({ type: { enum: ['NOTE', 'CALL', 'EMAIL', 'MEETING', 'TASK'] }, subject: text, body: text, occurredAt: { type: 'string', format: 'date-time' }, dueAt: nullableDate, companyId: id, contactId: id, dealId: id }, ['type']), anyOf: [{ required: ['companyId'] }, { required: ['contactId'] }, { required: ['dealId'] }] } },
  { name: 'complete_task', description: 'Complete or reopen a CRM task. Requires Cortex approval.', inputSchema: object({ id, completed: { type: 'boolean' } }, ['id']) },
];
const tools = INSTALLED ? [...setupTools, ...recordTools] : setupTools;
const names = new Set(tools.map((tool) => tool.name));

const server = new Server({ name: 'crm', version: '1.0.0' }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  if (!names.has(request.params.name)) throw new Error('CRM tool is not allowlisted.');
  const capability = await turnCapability(request.params._meta);
  const response = await fetch(URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-cortex-crm-token': capability.token,
      'x-cortex-crm-session': capability.sessionId,
      'x-cortex-crm-turn': capability.turnId,
    },
    body: JSON.stringify({ tool: request.params.name, arguments: request.params.arguments ?? {} }),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.ok !== true) throw new Error(payload?.error || `CRM bridge failed (${response.status}).`);
  return { content: [{ type: 'text', text: JSON.stringify(payload.result) }] };
});
await server.connect(new StdioServerTransport());
