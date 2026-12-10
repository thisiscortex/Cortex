import type { Provider } from './types';
import { isAntigravityReadOnlySessionId } from './providerInfo';
import { isInstalledAppConversationSessionId } from '@/lib/installed-apps/conversation-id';
const appConversationReadOnly = (session: { sessionId: string }) => isInstalledAppConversationSessionId(session.sessionId);
const antigravityReadOnly = (session: { sessionId: string }) => isAntigravityReadOnlySessionId(session.sessionId) || appConversationReadOnly(session);
type SessionReadOnlyPolicy = false | typeof appConversationReadOnly;
const policies: Record<Provider, SessionReadOnlyPolicy> = {
  claude: appConversationReadOnly, codex: appConversationReadOnly, meta: appConversationReadOnly, local: appConversationReadOnly,
  antigravity: antigravityReadOnly, grok: appConversationReadOnly, kimi: appConversationReadOnly,
};
export const localSessionReadOnly = (provider: Provider): SessionReadOnlyPolicy => policies[provider];
