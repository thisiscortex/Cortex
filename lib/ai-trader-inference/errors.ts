import type { AiTraderHoldCode } from './types';

export type AiTraderInferenceErrorKind =
  | 'missing'
  | 'signed_out'
  | 'quota_exhausted'
  | 'input_too_large'
  | 'unsupported_model'
  | 'policy_blocked'
  | 'schema_unsupported'
  | 'timeout'
  | 'cancelled'
  | 'tool_attempted'
  | 'invalid_output'
  | 'provider_error';

export class AiTraderInferenceError extends Error {
  constructor(
    readonly kind: AiTraderInferenceErrorKind,
    message: string,
    readonly details?: { event?: string; exitCode?: number | null },
  ) {
    super(sanitizeProviderMessage(message));
    this.name = 'AiTraderInferenceError';
  }
}

export function sanitizeProviderMessage(value: unknown): string {
  const text = value instanceof Error ? value.message : String(value || 'Provider request failed.');
  return text
    .replace(/((?:api|secret|token|password|credential|private)[-_ ]?(?:key)?\s*[:=]\s*)\S+/gi, '$1[redacted]')
    .replace(/\b(?:0x)?[0-9a-fA-F]{64}\b/g, '[redacted-private-key]')
    .replace(/(?:\/Users\/|\/home\/|[A-Z]:\\Users\\)[^\s"']+/g, '[local path]')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, 500) || 'Provider request failed.';
}

export function classifyProviderFailure(value: unknown): AiTraderInferenceError {
  if (value instanceof AiTraderInferenceError) return value;
  const coded = value as Error & { code?: string; killed?: boolean; signal?: string; status?: number };
  const text = `${coded?.message || value || ''}`;
  if (coded?.code === 'ENOENT' || /ENOENT|command not found|no such file/i.test(text)) {
    return new AiTraderInferenceError('missing', 'The provider CLI is not installed.');
  }
  if (coded?.code === 'ETIMEDOUT' || coded?.killed || /timed?\s*out|deadline exceeded/i.test(text)) {
    return new AiTraderInferenceError('timeout', 'The provider request timed out.');
  }
  if (/not logged in|not signed in|unauthenticated|authentication required|login required|run .* login|\b401\b|could not parse.{0,40}authentication token|invalid.{0,24}(?:authentication|access) token|try signing in again/i.test(text)) {
    return new AiTraderInferenceError('signed_out', 'The provider CLI authentication was rejected. Sign in again, then retry.');
  }
  if (/quota|rate.?limit|too many requests|insufficient credits|usage limit|billing limit/i.test(text)) {
    return new AiTraderInferenceError('quota_exhausted', 'The provider reported a quota or rate limit.');
  }
  if (/context.{0,20}(?:large|length)|input.{0,20}(?:large|limit)|request too large/i.test(text)) {
    return new AiTraderInferenceError('input_too_large', 'The analysis input is too large for this provider.');
  }
  if (/unknown model|model not found|unsupported model|does not have access to model/i.test(text)) {
    return new AiTraderInferenceError('unsupported_model', 'The selected model is not available to this provider account.');
  }
  if (/organization.{0,80}(?:disabled|blocked)|access.{0,80}(?:disabled|blocked).{0,40}(?:policy|organization)|policy.{0,80}(?:disabled|blocked)|\b403\b.{0,80}(?:disabled|policy|organization)/i.test(text)) {
    return new AiTraderInferenceError('policy_blocked', 'The provider account or organization policy blocks CLI model access.');
  }
  return new AiTraderInferenceError('provider_error', sanitizeProviderMessage(text));
}

export function holdCodeForError(error: AiTraderInferenceError): AiTraderHoldCode {
  if (error.kind === 'timeout') return 'provider_timeout';
  if (error.kind === 'cancelled') return 'cancelled';
  if (error.kind === 'quota_exhausted') return 'quota_exhausted';
  if (error.kind === 'tool_attempted') return 'tool_attempted';
  if (error.kind === 'input_too_large') return 'input_too_large';
  if (error.kind === 'invalid_output' || error.kind === 'schema_unsupported') return 'invalid_output';
  return 'provider_error';
}
