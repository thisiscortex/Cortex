import type { useGmailAutoReply } from './useGmailAutoReply';

type Translate = (key: string, values?: Record<string, string>) => string;

export const GMAIL_STATUS_COLOR = { on: '#3DDC97', idle: 'var(--cortex-text-2)', warn: '#F5A524' };

/**
 * What the sidebar row and the settings dialog both say about Gmail
 * Auto-Reply, so the two can never disagree: the status line, whether it can
 * be turned on, and whether Start should send the user to settings instead.
 */
export function gmailStatus(gmail: ReturnType<typeof useGmailAutoReply>, t: Translate) {
  const { state, rules, error } = gmail;
  const connection = state?.connection;
  const account = connection?.account ?? state?.account ?? null;
  const ready = Boolean(connection?.connected && connection.canSend);
  const hasRules = rules.some((rule) => rule.text.trim());
  const failing = Boolean(error || state?.error);
  const label = !state
    ? { text: t(error ? 'requestError' : 'loading'), color: GMAIL_STATUS_COLOR.idle }
    : !connection?.connected
      ? { text: t(state.source === 'connector' ? 'stateNotConnectedConnector' : 'stateNotConnected'), color: GMAIL_STATUS_COLOR.warn }
      : !connection.canSend
        ? { text: t('stateNeedsSend'), color: GMAIL_STATUS_COLOR.warn }
        : state.enabled
          ? failing
            ? { text: t('stateOnWithError'), color: GMAIL_STATUS_COLOR.warn }
            : { text: t('stateOn', { account: account ?? '' }), color: GMAIL_STATUS_COLOR.on }
          : { text: t('stateOff', { account: account ?? '' }), color: GMAIL_STATUS_COLOR.idle };
  return { label, account, ready, hasRules, failing, canStart: ready && hasRules };
}
