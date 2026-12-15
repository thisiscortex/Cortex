import type { AssistantBrand, GoalLiveStatus } from '../types';
import { useTranslations } from 'next-intl';
import { AssistantAvatar } from './AssistantAvatar';
import { CircleCheck, Clock3, PauseCircle, Target } from 'lucide-react';

export function StreamingDots() {
  const t = useTranslations('chat');

  return (
    <span className="streaming-dots" role="status" aria-label={t('generatingReply')}>
      <span className="dot" /><span className="dot" /><span className="dot" />
    </span>
  );
}

export function ThinkingBubble({ brand }: { brand: AssistantBrand }) {
  const t = useTranslations('chat');
  return (
    <div className="msg assistant" role="status" aria-label={t('waitingForReply')}>
      <AssistantAvatar brand={brand} />
      <div className="msg-inner">
        <div className="bubble thinking-bubble">
          <span className="dot" /><span className="dot" /><span className="dot" />
        </div>
      </div>
    </div>
  );
}

export function GoalStatusBubble({
  info,
  brand,
  onDisableAutoContinue,
}: {
  info: GoalLiveStatus;
  brand: AssistantBrand;
  onDisableAutoContinue?: () => void;
}) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('chat');
  const checking = info.status === 'checking';
  const Icon = info.status === 'achieved'
    ? CircleCheck
    : info.status === 'paused'
      ? PauseCircle
      : info.status === 'usage_limited'
        ? Clock3
        : Target;
  const label = checking
    ? 'Checking goal…'
    : info.status === 'usage_limited'
      ? 'Usage limit reached'
      : info.status === 'achieved'
      ? 'Goal achieved'
      : info.status === 'paused'
        ? 'Goal paused'
        : 'Goal not yet met — continuing';
  return (
    <div className="msg assistant">
      <AssistantAvatar brand={brand} />
      <div className="msg-inner">
        <div className={`bubble goal-status-bubble goal-status-${info.status}`}>
          <div className="goal-status-headline">
            <Icon size={14} strokeWidth={2.3} aria-hidden="true" />
            <span>{label}</span>
            {checking && (
              <span className="streaming-dots" role="status" aria-label={t('checkingGoal')}>
                <span className="dot" /><span className="dot" /><span className="dot" />
              </span>
            )}
          </div>
          {info.reason && !checking && <div className="goal-status-reason">{info.reason}</div>}
          {info.status === 'usage_limited' && onDisableAutoContinue && (
            <label className="usage-limit-auto-continue">
              <input
                type="checkbox"
                defaultChecked
                onChange={(event) => {
                  if (!event.currentTarget.checked) onDisableAutoContinue();
                }}
              />
              <span>{ui('continueAutomaticallyWhenUsageResets')}</span>
            </label>
          )}
        </div>
      </div>
    </div>
  );
}

export default ThinkingBubble;
