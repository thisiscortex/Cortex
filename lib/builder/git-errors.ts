// git's own error message is only "git exited with 1"; the reason is on
// stderr. Builder surfaces that reason (token redacted) wherever a git step
// can fail in front of the user, so a failure says what to fix.

import { redact } from './core';
import { builderState } from './store';

export function withGitDetail(error: unknown): unknown {
  const stderr = String((error as { stderr?: string })?.stderr || '').trim();
  if (!stderr || !(error instanceof Error) || error.message.includes(': ')) return error;
  const auth = builderState().auth;
  const detail = redact(stderr, [auth?.accessToken]).split('\n').slice(-6).join(' ').slice(0, 500);
  const wrapped = new Error(`${error.message}: ${detail}`) as Error & { code?: unknown; stderr?: string };
  wrapped.code = (error as { code?: unknown }).code;
  wrapped.stderr = stderr;
  return wrapped;
}
