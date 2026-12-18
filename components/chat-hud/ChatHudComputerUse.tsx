'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useTranslations } from 'next-intl';
import { useCuaDriverInstall } from './useCuaDriverInstall';
import DeskDiveControls from '@/components/computer-backend/DeskDiveControls';
import { useDeskDive } from '@/components/computer-backend/useDeskDive';
import { providerSupportsDeskDive } from '@/components/computer-backend/deskDiveModel';
import { computerBackendsFor, type ComputerBackend } from '@/lib/computer-backend';

/**
 * The Chat HUD's in-HUD computer-use install/capability icon (Stage E R2.3).
 * Placement: inside `.chat-hud-chrome`, immediately left of the provider
 * switcher (ChatHudShell.tsx) -- the only correct location, since it must
 * survive the HUD CSS that hides `#chat-header`.
 *
 * `enabled`/`onToggle` are the Computer *capability* for this session, owned
 * by the caller (durable sessions PATCH the server; a draft holds it as
 * local state until its first turn). This component owns only the driver's
 * *install* state machine, reflected from `useCuaDriverInstall`.
 */
export interface ChatHudComputerUseProps {
  enabled: boolean;
  onToggle: (next: boolean) => void;
  /** Durable session only; a draft has no settings row, so it stays on CUA. */
  deskDive?: {
    provider: string;
    sessionId: string;
    backend: ComputerBackend;
    onBackendChange: (next: ComputerBackend) => void;
  };
}

function permissionLabel(state: 'unknown' | 'granted' | 'denied' | undefined): string {
  if (state === 'granted') return 'Allowed';
  if (state === 'denied') return 'Set up';
  return 'Unknown';
}

declare global {
  interface Window {
    chatHud?: {
      revealSetup?: (target: 'accessibility' | 'screen-recording') => Promise<boolean>;
    };
  }
}

