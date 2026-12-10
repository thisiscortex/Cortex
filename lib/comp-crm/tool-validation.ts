import type { CompCrmToolName } from './mcp';

const DEAL_STAGES = new Set([
  'DEMO_BOOKED', 'QUALIFIED_TO_BUY', 'UNQUALIFIED_TO_BUY',
  'DECISION_MAKER_BOUGHT_IN', 'CONTRACT_SENT', 'CLOSED_WON', 'CLOSED_LOST',
]);
const ACTIVITY_TYPES = new Set(['NOTE', 'CALL', 'EMAIL', 'MEETING', 'TASK']);
const ACTIVITY_FILTERS = new Set(['all', 'history', 'notes', 'upcoming', 'done', 'email', 'meetings']);
const MAX_AMOUNT_CENTS = 99_999_999_999_999;

function invalid(tool: string, detail: string): never {
  throw Object.assign(new Error(`Invalid ${tool} arguments: ${detail}`), { code: 'crm_arguments_invalid' });
}

function exact(tool: string, value: unknown, allowed: readonly string[], required: readonly string[] = []): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid(tool, 'an object is required.');
  const row = value as Record<string, unknown>;
  const unknown = Object.keys(row).find((key) => !allowed.includes(key));
  if (unknown) invalid(tool, `unknown field "${unknown}".`);
  const missing = required.find((key) => !(key in row));
  if (missing) invalid(tool, `field "${missing}" is required.`);
  return row;
}

function string(tool: string, row: Record<string, unknown>, key: string, options: { required?: boolean; min?: number; max?: number; nullable?: boolean } = {}): void {
  const value = row[key];
  if (value === undefined && !options.required) return;
  if (value === null && options.nullable) return;
  if (typeof value !== 'string') invalid(tool, `field "${key}" must be a string${options.nullable ? ' or null' : ''}.`);
  const length = (value as string).trim().length;
  if (length < (options.min ?? (options.required ? 1 : 0))) invalid(tool, `field "${key}" is too short.`);
  if (length > (options.max ?? 10_000)) invalid(tool, `field "${key}" is too long.`);
}

function id(tool: string, row: Record<string, unknown>, key: string, required = false, nullable = false): void {
  string(tool, row, key, { required, min: 1, max: 200, nullable });
}

function date(tool: string, row: Record<string, unknown>, key: string, nullable = false): void {
  if (row[key] === undefined || (nullable && row[key] === null)) return;
  string(tool, row, key, { max: 100 });
  if (!Number.isFinite(Date.parse(row[key] as string))) invalid(tool, `field "${key}" must be a valid date.`);
}

function amount(tool: string, row: Record<string, unknown>): void {
  const value = row.amountCents;
  if (value === undefined || value === null) return;
  if (!Number.isSafeInteger(value) || (value as number) < 0 || (value as number) > MAX_AMOUNT_CENTS) {
    invalid(tool, `field "amountCents" must be an integer from 0 to ${MAX_AMOUNT_CENTS}, or null.`);
  }
}

function nonEmptyUpdate(tool: string, value: unknown, allowed: readonly string[]): Record<string, unknown> {
  const data = exact(tool, value, allowed);
  if (!Object.keys(data).length) invalid(tool, 'field "data" must contain at least one allowed change.');
  return data;
}

function contactFields(tool: string, row: Record<string, unknown>, firstNameRequired = false): void {
  string(tool, row, 'firstName', { required: firstNameRequired, min: 1 });
  for (const key of ['lastName', 'phone', 'title', 'linkedinUrl', 'twitterUrl', 'githubUrl']) string(tool, row, key);
  string(tool, row, 'email', { max: 320 });
  if (typeof row.email === 'string' && row.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email)) invalid(tool, 'field "email" is not an email address.');
  id(tool, row, 'companyId', false, true);
}

function companyFields(tool: string, row: Record<string, unknown>, nameRequired = false): void {
  string(tool, row, 'name', { required: nameRequired, min: 1 });
  for (const key of ['domain', 'website', 'description', 'industry', 'city', 'stateCode', 'country', 'phone', 'email', 'linkedinUrl']) string(tool, row, key);
}

function dealFields(tool: string, row: Record<string, unknown>, create = false): void {
  string(tool, row, 'name', { required: create, min: 1 });
  string(tool, row, 'description', { nullable: true });
  id(tool, row, 'companyId', create);
  amount(tool, row);
  string(tool, row, 'currency', { min: 3, max: 3 });
  if (typeof row.currency === 'string' && !/^[A-Za-z]{3}$/.test(row.currency)) invalid(tool, 'field "currency" must be a three-letter code.');
  date(tool, row, 'expectedCloseDate', true);
  if (row.stage !== undefined && (typeof row.stage !== 'string' || !DEAL_STAGES.has(row.stage))) invalid(tool, 'field "stage" is not a supported deal stage.');
}

