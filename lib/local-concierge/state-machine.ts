import type { CampaignStatus } from './types';
import { isTerminalCampaignStatus } from './types';

export type CampaignTransitionEvent =
  | 'require_input'
  | 'make_searchable'
  | 'start_search'
  | 'search_succeeded'
  | 'search_empty'
  | 'request_call_authority'
  | 'call_authority_granted'
  | 'start_running'
  | 'external_handoff_dispatched'
  | 'macos_handoff_preflight_blocked'
  | 'await_commit_decision'
  | 'confirm'
  | 'exhaust'
  | 'stop'
  | 'fail'
  | 'recover'
  | 'resume_after_recovery'
  | 'authority_revoked';

export interface CampaignTransition {
  from: CampaignStatus;
  to: CampaignStatus;
  event: CampaignTransitionEvent;
  /** `stop` on an already stopped campaign is intentionally idempotent. */
  idempotent: boolean;
  cleanup: 'none' | 'revoke_authority' | 'stop_active_attempt' | 'mark_recovery';
}

export class LocalConciergeTransitionError extends Error {
  constructor(
    message: string,
    readonly code = 'local_concierge_invalid_transition',
  ) {
    super(message);
    this.name = 'LocalConciergeTransitionError';
  }
}

type TransitionTarget = Omit<CampaignTransition, 'from' | 'event'>;

const status = (to: CampaignStatus, cleanup: CampaignTransition['cleanup'] = 'none'): TransitionTarget => ({
  to,
  idempotent: false,
  cleanup,
});

/**
 * Total per-event transition table. Missing rows are refusals, never an
 * inferred state advance. `stop` and `fail` are handled explicitly below so
 * they dominate every non-terminal state.
 */
const TABLE: Readonly<Record<Exclude<CampaignTransitionEvent, 'stop' | 'fail' | 'recover'>, Partial<Record<CampaignStatus, TransitionTarget>>>> = {
  require_input: { draft: status('needs_input'), searchable: status('needs_input') },
  make_searchable: { draft: status('searchable'), needs_input: status('searchable'), recovery_required: status('searchable', 'revoke_authority') },
  start_search: { searchable: status('searching') },
  search_succeeded: { searching: status('candidates_ready') },
  search_empty: { searching: status('exhausted') },
  request_call_authority: { candidates_ready: status('awaiting_call_authority') },
  call_authority_granted: { awaiting_call_authority: status('awaiting_call_authority', 'none') },
  start_running: { awaiting_call_authority: status('running') },
  external_handoff_dispatched: { running: status('handoff_dispatched') },
  // The Electron host proves it has not entered the adapter when it returns a
  // blocked manual-handoff preflight. Preserve the active authority so the
  // user may fix the local Phone setup and make a fresh final click.
  macos_handoff_preflight_blocked: { running: status('awaiting_call_authority') },
  await_commit_decision: { running: status('awaiting_commit_decision') },
  confirm: { running: status('confirmed', 'stop_active_attempt'), awaiting_commit_decision: status('confirmed', 'stop_active_attempt') },
  exhaust: { running: status('exhausted', 'stop_active_attempt'), candidates_ready: status('exhausted') },
  resume_after_recovery: { recovery_required: status('searchable', 'revoke_authority') },
  authority_revoked: {
    awaiting_call_authority: status('searchable', 'revoke_authority'),
    running: status('stopped', 'stop_active_attempt'),
    awaiting_commit_decision: status('stopped', 'stop_active_attempt'),
  },
};

export function resolveCampaignTransition(input: {
  status: CampaignStatus;
  event: CampaignTransitionEvent;
}): CampaignTransition {
  const { status: from, event } = input;
  if (event === 'stop') {
    if (from === 'stopped') return { from, to: 'stopped', event, idempotent: true, cleanup: 'revoke_authority' };
    if (isTerminalCampaignStatus(from)) {
      throw new LocalConciergeTransitionError('A terminal campaign cannot be stopped retroactively.', 'local_concierge_terminal_transition');
    }
    return { from, to: 'stopped', event, idempotent: false, cleanup: 'stop_active_attempt' };
  }
  if (event === 'fail') {
    if (from === 'failed') return { from, to: 'failed', event, idempotent: true, cleanup: 'stop_active_attempt' };
    if (isTerminalCampaignStatus(from)) {
      throw new LocalConciergeTransitionError('A terminal campaign cannot be failed retroactively.', 'local_concierge_terminal_transition');
    }
    return { from, to: 'failed', event, idempotent: false, cleanup: 'stop_active_attempt' };
  }
  if (event === 'recover') {
    if (from === 'recovery_required') return { from, to: from, event, idempotent: true, cleanup: 'mark_recovery' };
    if (isTerminalCampaignStatus(from)) {
      throw new LocalConciergeTransitionError('A terminal campaign does not require recovery.', 'local_concierge_terminal_transition');
    }
    return { from, to: 'recovery_required', event, idempotent: false, cleanup: 'mark_recovery' };
  }
  const target = TABLE[event][from];
  if (!target) {
    throw new LocalConciergeTransitionError(
      `Campaign event ${event} is not allowed while the campaign is ${from}.`,
    );
  }
  return { from, event, ...target };
}
