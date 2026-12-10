'use client';

import { useTranslations } from 'next-intl';
import { AppWindow, Bell, BellOff, CircleCheck, MessageCircleHeart, MessageCircleQuestion, Palette, RefreshCw, ShieldAlert, type LucideIcon } from 'lucide-react';
import { useNotificationPermissionState } from './useNotificationPermissionState';
import { useNotificationPreferences } from './useNotificationPreferences';
import { SegmentedControl } from './SegmentedControl';
import { SettingSwitch } from './SettingSwitch';
import { SoundPicker } from './SoundPicker';
import type { TaskNotificationKind, TaskNotificationPreferences } from './types';
import styles from './notification-settings.module.css';

type WhenFocused = TaskNotificationPreferences['whenFocused'];
type FocusedStyle = TaskNotificationPreferences['focusedStyle'];
type Placement = TaskNotificationPreferences['placement'];

const PLACEMENTS: ReadonlyArray<{ value: Placement; label: 'placementAuto' | 'placementTopLeft' | 'placementTopRight' | 'placementBottomLeft' | 'placementBottomRight' }> = [
  { value: 'auto', label: 'placementAuto' },
  { value: 'top-left', label: 'placementTopLeft' },
  { value: 'top-right', label: 'placementTopRight' },
  { value: 'bottom-left', label: 'placementBottomLeft' },
  { value: 'bottom-right', label: 'placementBottomRight' },
];
const DURATION_PRESETS = [6, 12, 20, 30];

/** Presets plus the saved value, which chat or voice may have set to anything in range. */
function durationOptions(current: number): string[] {
  return [...new Set([...DURATION_PRESETS, current])].sort((a, b) => a - b).map(String);
}

const KINDS: ReadonlyArray<{ kind: TaskNotificationKind; label: 'taskCompleted' | 'approvalRequired' | 'questionRequired' | 'appAlert' | 'dotMessage'; hint: 'taskCompletedHint' | 'approvalRequiredHint' | 'questionRequiredHint' | 'appAlertHint' | 'dotMessageHint'; icon: LucideIcon }> = [
  { kind: 'task_completed', label: 'taskCompleted', hint: 'taskCompletedHint', icon: CircleCheck },
  { kind: 'approval_required', label: 'approvalRequired', hint: 'approvalRequiredHint', icon: ShieldAlert },
  { kind: 'question_required', label: 'questionRequired', hint: 'questionRequiredHint', icon: MessageCircleQuestion },
  { kind: 'app_alert', label: 'appAlert', hint: 'appAlertHint', icon: AppWindow },
  { kind: 'dot_message', label: 'dotMessage', hint: 'dotMessageHint', icon: MessageCircleHeart },
];

const FOCUS_HINTS: Record<WhenFocused, 'focusHintOff' | 'focusHintOther' | 'focusHintAll'> = {
  off: 'focusHintOff',
  'other-sessions': 'focusHintOther',
  all: 'focusHintAll',
};

type StatusTone = 'ok' | 'warn' | 'danger' | 'muted';

