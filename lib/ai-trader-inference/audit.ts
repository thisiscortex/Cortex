import type { AiTraderInferenceAudit } from './types';

const MAX_AUDIT_ROWS = 200;
const auditRows: AiTraderInferenceAudit[] = [];

export function recordAiTraderAudit(row: AiTraderInferenceAudit): void {
  auditRows.unshift({ ...row });
  if (auditRows.length > MAX_AUDIT_ROWS) auditRows.length = MAX_AUDIT_ROWS;
}

export function listAiTraderAudit(): AiTraderInferenceAudit[] {
  return auditRows.map((row) => ({ ...row }));
}
