'use client';

import { AudioLines, Download, Lock, Mic, MonitorSmartphone, PersonStanding, PhoneCall, RotateCw, Sparkles } from 'lucide-react';
import { useTranslations } from 'next-intl';
import OutboundCallCard from './OutboundCallCard';
import CallUiProbeCard from './CallUiProbeCard';
import CallRecordingCard from './CallRecordingCard';
import CallTextCard from './CallTextCard';
import CallTaskFolderCard from './CallTaskFolderCard';
import CallAssistantStep, { type CallAssistantStepProps } from './CallAssistantStep';
import { useCallAssistantSetup } from './useCallAssistantSetup';
import styles from './call-assistant-settings.module.css';

const RING = 2 * Math.PI * 30;

export default function CallAssistantSettings() {
  const t = useTranslations('callAssistantSettings');
  const call = useCallAssistantSetup(t('macEnableDisclosure'));
  const { setup } = call;
  if (!setup) return null;

  const mac = setup.platform === 'mac';
  const step = (
    key: string, icon: CallAssistantStepProps['icon'], done: boolean, action?: CallAssistantStepProps['action'],
  ) => ({ key, icon, done, action, title: t(`step${key}`), hint: t(`step${key}Hint`), doneLabel: t('done') });
  const recheck = { label: t('recheck'), run: () => void call.refresh() };
  const ready = setup.installed;
  const steps = [
    step('Install', Download, setup.installed),
    step('Drivers', AudioLines, ready && setup.driversReady, ready ? recheck : undefined),
    ...(mac ? [
      step('Restart', RotateCw, ready && !setup.restartRequired, ready ? recheck : undefined),
      step('Accessibility', PersonStanding, setup.accessibility, { label: t('grant'), run: call.grantAccessibility }),
      step('Mic', Mic, setup.microphone, { label: t('grant'), run: call.grantMicrophone }),
      step('Iphone', MonitorSmartphone, setup.iphoneConfirmed, { label: t('iDidIt'), run: call.confirmIphone }),
    ] : [
      step('Reboot', RotateCw, ready && !setup.rebootRequired, ready ? recheck : undefined),
      step('PhoneLink', MonitorSmartphone, setup.phoneLinkReady, ready ? recheck : undefined),
    ]),
  ];
  const finished = steps.filter((item) => item.done).length;
  const complete = finished === steps.length;
  // Windows reports Phone Link readiness only once answering is on, so it cannot gate the switch.
  const unlocked = steps.every((item) => item.done || item.key === 'PhoneLink');
  const summary = setup.activeCall ? t('sumCall') : setup.armed ? t('sumOn') : !setup.installed ? t('sumInstall')
    : unlocked ? t('sumReady') : t('sumSteps', { count: steps.length - finished });

  return (
    <section className={styles.root} aria-label={t('title')}>
      <div className={`${styles.hero}${setup.armed ? ` ${styles.live}` : ''}`}>
        <svg className={styles.ring} viewBox="0 0 72 72" aria-hidden="true">
          <circle className={styles.track} cx="36" cy="36" r="30" />
          <circle className={styles.arc} cx="36" cy="36" r="30" strokeDasharray={RING}
            strokeDashoffset={RING * (1 - finished / steps.length)} data-complete={complete} />
          <text x="36" y="41" textAnchor="middle">{finished}/{steps.length}</text>
        </svg>
        <div className={styles.heroCopy}>
          <div className={styles.title}>
            <PhoneCall size={16} aria-hidden="true" />
            {t('title')}
            <span className={styles.badge}>{t('experimental')}</span>
          </div>
          <div className={styles.hint} aria-live="polite">{summary}</div>
          <div className={styles.wave} aria-hidden="true">
            {Array.from({ length: 12 }, (_, index) => <i key={index} style={{ animationDelay: `${(index % 5) * 0.12}s` }} />)}
          </div>
        </div>
        <button type="button" role="switch" aria-checked={setup.armed} className={styles.power}
          disabled={call.saving || (!setup.armed && !unlocked)} onClick={() => void call.toggle()}>
          {setup.armed ? t('switchOn') : unlocked ? t('switchReady') : <><Lock size={13} aria-hidden="true" />{t('switchLocked')}</>}
        </button>
      </div>
      {call.failed && <div className={styles.error} role="alert">{t('errUpdate')}</div>}
      <ol className={styles.steps}>
        {steps.map(({ key, ...item }) => <CallAssistantStep key={key} {...item} />)}
      </ol>
      <CallTaskFolderCard />
      <CallTextCard field="soul" />
      <CallTextCard field="task" />
      <CallTextCard field="intro" />
      <OutboundCallCard />
      <CallRecordingCard />
      <div className={styles.greeting}>
        <span className={styles.avatar}><Sparkles size={15} aria-hidden="true" /></span>
        <div>
          <div className={styles.hint}>{t('greetingTitle')}</div>
          <p className={styles.bubble}>{t(mac ? 'greetingMac' : 'greetingWindows')}</p>
          <div className={styles.hint}>{t('greetingFixed')} {t('historyHint')}</div>
        </div>
      </div>
      {mac && <CallUiProbeCard />}
    </section>
  );
}
