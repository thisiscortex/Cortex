import type { VoiceNarrationVerbosity } from './types';

export interface VoiceApprovalRequest {
  kind: 'command' | 'file' | 'tool' | 'plan';
  title: string;
  command?: string;
  reason?: string;
}

export type VoiceApprovalReply = 'allow' | 'deny' | 'approve_all' | 'cancel' | 'retry';
export type VoiceApprovalStage = 'action' | 'approve-all-confirmation';

const DESTRUCTIVE = /(?:\brm\b|\bunlink\b|\bdelete\b|\bdrop\b|\btruncate\b|force[- ]?push|git\s+push\s+--force|\bformat\b)/i;

export function isVoiceApprovalDestructive(approval: VoiceApprovalRequest): boolean {
  return DESTRUCTIVE.test([approval.title, approval.command, approval.reason].filter(Boolean).join(' '));
}

/** Only committed, deliberate confirmation phrases may allow an operation. */
export function parseVoiceApprovalReply(
  transcript: string,
  _language: string,
  confidence?: number,
  stage: VoiceApprovalStage = 'action',
  destructive = false,
): VoiceApprovalReply {
  const spoken = transcript.trim().toLocaleLowerCase();
  if (stage === 'approve-all-confirmation') {
    const cancel = /^cancel(?:[.! ]*)$/u;
    if (cancel.test(spoken) && typeof confidence === 'number' && confidence >= 0.4) return 'cancel';
    const confirmAll = /^(?:confirm approve all)(?:[.! ]*)$/u;
    return confirmAll.test(spoken) && typeof confidence === 'number' && confidence >= 0.72
      ? 'approve_all'
      : 'retry';
  }
  const deny = /^(?:deny|cancel|do not approve|don't approve)(?:[.! ]*)$/u;
  if (deny.test(spoken) && typeof confidence === 'number' && confidence >= 0.4) return 'deny';
  const approveAll = /^(?:approve all)(?:[.! ]*)$/u;
  if (approveAll.test(spoken) && typeof confidence === 'number' && confidence >= 0.72) return 'approve_all';
  const confirm = /^(?:confirm|confirm approval)(?:[.! ]*)$/u;
  return !destructive && confirm.test(spoken) && typeof confidence === 'number' && confidence >= 0.72
    ? 'allow'
    : 'retry';
}

export function voiceApproveAllConfirmationPrompt(_language: string): string {
  return 'Confirm approve all for this conversation. Say “confirm approve all” or “cancel”.';
}

export function voiceApprovalPrompt(approval: VoiceApprovalRequest, _language: string): string {
  if (isVoiceApprovalDestructive(approval)) {
    return 'This request could change or delete data. One-step voice approval is disabled. Say “approve all” to begin two-step confirmation, “deny”, or use the card.';
  }
  return 'Cortex needs approval. Say “confirm” to allow once, “approve all”, or “deny”.';
}

export function narrationAllowsToolDetail(value: VoiceNarrationVerbosity): boolean {
  return value === 'normal' || value === 'detailed';
}
