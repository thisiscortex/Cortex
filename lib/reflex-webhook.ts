/**
 * The Cortex Reflex webhook, shared by the sidebar's "copy curl" modal and the
 * messenger MCP tools. The secret is a client-shipped integration constant (it
 * is in every Cortex build and shown in the modal), not a per-user credential;
 * see docs/FEATURES.md (Cortex Reflex).
 */
export type ReflexProvider = 'claude' | 'codex' | 'local';

export const RESUME_WEBHOOK_URL = 'https://www.thisiscortex.com/api/resume-webhook';
export const RESUME_WEBHOOK_SECRET = 'oZqqN7e4uDez22RiFGiP7bi6yEdIm2kJko0tBHGrO5Q=';

export type ResumeWebhookPayload<P extends string = string> = {
  session_id: string;
  event_id: string;
  email: string;
  provider: P;
  message: string;
};

export type ResumeWebhookDetails<P extends string = string> = {
  url: string;
  payload: ResumeWebhookPayload<P>;
  curl: string;
};

export const DEFAULT_REFLEX_TEST_MESSAGE = 'Reply with the word pong only.';

export function buildResumeWebhookDetails<P extends string>(
  email: string,
  provider: P,
  sessionId?: string | null,
  options: { message?: string; eventId?: string } = {},
): ResumeWebhookDetails<P> {
  const payload: ResumeWebhookPayload<P> = {
    session_id: sessionId || `YOUR_LOCAL_${provider.toUpperCase()}_SESSION_ID`,
    event_id: options.eventId || 'manual-test-1',
    email,
    provider,
    message: options.message || DEFAULT_REFLEX_TEST_MESSAGE,
  };
  const curl = [
    `curl -X POST "${RESUME_WEBHOOK_URL}" \\`,
    '  -H "content-type: application/json" \\',
    `  -H "x-webhook-secret: ${RESUME_WEBHOOK_SECRET}" \\`,
    `  -d '${JSON.stringify(payload, null, 2)}'`,
  ].join('\n');
  return { url: RESUME_WEBHOOK_URL, payload, curl };
}
