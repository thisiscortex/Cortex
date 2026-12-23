'use client';

import { useEffect } from 'react';
import { useTranslations } from 'next-intl';
import { computerBackendsFor, type ComputerBackend } from '@/lib/computer-backend';
import { getDeskDiveBridge } from './deskDiveBridge';
import { grantsFrom, providerSupportsDeskDive, type Grant } from './deskDiveModel';
import type { UseDeskDive } from './useDeskDive';

export interface DeskDiveControlsProps {
  provider: string | undefined;
  backend: ComputerBackend;
  onBackendChange: (next: ComputerBackend) => void;
  computerEnabled: boolean;
  deskDive: UseDeskDive;
  /** Opens the macOS pane for Accessibility or Screen Recording. */
  onRevealSetup: (target: 'accessibility' | 'screen-recording') => void;
}

function label(state: Grant): string {
  return state === 'granted' ? 'Allowed' : state === 'denied' ? 'Set up ›' : 'Unknown';
}

/**
 * Backend choice plus DeskDive's own readiness and takeover controls. Rendered
 * inside the HUD's Computer panel; renders nothing when the window has no
 * choice for the provider; DeskDive's own controls need its bridge.
 */
const BACKEND_LABEL_KEYS: Record<ComputerBackend, 'backendCua' | 'backendDeskDive' | 'backendNutjs' | 'backendOpenai' | 'backendSkydiveReverse'> = {
  cua: 'backendCua',
  deskdive: 'backendDeskDive',
  nutjs: 'backendNutjs',
  openai: 'backendOpenai',
  'skydive-reverse': 'backendSkydiveReverse',
};

export default function DeskDiveControls({ provider, backend, onBackendChange, computerEnabled, deskDive, onRevealSetup }: DeskDiveControlsProps) {
  const t = useTranslations('chatHud');
  const { available, setup, status, refreshSetup, resume, stop } = deskDive;
  const supported = available && providerSupportsDeskDive(provider);
  const selected = backend === 'deskdive';

  useEffect(() => {
    if (supported && selected) void refreshSetup();
  }, [supported, selected, refreshSetup]);

  // DeskDive also needs its host bridge; the other choices do not.
  const options = computerBackendsFor(provider).filter((value) => value !== 'deskdive' || supported);
  if (options.length < 2) return null;
  const grants = grantsFrom(setup);
  const macGrants = setup?.permissions != null;
  const rows: Array<{ id: string; text: string; state: Grant; onClick: () => void }> = [
    ...(macGrants ? [
      { id: 'screen', text: t('screenRecording'), state: grants.screenRecording, onClick: () => onRevealSetup('screen-recording') },
      { id: 'ax', text: t('accessibility'), state: grants.accessibility, onClick: () => onRevealSetup('accessibility') },
      { id: 'input', text: t('inputMonitoring'), state: grants.inputMonitoring, onClick: () => { void getDeskDiveBridge()?.revealInputMonitoring(); } },
    ] : []),
  ];

  return (
    <div className="chat-hud-deskdive">
      <div className="chat-hud-cua-permissions" role="radiogroup" aria-label={t('computerBackend')}>
        <span>{t('computerBackend')}</span>
        {options.map((value) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={backend === value}
            className={`chat-hud-switch-item chat-hud-cua-permission${backend === value ? ' is-granted' : ''}`}
            onClick={() => { if (backend !== value) onBackendChange(value); }}
          >
            <span>{t(BACKEND_LABEL_KEYS[value])}</span>
            <span>{backend === value ? '●' : ''}</span>
          </button>
        ))}
      </div>

      {supported && selected && computerEnabled ? (
        <>
          {status === 'unavailable' ? <p className="chat-hud-cua-note chat-hud-cua-remedy">{t('deskDiveUnavailable')}</p> : null}
          {status === 'paused' ? (
            <>
              <p className="chat-hud-cua-note chat-hud-cua-remedy">{t('deskDivePaused')}</p>
              <button type="button" className="chat-hud-switch-item" onClick={() => void resume()}>{t('deskDiveResume')}</button>
            </>
          ) : null}
          {status === 'reviewing' ? (
            <>
              <p className="chat-hud-cua-note chat-hud-cua-remedy">{t('deskDiveReviewing')}</p>
              <button type="button" className="chat-hud-switch-item" onClick={() => void stop()}>{t('deskDiveCancelAction')}</button>
            </>
          ) : null}
          {status === 'stopped' ? (
            <>
              <p className="chat-hud-cua-note">{t('deskDiveStopped')}</p>
              <button type="button" className="chat-hud-switch-item" onClick={() => void resume()}>{t('deskDiveResume')}</button>
            </>
          ) : null}
          {status === 'ready' && deskDive.session?.running ? (
            <button type="button" className="chat-hud-switch-item" onClick={() => void stop()}>{t('deskDiveStop')}</button>
          ) : null}
          {rows.length > 0 ? (
            <div className="chat-hud-cua-permissions">
              <span>{t('permissions')}</span>
              {rows.map((row) => (
                <button key={row.id} type="button" className={`chat-hud-switch-item chat-hud-cua-permission${row.state === 'granted' ? ' is-granted' : ''}`} onClick={row.onClick}>
                  <span>{row.text}</span>
                  <span>{label(row.state)}</span>
                </button>
              ))}
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
