import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import type { NativeAutomationTask } from '@/lib/types';
import { CalendarClock } from 'lucide-react';
import { NativeAutomationButton } from '../chat/composites/ScheduleCard';
import { RemoteControlSessionButton } from '../claude-remote-control/RemoteControlSessionButton';
import { SessionFeedbackButton } from '../session-feedback/SessionFeedbackButton';
import type { SessionFeedbackTarget } from '../session-feedback/types';
import { HeaderMoreMenu } from './HeaderMoreMenu';
import { SessionHeaderTitle } from './SessionHeaderTitle';
import { SessionTitleSkeleton } from './SessionTitleSkeleton';

export interface SessionHeaderProps {
  headerLeadingActions?: ReactNode;
  badgeClassName: string;
  badgeLabel: string;
  title: string;
  titlePending?: boolean;
  /** Saves a new session name; omitted when this chat cannot be renamed. */
  onRenameTitle?: (name: string) => Promise<void>;
  observingExternalTurn?: boolean;
  /** Passive session status kept visible beside the single tools trigger. */
  headerStatusActions?: ReactNode;
  /** A second line under the session name, such as the Builder status. */
  headerSubline?: ReactNode;
  headerActions?: ReactNode;
  /** Secondary actions, shown in the Session tools hub. */
  headerMoreActions?: ReactNode;
  nativeAutomationTarget?: {
    provider: any;
    slug: string;
    sessionId: string;
    title: string;
  };
  onStartNativeAutomationSetup?: () => void;
  remoteControlTarget?: {
    slug: string;
    sessionId: string;
    title: string;
  };
  /** Local session the More menu's Send feedback entry reports on. */
  feedbackTarget?: SessionFeedbackTarget;
}

export function SessionHeader({
  headerLeadingActions,
  badgeClassName,
  badgeLabel,
  title,
  titlePending,
  onRenameTitle,
  observingExternalTurn,
  headerStatusActions,
  headerSubline,
  headerActions,
  headerMoreActions,
  nativeAutomationTarget,
  onStartNativeAutomationSetup,
  remoteControlTarget,
  feedbackTarget,
}: SessionHeaderProps) {
  const t = useTranslations('sessionWorkspace');

  return (
    <div id="chat-header">
      {headerLeadingActions && (
        <div id="chat-header-leading-actions">
          {headerLeadingActions}
        </div>
      )}
      <span className={badgeClassName}>{badgeLabel}</span>
      <div id="chat-header-text">
        <div id="chat-title">
          {titlePending ? <SessionTitleSkeleton label={t('generatingSessionTitle')} size="header" /> : <SessionHeaderTitle title={title} onRename={onRenameTitle} />}
        </div>
        {observingExternalTurn && (
          <div className="external-turn-status" role="status">
            <span aria-hidden="true" />
            {t('followingExternalSession')}
          </div>
        )}
        {headerSubline ? <div id="chat-header-subline">{headerSubline}</div> : null}
      </div>
      {(headerStatusActions || headerActions || headerMoreActions || nativeAutomationTarget || onStartNativeAutomationSetup || remoteControlTarget || feedbackTarget) && (
        <div id="chat-header-actions">
          {headerStatusActions}
          <HeaderMoreMenu primary={headerActions}>
          {headerMoreActions}
          {remoteControlTarget ? <RemoteControlSessionButton target={remoteControlTarget} /> : null}
          {nativeAutomationTarget ? (
            <NativeAutomationButton target={nativeAutomationTarget} />
          ) : onStartNativeAutomationSetup ? (
            <button
              type="button"
              className="browser-quick-btn"
              onClick={onStartNativeAutomationSetup}
              aria-label={t('setUpAScheduled')}
              title={t('setUpAScheduled')}
            >
              <CalendarClock className="quick-icon" size={17} strokeWidth={2.3} aria-hidden="true" />
            </button>
          ) : null}
          {feedbackTarget ? <SessionFeedbackButton target={feedbackTarget} /> : null}
          </HeaderMoreMenu>
        </div>
      )}
    </div>
  );
}

export default SessionHeader;
