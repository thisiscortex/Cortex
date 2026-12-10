import type { ChatMessage, ChatMessageUsage } from '@/lib/types';
import { useTranslations } from 'next-intl';
import { formatTokenCount, formatUsd } from './ContextWindowProgress';

export function MessageUsageMeta({ usage }: { usage: ChatMessageUsage }) {
  const t = useTranslations('chat');

  return (
    <div className="message-usage-meta" title={usageTitle(usage)}>
      <span>{formatTokenCount(usage.tokens.total)} {t('tokens')}</span>
      <span>{usage.costUsd == null ? `${formatTokenCount(usage.unpricedTokens || usage.tokens.total)} unpriced` : formatUsd(usage.costUsd)}</span>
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

export function usageTitle(usage: ChatMessageUsage): string {
  const parts = [
    usage.model || '',
    `${usage.tokens.total.toLocaleString()} total tokens`,
    `${usage.tokens.input.toLocaleString()} input`,
    `${usage.tokens.output.toLocaleString()} output`,
    usage.tokens.cacheRead ? `${usage.tokens.cacheRead.toLocaleString()} cached` : '',
    usage.tokens.cacheWrite ? `${usage.tokens.cacheWrite.toLocaleString()} cache write` : '',
    usage.costUsd == null ? 'cost unpriced' : `${formatUsd(usage.costUsd)} estimated cost`,
    usage.estimated ? 'local estimate' : '',
  ];
  return parts.filter(Boolean).join(' - ');
}

export default MessageUsageMeta;
