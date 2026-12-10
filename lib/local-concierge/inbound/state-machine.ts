/**
 * Inbound calls are intentionally not campaigns.  They have no selected
 * target, discovery, commitment, or outbound authority, so their lifecycle is
 * kept in this small total state table instead of widening CampaignStatus.
 */
export type InboundCallStatus =
  | 'armed'
  | 'ringing'
  | 'answering'
  | 'connected'
  | 'wrapping_up'
  | 'completed'
  | 'missed'
  | 'failed';

export type InboundCallTransitionEvent =
  | 'ring_detected'
  | 'answer_issued'
  | 'connected'
  | 'begin_wrap_up'
  | 'complete'
  | 'miss'
  | 'fail';

export interface InboundCallTransition {
  from: InboundCallStatus;
  to: InboundCallStatus;
  event: InboundCallTransitionEvent;
}

export class InboundCallTransitionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InboundCallTransitionError';
  }
}

const TABLE: Readonly<Record<Exclude<InboundCallTransitionEvent, 'fail'>, Partial<Record<InboundCallStatus, InboundCallStatus>>>> = {
  ring_detected: { armed: 'ringing' },
  answer_issued: { ringing: 'answering' },
  connected: { answering: 'connected' },
  begin_wrap_up: { connected: 'wrapping_up' },
  complete: { wrapping_up: 'completed' },
  miss: { ringing: 'missed', answering: 'missed' },
};

/** Missing table rows are refusals: this function never infers an advance. */
export function resolveInboundCallTransition(input: {
  status: InboundCallStatus;
  event: InboundCallTransitionEvent;
}): InboundCallTransition {
  if (input.event === 'fail') {
    if (input.status === 'completed' || input.status === 'missed' || input.status === 'failed') {
      throw new InboundCallTransitionError('A terminal inbound call cannot fail retroactively.');
    }
    return { from: input.status, to: 'failed', event: input.event };
  }
  const to = TABLE[input.event][input.status];
  if (!to) {
    throw new InboundCallTransitionError(
      `Inbound call event ${input.event} is not allowed while the session is ${input.status}.`,
    );
  }
  return { from: input.status, to, event: input.event };
}

export function isTerminalInboundCallStatus(status: InboundCallStatus): boolean {
  return status === 'completed' || status === 'missed' || status === 'failed';
}
