export const INSTALLED_APP_CONVERSATION_PREFIX = 'appconv:';

export function isInstalledAppConversationSessionId(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith(INSTALLED_APP_CONVERSATION_PREFIX)
    && /^[0-9a-f-]{36}$/i.test(value.slice(INSTALLED_APP_CONVERSATION_PREFIX.length));
}