export default function NotificationSettingsSection() {
  const t = useTranslations('taskNotifications');
  const { status, busy, error: permissionError, action, refresh } = useNotificationPermissionState();
  const { preferences, saving, error, volumeDraft, update, chooseSound, removeCustomSound, volumeHandlers } = useNotificationPreferences();

  if (!status) return null;
  const granted = status.state === 'granted';
  const tone: StatusTone = granted ? 'ok' : status.state === 'denied' ? 'danger' : status.state === 'unsupported' ? 'muted' : 'warn';
  const statusText = granted ? t('statusEnabled') : status.state === 'denied' ? t('statusBlocked') : status.state === 'unsupported' ? t('statusUnavailable') : t('statusDisabled');
  const canAllow = status.state !== 'unsupported' && !granted && status.state !== 'denied';
  const HeaderIcon = granted ? Bell : BellOff;

  return <section className={`about-voice-section ${styles.section}`} aria-label={t('sectionLabel')}>
    <header className={styles.header}>
      <span className={`${styles.headerIcon} ${styles[`tone_${tone}`]}`} aria-hidden="true"><HeaderIcon size={16} strokeWidth={2.2} /></span>
      <div className={styles.headerText}>
        <div className="about-voice-title">{t('sectionTitle')}</div>
        <div className="about-voice-note">{t('sectionNote')}</div>
      </div>
      <div className={styles.statusWrap}>
        <span role="status" className={`${styles.statusPill} ${styles[`tone_${tone}`]}`}>
          <span className={styles.statusDot} aria-hidden="true" />{statusText}
        </span>
        <button
          type="button"
          className={`${styles.iconButton}${busy ? ` ${styles.spinning}` : ''}`}
          disabled={busy}
          aria-label={t('checkAgain')}
          title={t('checkAgain')}
          onClick={() => void refresh()}
        >
          <RefreshCw size={13} strokeWidth={2.2} aria-hidden="true" />
        </button>
      </div>
    </header>

    {!granted ? (
      <div className={`${styles.callout} ${styles[`tone_${tone}`]}`}>
        <p>{status.state === 'denied' ? t('deniedNotice') : status.state === 'unsupported' ? t('unsupportedNotice') : t('permissionPrompt')}</p>
        {canAllow || status.canOpenSettings ? (
          <div className={styles.calloutActions}>
            {canAllow ? <button type="button" className={styles.primaryButton} disabled={busy} onClick={() => void action('allow')}>{t('allow')}</button> : null}
            {status.canOpenSettings ? <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => void action('settings')}>{t('openSettings')}</button> : null}
          </div>
        ) : null}
      </div>
    ) : status.canOpenSettings ? (
      <div className={styles.inlineLinkRow}>
        <button type="button" className={styles.linkButton} disabled={busy} onClick={() => void action('settings')}>{t('openSettings')}</button>
      </div>
    ) : null}

    {preferences ? <>
      <div className={styles.group}>
        <div className={styles.groupTitle}>{t('whenFocused')}</div>
        <SegmentedControl<WhenFocused>
          label={t('whenFocused')}
          stretch
          value={preferences.whenFocused}
          disabled={saving}
          options={[
            { value: 'off', label: t('off') },
            { value: 'other-sessions', label: t('otherSessions') },
            { value: 'all', label: t('allSessions') },
          ]}
          onChange={(whenFocused) => update((current) => ({ ...current, whenFocused }))}
        />
        <p className={styles.hint}>{t(FOCUS_HINTS[preferences.whenFocused])}</p>
        <div className={`${styles.inlineField}${preferences.whenFocused === 'off' ? ` ${styles.dimmed}` : ''}`}>
          <span className={styles.fieldLabel}>{t('focusedStyle')}</span>
          <SegmentedControl<FocusedStyle>
            label={t('focusedStyle')}
            value={preferences.focusedStyle}
            disabled={saving || preferences.whenFocused === 'off'}
            options={[
              { value: 'in-app', label: t('inAppToast') },
              { value: 'system', label: t('systemNotification') },
            ]}
            onChange={(focusedStyle) => update((current) => ({ ...current, focusedStyle }))}
          />
        </div>
      </div>

      <div className={styles.group} role="group" aria-label={t('notificationTypes')}>
        <div className={styles.groupTitle}>{t('notificationTypes')}</div>
        <ul className={styles.kindList}>
          {KINDS.map(({ kind, label, hint, icon: Icon }) => (
            <li key={kind} className={styles.kindRow}>
              <span className={styles.kindIcon} aria-hidden="true"><Icon size={14} strokeWidth={2.2} /></span>
              <span className={styles.kindText}>
                <span className={styles.kindLabel}>{t(label)}</span>
                <span className={styles.kindHint}>{t(hint)}</span>
              </span>
              <SettingSwitch
                label={t(label)}
                checked={preferences.kinds[kind]}
                disabled={saving}
                onChange={(checked) => update((current) => ({ ...current, kinds: { ...current.kinds, [kind]: checked } }))}
              />
            </li>
          ))}
        </ul>
      </div>

      <div className={styles.group}>
        <div className={styles.groupTitle}>{t('sound')}</div>
        <SoundPicker
          preferences={preferences}
          volumeDraft={volumeDraft}
          saving={saving}
          volumeHandlers={volumeHandlers}
          onSelect={(id) => update((current) => ({ ...current, sound: { ...current.sound, id } }))}
          onChooseFile={() => void chooseSound()}
          onRemoveCustom={() => void removeCustomSound()}
        />
      </div>

      <div className={styles.group}>
        <div className={styles.groupTitle}>{t('popup')}</div>
        <SegmentedControl<Placement>
          label={t('popupPosition')}
          stretch
          value={preferences.placement}
          disabled={saving}
          options={PLACEMENTS.map(({ value, label }) => ({ value, label: t(label) }))}
          onChange={(placement) => update((current) => ({ ...current, placement }))}
        />
        <p className={styles.hint}>{t('placementHint')}</p>
        <div className={styles.inlineField}>
          <span className={styles.fieldLabel}>{t('alertDuration')}</span>
          <SegmentedControl<string>
            label={t('alertDuration')}
            value={String(preferences.alertDurationSec)}
            disabled={saving}
            options={durationOptions(preferences.alertDurationSec).map((value) => ({ value, label: t('seconds', { count: Number(value) }) }))}
            onChange={(value) => update((current) => ({ ...current, alertDurationSec: Number(value) }))}
          />
        </div>
        <ul className={styles.kindList}>
          <li className={styles.kindRow}>
            <span className={styles.kindIcon} aria-hidden="true"><Palette size={14} strokeWidth={2.2} /></span>
            <span className={styles.kindText}>
              <span className={styles.kindLabel}>{t('allowAppStyling')}</span>
              <span className={styles.kindHint}>{t('allowAppStylingHint')}</span>
            </span>
            <SettingSwitch
              label={t('allowAppStyling')}
              checked={preferences.allowAppStyling}
              disabled={saving}
              onChange={(allowAppStyling) => update((current) => ({ ...current, allowAppStyling }))}
            />
          </li>
        </ul>
        <p className={styles.hint}>{t('chatHint')}</p>
      </div>
    </> : null}

    {permissionError ? <p role="alert" className={styles.error}>{permissionError}</p> : null}
    {error ? <p role="alert" className={styles.error}>{error}</p> : null}
  </section>;
}
