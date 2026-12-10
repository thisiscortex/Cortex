import { GMAIL_AUTO_REPLY_APP_ID as APP_ID } from '@/lib/gmail-auto-reply/app-id';
import { gmailAutoReplyControl } from '@/lib/gmail-auto-reply/control-registry';
import { HostCallError, type HostCallContext, type HostHandlers } from './capabilities';

/**
 * App API 1.23 — the first-party Gmail Auto-Reply add-on's control channel.
 *
 * The worker, the rules ledger and the Gmail token are host-owned
 * (`lib/gmail-auto-reply/`). This lets the add-on's MCP read status and change
 * configuration on the user's behalf; it never exposes a token, a raw message
 * body or the Gmail API itself. The method is a compatibility contract for one
 * app id, like the messenger session map (API 1.15), not a general mail
 * permission: another app that declares the permission is still refused.
 *
 * The add-on asks the user through Cortex's permission card before any write
 * that can send mail (enable, rules, provider); disabling needs no approval.
 */
const ACTIONS = new Set(['save', 'provider', 'enable', 'disable', 'check', 'resolve']);
const CONTROL_FIELDS = ['action', 'rules', 'provider', 'threadId', 'messageId'];

function owner(context: HostCallContext): void {
  if (context.appId !== APP_ID) {
    throw new HostCallError('Gmail Auto-Reply control is reserved for the Gmail Auto-Reply add-on.', 'forbidden', 403);
  }
}

// The runtime registers itself when it loads (Cortex starts it at boot, and
// the sidebar's status route loads it too); see control-registry.ts for why
// the bridge must not import it.
function runtime() {
  const control = gmailAutoReplyControl();
  if (!control) throw new HostCallError('Gmail Auto-Reply is still starting.', 'gmail_auto_reply_starting', 503);
  return control;
}

function failure(error: unknown): never {
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === 'string' && /^[a-z0-9_]{1,64}$/.test(code)) {
    throw new HostCallError('Gmail Auto-Reply refused the request.', code, 409);
  }
  throw new HostCallError('Gmail Auto-Reply is unavailable.', 'gmail_auto_reply_unavailable', 500);
}

export function appGmailAutoReplyHandlers(): HostHandlers {
  return {
    async 'gmailAutoReply.status'(params, context) {
      owner(context);
      if (Object.keys(params).length) throw new HostCallError('Status takes no parameters.', 'invalid_request', 400);
      const control = runtime();
      try {
        return await control.status();
      } catch (error) {
        return failure(error);
      }
    },
    async 'gmailAutoReply.control'(params, context) {
      owner(context);
      if (Object.keys(params).some((key) => !CONTROL_FIELDS.includes(key))) {
        throw new HostCallError('Unexpected Gmail Auto-Reply fields.', 'invalid_request', 400);
      }
      const action = params.action;
      if (typeof action !== 'string' || !ACTIONS.has(action)) {
        throw new HostCallError('Unknown Gmail Auto-Reply action.', 'invalid_action', 400);
      }
      const control = runtime();
      try {
        return await control.control(action, {
          rules: params.rules, provider: params.provider, threadId: params.threadId, messageId: params.messageId,
        });
      } catch (error) {
        return failure(error);
      }
    },
    // The thread journal (`<data>/gmail-autoreply/`): handled threads, or one
    // thread with excerpts of its mail. Read-only; email text is untrusted data.
    async 'gmailAutoReply.threads'(params, context) {
      owner(context);
      if (Object.keys(params).some((key) => !['threadId', 'limit'].includes(key))) {
        throw new HostCallError('Unexpected Gmail Auto-Reply thread fields.', 'invalid_request', 400);
      }
      const control = runtime();
      try {
        return await control.threads({ threadId: params.threadId, limit: params.limit });
      } catch (error) {
        return failure(error);
      }
    },
  };
}