/** Validate the exact Cortex-exposed subset before any write approval or RPC. */
export function validateCompCrmToolArguments(tool: CompCrmToolName, value: unknown): Record<string, unknown> {
  if (tool === 'installation_status' || tool === 'configuration_readiness' || tool === 'runtime_status'
    || tool === 'test_model' || tool === 'install' || tool === 'start_runtime') return exact(tool, value, []);
  if (tool === 'search_records') {
    const row = exact(tool, value, ['query'], ['query']); string(tool, row, 'query', { required: true, min: 2, max: 200 }); return row;
  }
  if (tool === 'get_contact' || tool === 'get_company' || tool === 'get_deal') {
    const row = exact(tool, value, ['id'], ['id']); id(tool, row, 'id', true); return row;
  }
  if (tool === 'list_activities') {
    const row = exact(tool, value, ['companyId', 'contactId', 'dealId', 'filter', 'cursor', 'limit']);
    const anchors = ['companyId', 'contactId', 'dealId'].filter((key) => row[key] !== undefined);
    if (anchors.length !== 1) invalid(tool, 'exactly one of companyId, contactId, or dealId is required.');
    for (const key of ['companyId', 'contactId', 'dealId', 'cursor']) id(tool, row, key);
    if (row.filter !== undefined && (typeof row.filter !== 'string' || !ACTIVITY_FILTERS.has(row.filter))) invalid(tool, 'field "filter" is unsupported.');
    if (row.limit !== undefined && (!Number.isInteger(row.limit) || (row.limit as number) < 1 || (row.limit as number) > 100)) invalid(tool, 'field "limit" must be an integer from 1 to 100.');
    return row;
  }
  if (tool === 'create_contact') {
    const row = exact(tool, value, ['firstName', 'lastName', 'email', 'phone', 'title', 'companyId'], ['firstName']); contactFields(tool, row, true); return row;
  }
  if (tool === 'update_contact') {
    const row = exact(tool, value, ['id', 'data'], ['id', 'data']); id(tool, row, 'id', true);
    const data = nonEmptyUpdate(tool, row.data, ['firstName', 'lastName', 'email', 'phone', 'title', 'linkedinUrl', 'twitterUrl', 'githubUrl', 'companyId']); contactFields(tool, data); return row;
  }
  if (tool === 'create_company') {
    const row = exact(tool, value, ['name', 'domain'], ['name']); companyFields(tool, row, true); return row;
  }
  if (tool === 'update_company') {
    const row = exact(tool, value, ['id', 'data'], ['id', 'data']); id(tool, row, 'id', true);
    const data = nonEmptyUpdate(tool, row.data, ['name', 'domain', 'website', 'description', 'industry', 'city', 'stateCode', 'country', 'phone', 'email', 'linkedinUrl']); companyFields(tool, data); return row;
  }
  if (tool === 'create_deal') {
    const row = exact(tool, value, ['name', 'companyId', 'stage', 'amountCents', 'currency', 'expectedCloseDate'], ['name', 'companyId']); dealFields(tool, row, true); return row;
  }
  if (tool === 'update_deal') {
    const row = exact(tool, value, ['id', 'data'], ['id', 'data']); id(tool, row, 'id', true);
    const data = nonEmptyUpdate(tool, row.data, ['name', 'description', 'companyId', 'amountCents', 'currency', 'expectedCloseDate']); dealFields(tool, data); return row;
  }
  if (tool === 'set_deal_stage') {
    const row = exact(tool, value, ['id', 'stage', 'closedReason'], ['id', 'stage']); id(tool, row, 'id', true); dealFields(tool, row); string(tool, row, 'closedReason'); return row;
  }
  if (tool === 'attach_deal_contact') {
    const row = exact(tool, value, ['dealId', 'contactId', 'role'], ['dealId', 'contactId']); id(tool, row, 'dealId', true); id(tool, row, 'contactId', true); string(tool, row, 'role', { max: 80, nullable: true }); return row;
  }
  if (tool === 'detach_deal_contact') {
    const row = exact(tool, value, ['dealId', 'contactId'], ['dealId', 'contactId']); id(tool, row, 'dealId', true); id(tool, row, 'contactId', true); return row;
  }
  if (tool === 'create_activity') {
    const row = exact(tool, value, ['type', 'subject', 'body', 'occurredAt', 'dueAt', 'companyId', 'contactId', 'dealId'], ['type']);
    if (typeof row.type !== 'string' || !ACTIVITY_TYPES.has(row.type)) invalid(tool, 'field "type" is unsupported.');
    const anchors = ['companyId', 'contactId', 'dealId'].filter((key) => row[key] !== undefined);
    if (!anchors.length) invalid(tool, 'at least one companyId, contactId, or dealId is required.');
    for (const key of ['companyId', 'contactId', 'dealId']) id(tool, row, key);
    string(tool, row, 'subject'); string(tool, row, 'body'); date(tool, row, 'occurredAt'); date(tool, row, 'dueAt', true);
    if (row.type === 'TASK' && (typeof row.subject !== 'string' || !row.subject.trim())) invalid(tool, 'a task requires a subject.');
    return row;
  }
  const row = exact(tool, value, ['id', 'completed'], ['id']); id(tool, row, 'id', true);
  if (row.completed !== undefined && typeof row.completed !== 'boolean') invalid(tool, 'field "completed" must be boolean.');
  return row;
}
