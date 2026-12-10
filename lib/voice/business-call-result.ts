import type { CampaignOwner } from '@/lib/local-concierge/types';

export const BUSINESS_CALL_RESULT_NAMESPACE = 'cortex_business_call' as const;
export const BUSINESS_CALL_COMPLETE_TOOL = 'complete_call' as const;

export type BusinessCallOutcome = 'completed' | 'declined' | 'wrong_number' | 'inconclusive';

export interface BusinessCallResult {
  owner: CampaignOwner;
  campaignId: string;
  attemptId: string;
  outcome: BusinessCallOutcome;
  /** Bounded model summary, never a transcript. */
  summary: string;
  createdAt: number;
}

const REGISTRY_KEY = '__cortexLocalConciergeBusinessCallResults';
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const CONTROL = /[\p{Cc}\p{Cf}]/u;
const MAX_RESULTS = 128;
const RESULT_TTL_MS = 10 * 60_000;
const OUTCOMES = new Set<BusinessCallOutcome>(['completed', 'declined', 'wrong_number', 'inconclusive']);

function registry(): Map<string, BusinessCallResult> {
  const root = globalThis as typeof globalThis & {
    [REGISTRY_KEY]?: Map<string, BusinessCallResult>;
  };
  root[REGISTRY_KEY] ||= new Map<string, BusinessCallResult>();
  return root[REGISTRY_KEY]!;
}

function key(owner: CampaignOwner, campaignId: string, attemptId: string): string {
  return `${owner.provider}\u0000${owner.sessionId}\u0000${campaignId}\u0000${attemptId}`;
}

function prune(now = Date.now()): void {
  const values = registry();
  for (const [entryKey, result] of values) {
    if (result.createdAt + RESULT_TTL_MS <= now) values.delete(entryKey);
  }
  if (values.size <= MAX_RESULTS) return;
  for (const [entryKey] of [...values.entries()]
    .sort((left, right) => left[1].createdAt - right[1].createdAt)
    .slice(0, values.size - MAX_RESULTS)) values.delete(entryKey);
}

function validOwner(owner: CampaignOwner): boolean {
  return !!owner
    && typeof owner.provider === 'string'
    && typeof owner.sessionId === 'string'
    && owner.sessionId.length > 0
    && owner.sessionId.length <= 512;
}

export const BUSINESS_CALL_RESULT_TOOLS = Object.freeze([{
  type: 'namespace',
  name: BUSINESS_CALL_RESULT_NAMESPACE,
  description: 'Finish the current approved phone conversation with a bounded result.',
  tools: [{
    type: 'function',
    name: BUSINESS_CALL_COMPLETE_TOOL,
    description: 'Use only when you independently decide the current approved phone conversation has reached its conclusion. Say a brief goodbye first, then call this exactly once as your final action. Provide a concise factual summary, never a verbatim transcript.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        outcome: { type: 'string', enum: ['completed', 'declined', 'wrong_number', 'inconclusive'] },
        summary: { type: 'string', minLength: 1, maxLength: 600 },
      },
      required: ['outcome', 'summary'],
    },
  }],
}]);

export function recordBusinessCallResult(input: BusinessCallResult): BusinessCallResult {
  const summary = typeof input.summary === 'string' ? input.summary.trim().replace(/\s+/g, ' ') : '';
  if (!validOwner(input.owner)
    || !ID.test(input.campaignId)
    || !ID.test(input.attemptId)
    || !OUTCOMES.has(input.outcome)
    || !summary
    || Array.from(summary).length > 600
    || CONTROL.test(summary)) {
    throw Object.assign(new Error('The business-call result is invalid.'), {
      code: 'local_concierge_business_result_invalid',
    });
  }
  const result = Object.freeze({
    owner: Object.freeze({ ...input.owner }),
    campaignId: input.campaignId,
    attemptId: input.attemptId,
    outcome: input.outcome,
    summary,
    createdAt: Number.isSafeInteger(input.createdAt) ? input.createdAt : Date.now(),
  });
  prune(result.createdAt);
  const resultKey = key(result.owner, result.campaignId, result.attemptId);
  if (!registry().has(resultKey)) registry().set(resultKey, result);
  return registry().get(resultKey)!;
}

export function consumeBusinessCallResult(input: {
  owner: CampaignOwner;
  campaignId: string;
  attemptId: string;
  now?: number;
}): BusinessCallResult | null {
  prune(input.now);
  const resultKey = key(input.owner, input.campaignId, input.attemptId);
  const result = registry().get(resultKey) || null;
  if (result) registry().delete(resultKey);
  return result;
}

/** Read without consuming so the host can finish media teardown and verify
 * native Phone hangup before making the one-use result irreversible. */
export function readBusinessCallResult(input: {
  owner: CampaignOwner;
  campaignId: string;
  attemptId: string;
  now?: number;
}): BusinessCallResult | null {
  prune(input.now);
  return registry().get(key(input.owner, input.campaignId, input.attemptId)) || null;
}

export function revokeBusinessCallResult(input: {
  owner: CampaignOwner;
  campaignId: string;
  attemptId: string;
}): void {
  registry().delete(key(input.owner, input.campaignId, input.attemptId));
}
