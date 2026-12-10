'use client';

import { useEffect, useState } from 'react';
import { LoaderCircle } from 'lucide-react';
import type { WindowsInboundState } from '@/lib/local-concierge/native-bridge';
import { WINDOWS_INBOUND_ENABLE_DISCLOSURE } from '@/lib/local-concierge/inbound/windows/disclosure';
import { useTranslations } from 'next-intl';

const UI_HEADER = 'x-cortex-local-concierge-ui';

const SERVICE_TEXT: Record<WindowsInboundState['service'], string> = {
  disabled: 'Off',
  starting: 'Starting Call Assistant…',
  watching: 'Watching Phone Link for incoming calls',
  enabled_not_ready: 'On, but not ready',
  stopping: 'Turning off…',
  recovering: 'Recovering Call Assistant',
};

export default function WindowsInboundCallAssistantSettings() {
  const t = useTranslations('localConcierge');
  const [state, setState] = useState<WindowsInboundState | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const load = () => fetch('/api/local-concierge/inbound/windows/state', {
      headers: { [UI_HEADER]: '1' }, cache: 'no-store',
    }).then(async (response) => {
      if (!response.ok) throw new Error(t('winErrorDesktopApp'));
      const value = await response.json() as WindowsInboundState;
      if (active) { setState(value); setError(null); }
    }).catch((reason) => {
      if (active) setError(reason instanceof Error ? reason.message : t('winErrorCouldNotLoad'));
    });
    void load();
    const timer = window.setInterval(load, 2_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [t]);

  if (state && !state.available) return null;
  if (!state && (typeof window === 'undefined' || !/Windows/i.test(window.navigator.userAgent))) return null;

  const toggle = async () => {
    if (!state || saving) return;
    if (!state.enabled && !window.confirm(WINDOWS_INBOUND_ENABLE_DISCLOSURE)) return;
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/local-concierge/inbound/windows/${state.enabled ? 'disable' : 'enable'}`, {
        method: 'POST',
        headers: { [UI_HEADER]: '1', 'content-type': 'application/json' },
        body: '{}', cache: 'no-store',
      });
      if (!response.ok) throw new Error(t('winErrorCouldNotUpdateAnswer'));
      setState(await response.json() as WindowsInboundState);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('winErrorCouldNotUpdateCall'));
    } finally { setSaving(false); }
  };

  return (
    <section className="about-voice-section" aria-label={t('winAriaIncomingCall')}>
      <div className="about-voice-head">
        <div>
          <div className="about-voice-title">{t('winCallAssistant')}</div>
          <div className="about-voice-note">{state ? SERVICE_TEXT[state.service] : t('winCheckingPhoneLink')}</div>
          {state?.activeCall && <div className="about-voice-note">{t('winAiHandlingCall')}</div>}
          {state?.blockerCode && <div className="about-update-err">{t('winBlockerSetup')}</div>}
        </div>
        {saving && <LoaderCircle className="spin" size={14} aria-hidden="true" />}
      </div>
      <div className="about-fontscale" role="group" aria-label={t('winAnswerCallsLabel')}>
        <span className="about-fontscale-label">{t('winAnswerCallsLabel')}</span>
        <button
          type="button"
          className={`about-fontscale-btn${state?.enabled ? ' active' : ''}`}
          aria-pressed={state?.enabled === true}
          disabled={!state || saving}
          onClick={() => void toggle()}
        >
          {state?.enabled ? t('winBtnOn') : t('winBtnOff')}
        </button>
      </div>
      {error && <div className="about-update-err">{error}</div>}
    </section>
  );
}
