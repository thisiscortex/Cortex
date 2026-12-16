import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ApprovalUiDecision, PermissionMode } from '@/lib/engines/types';
import type { PendingApprovalPrompt } from '../types';
import { permissionModeLabel } from '@/lib/permission-mode';
import { useFilePreviewChips } from '../../file-preview/useFilePreviewChips';
import { formatText } from '../../format';
import { Check, CircleCheck, Lightbulb, ShieldAlert } from 'lucide-react';
import { QuestionApprovalForm } from './QuestionApprovalForm';
import { useTranslations } from 'next-intl';
import popover from './permission-popover.module.css';
import { useBesidePanelPlacement } from '../composer/useBesidePanelPlacement';

export function ApprovalInline({
  approval,
  onDecision,
  availableDecisions,
  disabled = false,
}: {
  approval: PendingApprovalPrompt;
  onDecision: (decision: ApprovalUiDecision, answers?: Record<string, string[]>) => void;
  availableDecisions?: readonly ApprovalUiDecision[];
  disabled?: boolean;
}) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('chat');
  const recognizedDecisions = availableDecisions?.filter((decision) => (
    decision === 'allow' || decision === 'allow_always' || decision === 'approve_all' || decision === 'allow_session_injections'
    || decision === 'deny' || decision === 'reply_in_chat'
  ));
  const offeredDecisions = recognizedDecisions?.length ? recognizedDecisions : undefined;
  const allows = (decision: ApprovalUiDecision) => !offeredDecisions || offeredDecisions.includes(decision);
  const offersReplyInChat = offeredDecisions?.includes('reply_in_chat') === true;
  useFilePreviewChips();
  if (approval.kind === 'question') {
    return (
      <div className="msg assistant approval-message" data-toast-avoid="">
        <div className="avatar"><span style={{ fontSize: 13 }}>?</span></div>
        <div className="msg-inner">
          <div className="approval-card" role="group" aria-label={ui('cortexQuestion')}>
            <div className="approval-card-title">{ui('cortexNeedsYourInput')}</div>
            <QuestionApprovalForm
              questions={approval.questions || []}
              onSubmit={(answers) => onDecision('allow', answers)}
              onSkip={() => onDecision('deny')}
            />
          </div>
        </div>
      </div>
    );
  }
  if (approval.kind === 'plan') {
    return (
      <div className="msg assistant approval-message" data-toast-avoid="">
        <div className="avatar"><span style={{ fontSize: 13 }}>!</span></div>
        <div className="msg-inner">
          <div className="approval-card plan" role="group" aria-label={t('planReview')}>
            <div className="approval-card-title">{t('reviewPlan')}</div>
            <div className="approval-plan-body">{formatText(approval.body || '')}</div>
            <div className="approval-actions">
              <button type="button" className="approval-secondary" onClick={() => onDecision('deny')}>
                {t('keepPlanning')}
              </button>
              <button type="button" className="approval-primary" onClick={() => onDecision('allow')}>
                {t('approvePlanAndContinue')}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="msg assistant approval-message" data-toast-avoid="">
      <div className="avatar"><span style={{ fontSize: 13 }}>!</span></div>
      <div className="msg-inner">
        <div className="approval-card" role="group" aria-label={t('cortexApprovalRequest')}>
          <div className="approval-card-title">{t('cortexNeedsApproval')}</div>
          <div className="approval-kind">{approval.kind === 'file' ? t('fileChange') : approval.kind === 'tool' ? t('toolCall') : t('command')}</div>
          <div className="approval-title">{approval.title}</div>
          {approval.command && <pre className="approval-code">{approval.command}</pre>}
          {approval.cwd && (
            <div className="approval-row">
              <span>{t('cwd')}</span>
              <code>{approval.cwd}</code>
            </div>
          )}
          {approval.reason && (
            <div className="approval-row">
              <span>{t('reason')}</span>
              <p>{approval.reason}</p>
            </div>
          )}
          {offeredDecisions?.includes('allow_session_injections') && approval.body && (
            <details>
              <summary>{t('reviewInjection')}</summary>
              <pre className="approval-code">{approval.body}</pre>
            </details>
          )}
          {offersReplyInChat && approval.body && (
            <div className="approval-plan-body">{formatText(approval.body)}</div>
          )}
          <div className="approval-actions">
            {allows('deny') && <button type="button" disabled={disabled} className="approval-secondary" onClick={() => onDecision('deny')}>{t('deny')}</button>}
            {offersReplyInChat && <button type="button" disabled={disabled} className="approval-secondary" onClick={() => onDecision('reply_in_chat')}>{t('replyInChat')}</button>}
            {allows('allow') && <button type="button" disabled={disabled} className="approval-secondary" onClick={() => onDecision('allow')}>{t('allowOnce')}</button>}
            {allows('allow_always') && <button type="button" disabled={disabled} className="approval-primary" onClick={() => onDecision('allow_always')}>
              {t('alwaysAllowThisAction')}
            </button>}
            {offeredDecisions?.includes('allow_session_injections') && (
              <button type="button" disabled={disabled} className="approval-primary" onClick={() => onDecision('allow_session_injections')}>
                {t('approveSessionInjections')}
              </button>
            )}
            {allows('approve_all') && <button type="button" disabled={disabled} className="approval-primary" onClick={() => onDecision('approve_all')}>
              {t('approveAllForConversation')}
            </button>}
          </div>
        </div>
      </div>
    </div>
  );
}

