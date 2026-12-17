// Dive (Skydive-style voice computer-use) plan gate: the Dive button opens
// only on an eligible ChatGPT subscription. The plan comes from the live
// quota snapshot (`account/rateLimits/read` → `plan_type`), never guessed.
// Unknown/missing plan fails closed: the button disables with a reason.
export const DIVE_ELIGIBLE_CHATGPT_PLANS = ['pro'] as const;

export type ChatGptPlan = string | null | undefined;

export function isDivePlanEligible(planType: ChatGptPlan): boolean {
  if (typeof planType !== 'string') return false;
  return (DIVE_ELIGIBLE_CHATGPT_PLANS as readonly string[]).includes(planType.trim().toLowerCase());
}
