// Sends an in-app "Send feedback" report to the hosted thisiscortex endpoint,
// which posts it to the team's Slack channel. The local server builds the
// transcript itself (the same Markdown as the session export) so the renderer
// only sends the user's description.

import os from 'os';
import { getEngine } from '@/lib/engines';
import type { EngineKind } from '@/lib/engines/types';
import { buildSessionTranscriptExport, renderSessionTranscriptMarkdown } from '@/lib/session-export';
import { listSubagents } from '@/lib/subagents';
import { isSubagentProvider } from '@/lib/subagent-support';
import { ACTIVE_PRODUCT_PROFILE } from '@/lib/product/profile';
import buildVersion from '@/version.json';

/** Sent by the renderer; see the feedback route. */
export const SESSION_FEEDBACK_INTENT_HEADER = 'x-cortex-feedback';
export const MAX_FEEDBACK_DESCRIPTION_CHARS = 5_000;
// The hosted route accepts up to 500k chars in a 1 MB body; stay under both.
export const MAX_FEEDBACK_TRANSCRIPT_CHARS = 450_000;
const HOSTED_TIMEOUT_MS = 30_000;

export class SessionFeedbackError extends Error {
  constructor(readonly code: string, message: string, readonly status: number) {
    super(message);
  }
}

export type SessionFeedbackInput = {
  provider: EngineKind;
  slug: string;
  sessionId: string;
  description: string;
  includeTranscript: boolean;
};

export type SessionFeedbackResult = { transcriptAttached: boolean };

export function feedbackEndpoint(): string {
  return process.env.CORTEX_FEEDBACK_URL
    || `${(process.env.SHOP_WEBSITE_URL || 'https://www.thisiscortex.com').replace(/\/$/, '')}/api/feedback`;
}

/** Keeps the end of an oversized transcript: that is where the problem usually is. */
export function clampTranscript(markdown: string): string {
  if (markdown.length <= MAX_FEEDBACK_TRANSCRIPT_CHARS) return markdown;
  const omitted = markdown.length - MAX_FEEDBACK_TRANSCRIPT_CHARS;
  return `…(${omitted} earlier characters omitted)\n\n${markdown.slice(-MAX_FEEDBACK_TRANSCRIPT_CHARS)}`;
}

function sessionTranscriptMarkdown(provider: EngineKind, slug: string, sessionId: string): string {
  const conversation = getEngine(provider).readSession(slug, sessionId, { full: true });
  if (isSubagentProvider(provider)) conversation.subagents = listSubagents(provider, slug, sessionId);
  const document = buildSessionTranscriptExport({ conversation, provider, projectSlug: slug, sessionId });
  return renderSessionTranscriptMarkdown(document);
}

function appVersion(): string {
  return buildVersion.tag || 'dev';
}

const HOSTED_ERROR_MESSAGES: Record<string, string> = {
  rate_limited: 'Too many feedback reports were sent. Wait a minute and try again.',
  server_misconfigured: 'Feedback is temporarily unavailable.',
  field_too_long: 'The description is too long.',
  payload_too_large: 'The report is too large to send.',
};

export async function sendSessionFeedback(input: SessionFeedbackInput): Promise<SessionFeedbackResult> {
  const description = input.description.trim();
  if (!description) throw new SessionFeedbackError('missing_description', 'Describe the issue.', 400);
  if (description.length > MAX_FEEDBACK_DESCRIPTION_CHARS) {
    throw new SessionFeedbackError('field_too_long', HOSTED_ERROR_MESSAGES.field_too_long, 413);
  }

  let transcript: string | undefined;
  if (input.includeTranscript) {
    try {
      transcript = clampTranscript(sessionTranscriptMarkdown(input.provider, input.slug, input.sessionId));
    } catch (error) {
      console.error('[session-feedback] transcript read failed', {
        provider: input.provider,
        message: error instanceof Error ? error.message : String(error),
      });
      throw new SessionFeedbackError('transcript_unavailable', 'Could not read this session’s transcript.', 500);
    }
  }

  let response: Response;
  try {
    response = await fetch(feedbackEndpoint(), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        description,
        transcript,
        app: ACTIVE_PRODUCT_PROFILE.productName,
        appVersion: appVersion(),
        platform: `${os.platform()}-${os.arch()} ${os.release()}`,
        sessionId: `${input.provider}:${input.sessionId}`,
      }),
      cache: 'no-store',
      signal: AbortSignal.timeout(HOSTED_TIMEOUT_MS),
    });
  } catch {
    throw new SessionFeedbackError('feedback_unreachable', 'Could not reach the feedback service. Check your connection.', 502);
  }

  const data = await response.json().catch(() => ({})) as { ok?: boolean; error?: string; transcriptAttached?: boolean };
  if (!response.ok || data.ok !== true) {
    const code = typeof data.error === 'string' ? data.error : 'feedback_rejected';
    const status = response.status === 429 ? 429 : 502;
    throw new SessionFeedbackError(code, HOSTED_ERROR_MESSAGES[code] || 'The feedback could not be sent.', status);
  }
  return { transcriptAttached: data.transcriptAttached === true };
}