export default function ChatHudComputerUse({ enabled, onToggle, deskDive: deskDiveTarget }: ChatHudComputerUseProps) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('chatHud');

  const { state: cuaState, doctor, operation, error, install, repair, cancel } = useCuaDriverInstall();
  const backend: ComputerBackend = deskDiveTarget?.backend ?? 'cua';
  const deskDive = useDeskDive(
    deskDiveTarget ? { provider: deskDiveTarget.provider, sessionId: deskDiveTarget.sessionId } : null,
    backend === 'deskdive' && enabled,
  );
  // DeskDive, Nut.js and OpenAI Computer Use do not use Cortex's CUA driver, so
  // its install state must not gate (or auto-install for) a session on them.
  const usingDeskDive = backend === 'deskdive' && providerSupportsDeskDive(deskDiveTarget?.provider) && deskDive.available;
  const usingOpenAi = backend === 'openai' && computerBackendsFor(deskDiveTarget?.provider).includes('openai');
  const independentOfCua = usingDeskDive || usingOpenAi || backend === 'nutjs';
  const state = independentOfCua && cuaState !== 'loading' ? 'ready' : cuaState;
  // When there is another backend to pick, opening the panel must not start the
  // CUA download behind the user's back: they may be here to pick one of those.
  const deskDiveOffered = !!deskDiveTarget && computerBackendsFor(deskDiveTarget.provider).length > 1;
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  // Guards against a second install() firing from a rapid double-click on
  // the same not_installed click; never auto-starts on its own.
  const autoInstallStartedRef = useRef(false);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event: PointerEvent) => {
      if (wrapRef.current?.contains(event.target as Node)) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [open]);

  const handleIconClick = () => {
    if (state === 'loading') return;
    if (state === 'not_installed' && !autoInstallStartedRef.current && !deskDiveOffered) {
      autoInstallStartedRef.current = true;
      void install();
    }
    setOpen((prev) => !prev);
  };

  const remedy = doctor?.problems?.[0];
  const percent = Math.max(0, Math.min(100, operation?.percent ?? 0));
  const accessibility = doctor?.permissions.accessibility;
  const screenRecording = doctor?.permissions.screenRecording;
  // Only macOS has grants for the user to give. Rendering this row elsewhere
  // would show two controls whose click handler cannot do anything, which reads
  // as a broken permission rather than an absent one.
  const showPermissions = doctor?.permissions.model === 'macos-tcc';

  const iconClassName = [
    'chat-hud-cua',
    usingDeskDive && enabled && (deskDive.status === 'paused' || deskDive.status === 'reviewing') && 'chat-hud-cua-paused',
    state === 'unsupported' && 'chat-hud-cua-unsupported',
    state === 'not_installed' && 'chat-hud-cua-not-installed',
    state === 'installing' && 'chat-hud-cua-installing',
    state === 'error' && 'chat-hud-cua-error',
    state === 'ready' && (enabled ? 'chat-hud-cua-on' : 'chat-hud-cua-off'),
  ].filter(Boolean).join(' ');

  const iconStyle: CSSProperties | undefined = state === 'installing'
    ? ({ '--cua-percent': `${percent}%` } as CSSProperties)
    : undefined;

  return (
    <div className="chat-hud-cua-wrap" ref={wrapRef}>
      <button
        type="button"
        className={iconClassName}
        style={iconStyle}
        onClick={handleIconClick}
        aria-label={t('computerUse')}
        aria-pressed={state === 'ready' ? enabled : undefined}
        aria-expanded={open}
        disabled={state === 'loading'}
        title={
          state === 'unsupported' ? ui('notAvailableOnThisPlatform')
            : state === 'not_installed' ? ui('installComputerUse')
              : state === 'installing' ? ui('installingComputerUseValue', { value: percent })
                : state === 'error' ? ui('computerUseNeedsAttention')
                  : enabled ? ui('computerCapabilityIsOn') : ui('computerCapabilityIsOff')
        }
      >
        <svg viewBox="0 0 20 16" aria-hidden="true" className="chat-cua-glyph">
          <rect x="1" y="1" width="18" height="12" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
          <path d="M7 15h6M10 13v2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      </button>
      {open ? (
        <div className="chat-hud-switch-panel chat-hud-cua-panel" role="menu">
          {deskDiveTarget ? (
            <DeskDiveControls
              provider={deskDiveTarget.provider}
              backend={backend}
              onBackendChange={deskDiveTarget.onBackendChange}
              computerEnabled={enabled}
              deskDive={deskDive}
              onRevealSetup={(target) => { void window.chatHud?.revealSetup?.(target); }}
            />
          ) : null}
          {state === 'unsupported' ? (
            <p className="chat-hud-cua-note">{t('notAvailableOnThis')}</p>
          ) : null}

          {state === 'not_installed' ? (
            <>
              {deskDiveOffered ? (
                <button type="button" className="chat-hud-switch-item" onClick={() => void install()}>
                  {ui('installComputerUse')}
                </button>
              ) : <p className="chat-hud-cua-note">{t('startingInstall')}</p>}
              {error ? <p className="chat-hud-cua-note chat-hud-cua-remedy">{error}</p> : null}
            </>
          ) : null}

          {state === 'installing' ? (
            <>
              <p className="chat-hud-cua-note">{operation?.phase || 'installing'} — {percent}%</p>
              <button type="button" className="chat-hud-switch-item" onClick={() => void cancel()}>
                {t('cancel')}
              </button>
            </>
          ) : null}

          {state === 'error' ? (
            <>
              <p className="chat-hud-cua-note">{remedy?.message || error || 'The computer-use driver needs attention.'}</p>
              {remedy?.remedy ? <p className="chat-hud-cua-note chat-hud-cua-remedy">{remedy.remedy}</p> : null}
              <button type="button" className="chat-hud-switch-item" onClick={() => void repair()}>
                {t('repair')}
              </button>
              <button type="button" className="chat-hud-switch-item" onClick={() => void install()}>
                {t('retryInstall')}
              </button>
            </>
          ) : null}

          {state === 'ready' ? (
            <>
              <p className={`chat-hud-cua-note chat-hud-cua-status${enabled ? '' : ' is-off'}`}>
                <span aria-hidden="true" />
                {enabled ? 'Computer control on' : 'Computer control off'}
              </p>
              <button type="button" className="chat-hud-switch-item chat-hud-cua-toggle" onClick={() => onToggle(!enabled)}>
                {enabled ? ui('turnOff') : ui('turnOn')}
              </button>
              {/* The driver runs as a child of Cortex (EmbeddedCuaDriverHost),
                 so it acts under Cortex's own TCC grants -- there is no
                 separate CuaDriver grant to ask for. These are always offered
                 rather than gated on a detected problem, because the probe
                 fails to `unknown` whenever the bridge is unreachable. */}
              {showPermissions && !usingDeskDive && !usingOpenAi ? (
              <div className="chat-hud-cua-permissions">
                <span>{t('permissions')}</span>
                <button
                  type="button"
                  className={`chat-hud-switch-item chat-hud-cua-permission${accessibility === 'granted' ? ' is-granted' : ''}`}
                  title={t('grantCortexAccessibility')}
                  onClick={() => { void window.chatHud?.revealSetup?.('accessibility'); }}
                >
                  <span>{t('accessibility')}</span>
                  <span>{permissionLabel(accessibility)}{accessibility === 'denied' ? ' ›' : ''}</span>
                </button>
                <button
                  type="button"
                  className={`chat-hud-switch-item chat-hud-cua-permission${screenRecording === 'granted' ? ' is-granted' : ''}`}
                  title={t('grantCortexScreenRecording')}
                  onClick={() => { void window.chatHud?.revealSetup?.('screen-recording'); }}
                >
                  <span>{t('screenRecording')}</span>
                  <span>{permissionLabel(screenRecording)}{screenRecording === 'denied' ? ' ›' : ''}</span>
                </button>
              </div>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
