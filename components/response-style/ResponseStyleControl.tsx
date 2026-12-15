'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ChevronDown, SlidersHorizontal } from 'lucide-react';
import type { EngineKind } from '@/lib/engines/types';
import type { ResponseStyleDefinition } from '@/lib/response-style/types';
import { useResponseStyleControl, type ResponseStyleSession } from './useResponseStyleControl';
import { ResponseStyleOption } from './ResponseStyleOption';
import styles from './response-style.module.css';

export function ResponseStyleControl({
  provider,
  session,
  appliesNextTurn = false,
  refreshKey,
  draftOverride = 'inherit',
  onDraftOverrideChange,
}: {
  provider: EngineKind;
  session: ResponseStyleSession | null;
  appliesNextTurn?: boolean;
  refreshKey?: string;
  draftOverride?: 'inherit' | 'normal';
  onDraftOverrideChange?: (override: 'inherit' | 'normal') => void;
}) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('responseStyle');
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const {
    error,
    global,
    loading,
    refresh,
    resolution,
    saving,
    selectedDefault,
    updateGlobal,
    updateSession,
  } = useResponseStyleControl({ provider, session, refreshKey });

  useEffect(() => {
    if (!open) return;
    const closeOnPointer = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', closeOnPointer);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('mousedown', closeOnPointer);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    void refresh().catch(() => undefined);
  }, [open, refresh]);

  if (!loading && !error && global?.styles.length === 0) return null;

  const providerSupported = resolution?.providerStatus.supported === true;
  const effectiveStyle = !session && draftOverride === 'normal' ? null : resolution?.effectiveStyle ?? null;
  const effectiveName = effectiveStyle?.name ?? 'Normal';
  const active = effectiveStyle !== null;
  const sessionOverride = resolution?.override ?? 'inherit';
  const disabled = loading || saving || !providerSupported;
  const title = error
    ? 'Response style could not be loaded'
    : providerSupported
      ? `${effectiveName} is effective for this conversation${!session && draftOverride === 'normal' ? ' when its first turn starts' : ''}`
      : resolution?.providerStatus.reason ?? 'Response styles are unavailable for this provider.';

  const chooseSession = (override: 'inherit' | 'normal') => {
    setOpen(false);
    if (override !== sessionOverride) void updateSession(override);
  };

  const chooseGlobal = (style: ResponseStyleDefinition | null) => {
    setOpen(false);
    if (style?.appId !== global?.settings.defaultStyle?.appId || style?.id !== global?.settings.defaultStyle?.styleId) {
      void updateGlobal(style);
    }
  };

  return (
    <div className={`${styles.root} composer-popover-root`} ref={rootRef}>
      <button
        type="button"
        className={`${styles.control}${active ? ` ${styles.active}` : ''}`}
        disabled={loading || saving}
        aria-label={ui('responseStyleValue', { value: effectiveName })}
        aria-haspopup="menu"
        aria-expanded={open}
        title={title}
        onClick={() => setOpen((current) => !current)}
      >
        <SlidersHorizontal size={15} strokeWidth={2.2} aria-hidden="true" />
        <span className={styles.label}>{t("style")}</span>
        <span className={styles.status}>{loading ? ui('loadingStatus') : effectiveName}</span>
        <ChevronDown className={styles.chevron} size={13} strokeWidth={2.3} aria-hidden="true" />
      </button>
      {open && (
        <div className={styles.menu} role="menu" aria-label={t("responseStyle")}>
          <div className={styles.heading}>{t("thisConversation")}</div>
          {session ? (
            <>
              <ResponseStyleOption
                checked={sessionOverride === 'inherit'}
                disabled={disabled}
                label={ui('useCortexDefault')}
                detail={selectedDefault ? `Currently ${selectedDefault.name}.` : 'Currently Normal.'}
                onClick={() => chooseSession('inherit')}
              />
              <ResponseStyleOption
                checked={sessionOverride === 'normal'}
                disabled={disabled}
                label={ui('normal')}
                detail="Use normal Cortex output for this conversation."
                onClick={() => chooseSession('normal')}
              />
            </>
          ) : (
            <>
              <ResponseStyleOption
                checked={draftOverride === 'inherit'}
                disabled={disabled}
                label={ui('useCortexDefault')}
                detail={selectedDefault ? `This new conversation will start with ${selectedDefault.name}.` : 'This new conversation will start with Normal output.'}
                onClick={() => onDraftOverrideChange?.('inherit')}
              />
              <ResponseStyleOption
                checked={draftOverride === 'normal'}
                disabled={disabled}
                label={ui('normal')}
                detail="Start this new conversation with normal Cortex output."
                onClick={() => onDraftOverrideChange?.('normal')}
              />
            </>
          )}
          <div className={styles.heading}>{t("cortexDefault")}</div>
          {(global?.styles ?? []).map((style) => (
            <ResponseStyleOption
              key={`${style.appId}:${style.id}`}
              checked={global?.settings.enabled === true && global.settings.defaultStyle?.appId === style.appId && global.settings.defaultStyle?.styleId === style.id}
              disabled={saving}
              label={style.name}
              detail={style.description ?? `Installed by ${style.appId}.`}
              onClick={() => chooseGlobal(style)}
            />
          ))}
          <ResponseStyleOption
            checked={!global?.settings.enabled || global.settings.defaultStyle === null}
            disabled={saving}
            label={ui('normal')}
            detail="Use normal output for conversations that inherit the Cortex default."
            onClick={() => chooseGlobal(null)}
          />
          {appliesNextTurn && <div className={styles.notice}>{t("changesApplyNextTurn")}</div>}
          {!providerSupported && <div className={`${styles.notice} ${styles.warning}`}>{resolution?.providerStatus.reason ?? 'Response styles are unavailable for this provider.'}</div>}
          {error && <div className={`${styles.notice} ${styles.warning}`}>{error}</div>}
        </div>
      )}
    </div>
  );
}
