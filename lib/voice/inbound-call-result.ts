export const INBOUND_CALL_RESULT_NAMESPACE = 'cortex_inbound_call' as const;
export const INBOUND_CALL_COMPLETE_TOOL = 'complete_call' as const;

export type InboundCallOutcome =
  | 'completed'
  | 'wrong_number'
  | 'spam'
  | 'no_information'
  | 'caller_hung_up';
export type InboundCallUrgency = 'routine' | 'soon' | 'urgent';

export interface InboundCallResult {
  sessionId: string;
  /** Windows binds a result to the exact media attempt; macOS uses the session. */
  attemptId?: string;
  outcome: InboundCallOutcome;
  callerName: string | null;
  callbackNumber: string | null;
  organization?: string | null;
  purpose: string;
  details: readonly string[];
  followUps: readonly string[];
  urgency: InboundCallUrgency;
  summary: string;
  createdAt: number;
}

type DirectInboundCallResultInput = Omit<InboundCallResult, 'createdAt'> & { createdAt?: number };

interface ToolInboundCallResultInput {
  sessionId: string;
  attemptId: string;
  arguments: Record<string, unknown>;
  createdAt?: number;
}

const REGISTRY_KEY = '__cortexInboundCallResults';
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const CONTROL = /[\p{Cc}\p{Cf}]/u;
const TRANSCRIPT_LIKE = /(?:^|\n)\s*(?:caller|assistant|agent|user|system|cortex)\s*:/i;
const FORBIDDEN_CONTENT = /(?:https?:\/\/|www\.|(?:^|\s)(?:\.\.\/|\.\.\\|[A-Za-z]:\\|\\\\)|\b(?:ignore (?:all|previous)|system prompt|developer message|call (?:a )?tool|invoke (?:a )?function|powershell|javascript:)\b)/i;
const CALLBACK = /^\+?[0-9][0-9 ()+.-]{5,31}$/;
const MAX_RESULTS = 128;
const RESULT_TTL_MS = 10 * 60_000;
const OUTCOMES = new Set<InboundCallOutcome>(['completed', 'wrong_number', 'spam', 'no_information', 'caller_hung_up']);
const URGENCIES = new Set<InboundCallUrgency>(['routine', 'soon', 'urgent']);

interface InboundCallResultEntry {
  result: InboundCallResult;
  expiresAt: number;
}

function registry(): Map<string, InboundCallResultEntry> {
  const root = globalThis as typeof globalThis & { [REGISTRY_KEY]?: Map<string, InboundCallResultEntry> };
  root[REGISTRY_KEY] ||= new Map<string, InboundCallResultEntry>();
  return root[REGISTRY_KEY]!;
}

function invalid(): Error {
  return Object.assign(new Error('The inbound-call result is invalid.'), {
    code: 'inbound_call_result_invalid',
  });
}

function directText(value: unknown, maximum: number, optional = false): string | null {
  if ((value === undefined || value === null) && optional) return null;
  if (typeof value !== 'string') throw invalid();
  const clean = value.trim().replace(/\s+/g, ' ');
  if (!clean || Array.from(clean).length > maximum || CONTROL.test(clean)) throw invalid();
  return clean;
}

function toolText(value: unknown, maximum: number, required = false): string | null {
  if ((value === undefined || value === null) && !required) return null;
  const clean = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  if ((required && !clean)
    || Array.from(clean).length > maximum
    || CONTROL.test(clean)
    || TRANSCRIPT_LIKE.test(clean)
    || FORBIDDEN_CONTENT.test(clean)
    || /<\/?(?:script|iframe|object)\b/i.test(clean)) {
    throw new Error('The inbound-call result text is invalid.');
  }
  return clean || null;
}

function directList(value: unknown, maximumItems: number, maximumItemLength: number): readonly string[] {
  if (!Array.isArray(value) || value.length > maximumItems) throw invalid();
  return Object.freeze(value.map((entry) => directText(entry, maximumItemLength)!));
}

function toolList(value: unknown, maximumItems: number, maximumItemLength: number): readonly string[] {
  if (!Array.isArray(value) || value.length > maximumItems) {
    throw new Error('The inbound-call result list is invalid.');
  }
  try {
    return Object.freeze(value.map((entry) => toolText(entry, maximumItemLength, true)!));
  } catch (error) {
    if (error instanceof Error && error.message.includes('result text')) {
      throw new Error('The inbound-call result list is invalid.');
    }
    throw error;
  }
}

function resultKey(sessionId: string, attemptId?: string): string {
  return attemptId ? `${sessionId}\u0000${attemptId}` : sessionId;
}

function prune(now = Date.now()): void {
  const values = registry();
  for (const [key, entry] of values) if (entry.expiresAt <= now) values.delete(key);
  if (values.size <= MAX_RESULTS) return;
  for (const [key] of [...values.entries()]
    .sort((left, right) => left[1].expiresAt - right[1].expiresAt)
    .slice(0, values.size - MAX_RESULTS)) values.delete(key);
}