export function PermissionModePicker({
  mode,
  disabled,
  native,
  onChange,
  onReset,
}: {
  mode: PermissionMode;
  disabled?: boolean;
  native?: boolean;
  onChange: (mode: PermissionMode) => void;
  onReset?: () => void;
}) {
  const t = useTranslations('chat');
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  // Inside the + panel the options float beside the panel instead of expanding it.
  const floating = useBesidePanelPlacement(open, rootRef, 288);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (rootRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const choose = (next: PermissionMode) => {
    setOpen(false);
    if (next !== mode) onChange(next);
  };

  if (native) {
    const label = permissionModeLabel(mode);
    return (
      <label className={`permission-native-picker ${mode}`} title={t('permissionModeLabel', { label })}>
        <PermissionIcon kind={mode === 'full' ? 'shield' : mode === 'plan' ? 'plan' : 'hand'} />
        <select
          value={mode}
          disabled={disabled}
          aria-label={t('permissionMode')}
          onChange={(event) => onChange(event.target.value as PermissionMode)}
        >
          <option value="default">{t('defaultPermissions')}</option>
          <option value="plan">{t('plan')}</option>
          <option value="approve-all">{t('approveAll')}</option>
          <option value="full">{t('fullAccess')}</option>
        </select>
      </label>
    );
  }

  const wrapMenu = (menu: React.ReactElement) => (floating ? createPortal(menu, document.body) : menu);

  return (
    <div className="permission-picker" ref={rootRef}>
      {open && wrapMenu(
        <div className={floating ? `permission-menu ${popover.popover}` : 'permission-menu'} role="menu" id={menuId} ref={menuRef}
          style={floating ? { ...floating } : undefined} aria-label={t('permissionMode')}>
          <PermissionMenuItem
            icon="hand"
            label={t('defaultPermissions')}
            selected={mode === 'default'}
            onClick={() => choose('default')}
          />
          <PermissionMenuItem
            icon="plan"
            label={t('plan')}
            selected={mode === 'plan'}
            onClick={() => choose('plan')}
          />
          <PermissionMenuItem
            icon="hand"
            label={t('approveAll')}
            description={t('approveAllDescription')}
            selected={mode === 'approve-all'}
            onClick={() => choose('approve-all')}
          />
          <PermissionMenuItem
            icon="shield"
            label={t('fullAccess')}
            description={t('fullAccessDescription')}
            selected={mode === 'full'}
            onClick={() => choose('full')}
          />
          <PermissionMenuItem
            icon="hand"
            label={mode === 'default' ? t('resetRememberedApprovals') : t('resetToDefault')}
            description={t('clearSavedActionApprovals')}
            variant="reset"
            onClick={() => { setOpen(false); onReset?.(); }}
          />
        </div>
      )}
      <button
        type="button"
        className={`permission-pill ${mode}`}
        disabled={disabled}
        aria-label={t('permissionMode')}
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((o) => !o)}
      >
        <PermissionIcon kind={mode === 'full' ? 'shield' : mode === 'plan' ? 'plan' : 'hand'} />
        <span>{permissionModeLabel(mode)}</span>
      </button>
    </div>
  );
}

function PermissionMenuItem({
  icon,
  label,
  description,
  variant,
  selected,
  disabled,
  onClick,
}: {
  icon: 'hand' | 'plan' | 'shield';
  label: string;
  description?: string;
  variant?: 'reset';
  selected?: boolean;
  disabled?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      className={`permission-menu-item${variant ? ` ${variant}` : ''}`}
      role="menuitem"
      disabled={disabled}
      onClick={onClick}
    >
      <PermissionIcon kind={icon} />
      <span>
        <span>{label}</span>
        {description ? <small>{description}</small> : null}
      </span>
      {selected && <Check className="permission-check" size={16} strokeWidth={2.5} aria-hidden="true" />}
    </button>
  );
}

function PermissionIcon({ kind }: { kind: 'hand' | 'plan' | 'shield' }) {
  if (kind === 'hand') {
    return <CircleCheck className="permission-icon" size={18} strokeWidth={2.1} aria-hidden="true" />;
  }
  if (kind === 'plan') {
    return <Lightbulb className="permission-icon" size={18} strokeWidth={2.1} aria-hidden="true" />;
  }
  return <ShieldAlert className="permission-icon" size={18} strokeWidth={2.1} aria-hidden="true" />;
}

export default ApprovalInline;
