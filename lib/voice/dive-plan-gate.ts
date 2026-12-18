// Dive (Skydive-style voice computer-use) plan gate: the Dive button opens
// only when the ChatGPT plan name contains "pro" (pro, prolite, promax, ...).
// The plan comes from the live quota snapshot (`account/rateLimits/read` →
// `plan_type`), never guessed. Anything else, including unknown/missing,
// fails closed: the button disables with a reason.
export type ChatGptPlan = string | null | undefined;

export function isDivePlanEligible(planType: ChatGptPlan): boolean {
  if (typeof planType !== 'string') return false;
  return planType.toLowerCase().includes('pro');
}
