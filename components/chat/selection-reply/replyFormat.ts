import { stripBrowserMemory } from '@/lib/browser-memory';
import {
  stripInjectedRequestWrapper,
  stripRealtimeDelegationWrapper,
} from '@/lib/injected-messages';
import { normalizeReplyQuote } from '@/lib/selection-reply-format';
export {
  formatReply,
  formatStagedReplies,
  parseReplyPrefix,
  replyDisplayText,
} from '@/lib/selection-reply-format';
export type { ReplyPart } from '@/lib/selection-reply-format';
export function selectedReplyQuote(text: string): string {
  return normalizeReplyQuote(
    stripRealtimeDelegationWrapper(stripInjectedRequestWrapper(stripBrowserMemory(text))),
  );
}
