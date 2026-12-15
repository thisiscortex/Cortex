import type { ChatMessage, ChatMessageUsage } from '@/lib/types';
import { useTranslations } from 'next-intl';
import { formatTokenCount, formatUsd } from './ContextWindowProgress';

export function MessageUsageMeta({ usage }: { usage: ChatMessageUsage }) {
  const t = useTranslations('chat');

  return (
    <div className="message-usage-meta" title={usageTitle(usage, t)}>
      <span>{formatTokenCount(usage.tokens.total)} {t('tokens')}</span>
      <span>{usage.costUsd == null ? t('usageUnpriced', { n: formatTokenCount(usage.unpricedTokens || usage.tokens.total) }) : formatUsd(usage.costUsd)}</span>
      {usage.estimated ? <span>{t('est')}</span> : null}
    </div>
  );
}

export function aggregateMessageUsage(messages: ChatMessage[]): ChatMessageUsage | null {
  const usageItems = messages.map((message) => message.usage).filter((usage): usage is ChatMessageUsage => !!usage);
  if (!usageItems.length) return null;

  const tokens = {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite5m: 0,
    cacheWrite1h: 0,
    cacheWrite: 0,
    total: 0,
  };
  let costUsd = 0;
  let hasPriced = false;
  let unpricedTokens = 0;
  let estimated = false;
  const models = new Set<string>();

  for (const usage of usageItems) {
    tokens.input += usage.tokens.input;
    tokens.output += usage.tokens.output;
    tokens.cacheRead += usage.tokens.cacheRead;
    tokens.cacheWrite5m += usage.tokens.cacheWrite5m;
    tokens.cacheWrite1h += usage.tokens.cacheWrite1h;
    tokens.cacheWrite += usage.tokens.cacheWrite;
    tokens.total += usage.tokens.total;
    if (usage.costUsd == null) {
      unpricedTokens += usage.unpricedTokens || usage.tokens.total;
    } else {
      costUsd += usage.costUsd;
      hasPriced = true;
    }
    if (usage.estimated) estimated = true;
    if (usage.model) models.add(usage.model);
  }

  return {
    model: models.size === 1 ? Array.from(models)[0] : undefined,
    tokens,
    costUsd: hasPriced ? costUsd : null,
    unpricedTokens,
    estimated: estimated || undefined,
  };
}

export function usageTitle(usage: ChatMessageUsage, t: ReturnType<typeof useTranslations<'chat'>>): string {
  const parts = [
    usage.model || '',
    t('usageTotal', { n: usage.tokens.total }),
    t('usageInput', { n: usage.tokens.input }),
    t('usageOutput', { n: usage.tokens.output }),
    usage.tokens.cacheRead ? t('usageCached', { n: usage.tokens.cacheRead }) : '',
    usage.tokens.cacheWrite ? t('usageWrite', { n: usage.tokens.cacheWrite }) : '',
    usage.costUsd == null ? t('usageUnknown') : t('usageCost', { n: formatUsd(usage.costUsd) }),
    usage.estimated ? t('usageEstimate') : '',
  ];
  return parts.filter(Boolean).join(' - ');
}

export default MessageUsageMeta;
