import type { ContextUsage } from '../types';
import { useId } from 'react';
import { useTranslations } from 'next-intl';

export function formatTokenCount(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}m`;
  if (value >= 1_000) return `${Math.round(value / 1_000)}k`;
  return String(value);
}

export function formatUsd(value: number): string {
  if (!Number.isFinite(value)) return '$0.00';
  if (value > 0 && value < 0.01) return `$${value.toFixed(4)}`;
  return `$${value.toFixed(2)}`;
}

export function ContextWindowProgress({ usage }: { usage: ContextUsage }) {
  const t = useTranslations('chat');
  const tooltipId = useId();
  const limit = Math.max(usage.limit, 1);
  const used = Math.max(usage.used, 0);
  const percent = Math.min(100, Math.round((used / limit) * 100));
  const percentLabel = t('contextWindowPercentUsed', { percent });
  const tokenLabel = usage.source === 'provider'
    ? t('tokensUsedProvider', { used: used.toLocaleString(), limit: limit.toLocaleString() })
    : t('tokensUsedEstimated', { used: used.toLocaleString(), limit: limit.toLocaleString() });
  const canCompact = !!usage.canCompact && !!usage.onCompact;
  const ring = (
    <svg className="context-window-ring" viewBox="0 0 20 20" aria-hidden="true">
      <circle className="context-window-ring-track" cx="10" cy="10" r="8" pathLength="100" />
      <circle className="context-window-ring-fill" cx="10" cy="10" r="8" pathLength="100"
        strokeDasharray="100" strokeDashoffset={100 - percent} />
    </svg>
  );
  return (
    <div className="context-window-progress" data-error={usage.compactError ? 'true' : undefined}>
      {canCompact ? (
        <button
          type="button"
          className="context-window-compact"
          data-compacting={usage.compacting ? 'true' : undefined}
          aria-disabled={usage.compacting || undefined}
          aria-describedby={tooltipId}
          aria-label={`${percentLabel}. ${usage.compacting ? t('compressingContext') : t('compressContext')}`}
          onClick={() => { if (!usage.compacting) usage.onCompact?.(); }}
        >
          {ring}
        </button>
      ) : (
        <span className="context-window-indicator" role="progressbar" tabIndex={0}
          aria-label={percentLabel} aria-describedby={tooltipId}
          aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
          {ring}
        </span>
      )}
      <span id={tooltipId} className="context-window-tooltip" role="tooltip">
        <span className="context-window-tooltip-heading">
          <strong>{t('context')}</strong>
          <span>{percent}%</span>
        </span>
        <span>{tokenLabel}</span>
        {canCompact && <span>{usage.compacting ? t('compressingContextInProgress') : t('compressContext')}</span>}
        {usage.compactError && <span className="context-window-error">{usage.compactError}</span>}
      </span>
    </div>
  );
}

export default ContextWindowProgress;