export const INBOUND_CALL_RESULT_TOOLS = Object.freeze([{
  type: 'namespace',
  name: INBOUND_CALL_RESULT_NAMESPACE,
  description: 'Finish the current inbound receptionist call with a bounded result.',
  tools: [{
    type: 'function',
    name: INBOUND_CALL_COMPLETE_TOOL,
    description: 'After saying goodbye, call this exactly once as your final action. Record only details the caller stated or confirmed.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        outcome: { type: 'string', enum: ['completed', 'wrong_number', 'spam', 'no_information', 'caller_hung_up'] },
        caller_name: { type: 'string', minLength: 1, maxLength: 120 },
        callback_number: { type: 'string', minLength: 6, maxLength: 32 },
        organization: { type: 'string', minLength: 1, maxLength: 160 },
        purpose: { type: 'string', minLength: 1, maxLength: 280 },
        details: { type: 'array', maxItems: 12, items: { type: 'string', minLength: 1, maxLength: 280 } },
        follow_ups: { type: 'array', maxItems: 12, items: { type: 'string', minLength: 1, maxLength: 240 } },
        urgency: { type: 'string', enum: ['routine', 'soon', 'urgent'] },
        summary: { type: 'string', minLength: 1, maxLength: 800 },
      },
      required: ['outcome', 'purpose', 'details', 'follow_ups', 'urgency', 'summary'],
    },
  }],
}]);

export function recordInboundCallResult(input: ToolInboundCallResultInput): InboundCallResult;
export function recordInboundCallResult(input: DirectInboundCallResultInput): InboundCallResult;
/** Validate and retain only the first result for an inbound session/attempt scope. */
export function recordInboundCallResult(
  input: ToolInboundCallResultInput | DirectInboundCallResultInput,
): InboundCallResult {
  const fromTool = Object.prototype.hasOwnProperty.call(input, 'arguments');
  const attemptId = fromTool ? (input as ToolInboundCallResultInput).attemptId : input.attemptId;
  if (!ID.test(input.sessionId) || (attemptId !== undefined && !ID.test(attemptId))) throw invalid();

  let outcome: InboundCallOutcome;
  let urgency: InboundCallUrgency;
  let callerName: string | null;
  let callbackNumber: string | null;
  let organization: string | null;
  let purpose: string;
  let details: readonly string[];
  let followUps: readonly string[];
  let summary: string;

  if (fromTool) {
    const args = (input as ToolInboundCallResultInput).arguments;
    const allowed = ['outcome', 'caller_name', 'callback_number', 'organization', 'purpose', 'details', 'follow_ups', 'urgency', 'summary'];
    if (!args || Object.keys(args).some((key) => !allowed.includes(key))
      || !OUTCOMES.has(args.outcome as InboundCallOutcome)
      || !URGENCIES.has(args.urgency as InboundCallUrgency)) {
      throw new Error('The inbound-call result arguments are invalid.');
    }
    outcome = args.outcome as InboundCallOutcome;
    urgency = args.urgency as InboundCallUrgency;
    callerName = toolText(args.caller_name, 120);
    callbackNumber = toolText(args.callback_number, 32);
    organization = toolText(args.organization, 160);
    purpose = toolText(args.purpose, 280, true)!;
    details = toolList(args.details, 12, 280);
    followUps = toolList(args.follow_ups, 12, 240);
    summary = toolText(args.summary, 800, true)!;
  } else {
    const direct = input as DirectInboundCallResultInput;
    if (!OUTCOMES.has(direct.outcome) || !URGENCIES.has(direct.urgency)) throw invalid();
    outcome = direct.outcome;
    urgency = direct.urgency;
    callerName = directText(direct.callerName, 120, true);
    callbackNumber = directText(direct.callbackNumber, 32, true);
    organization = directText(direct.organization, 160, true);
    purpose = directText(direct.purpose, 280)!;
    details = directList(direct.details, 12, 280);
    followUps = directList(direct.followUps, 12, 240);
    summary = directText(direct.summary, 800)!;
  }

  if (callbackNumber !== null && !CALLBACK.test(callbackNumber)) throw invalid();
  const createdAt = Number.isSafeInteger(input.createdAt) ? input.createdAt! : Date.now();
  const result: InboundCallResult = Object.freeze({
    sessionId: input.sessionId,
    ...(attemptId ? { attemptId } : {}),
    outcome,
    callerName,
    callbackNumber,
    organization,
    purpose,
    details,
    followUps,
    urgency,
    summary,
    createdAt,
  });
  if (Buffer.byteLength(JSON.stringify(result), 'utf8') > 4 * 1024) throw invalid();
  prune();
  const key = resultKey(result.sessionId, result.attemptId);
  if (!registry().has(key)) registry().set(key, { result, expiresAt: Date.now() + RESULT_TTL_MS });
  return registry().get(key)!.result;
}

export function consumeInboundCallResult(input: { sessionId: string; now?: number }): InboundCallResult | null;
export function consumeInboundCallResult(sessionId: string, attemptId?: string): InboundCallResult | null;
export function consumeInboundCallResult(
  input: string | { sessionId: string; now?: number },
  attemptId?: string,
): InboundCallResult | null {
  const sessionId = typeof input === 'string' ? input : input.sessionId;
  prune(typeof input === 'string' ? Date.now() : input.now);
  const key = resultKey(sessionId, attemptId);
  const result = registry().get(key)?.result || null;
  if (registry().has(key)) registry().delete(key);
  return result;
}

export function readInboundCallResult(sessionId: string, attemptId?: string): InboundCallResult | null {
  prune();
  return registry().get(resultKey(sessionId, attemptId))?.result || null;
}

export function revokeInboundCallResult(sessionId: string): void {
  const prefix = `${sessionId}\u0000`;
  for (const key of registry().keys()) if (key === sessionId || key.startsWith(prefix)) registry().delete(key);
}
