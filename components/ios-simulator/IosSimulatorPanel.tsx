'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { House, Lock, Power, RefreshCw, Smartphone, Unplug, X } from 'lucide-react';
import { DeviceKeyboardCapture, type DeviceKeyboardCaptureHandle } from '@/components/mobile-emulator/DeviceKeyboardCapture';
import { IosSimulatorSetupGuide } from './IosSimulatorSetupGuide';
import type { IosSimulatorDevice, IosSimulatorSetup, IosSimulatorStatus } from './types';
import styles from './ios-simulator.module.css';

const EMPTY_STATUS: IosSimulatorStatus = {
  available: false,
  reason: 'The native simulator bridge is unavailable.',
  interactiveHelper: false,
  attachment: null,
};

export function IosSimulatorPanel({ owner, onClose }: { owner: string; onClose: () => void }) {
  const t = useTranslations('iosSimulator');
  const api = typeof window === 'undefined' ? undefined : window.claudeSessions?.iosSimulator;
  const [status, setStatus] = useState<IosSimulatorStatus>(EMPTY_STATUS);
  const [devices, setDevices] = useState<IosSimulatorDevice[]>([]);
  const [setup, setSetup] = useState<IosSimulatorSetup | null>(null);
  const [selectedUdid, setSelectedUdid] = useState('');
  const [frameUrl, setFrameUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [typing, setTyping] = useState('');
  const [keyboardFocused, setKeyboardFocused] = useState(false);
  const [agentAction, setAgentAction] = useState<string | null>(null);
  const gestureStart = useRef<{ x: number; y: number } | null>(null);
  const keyboardRef = useRef<DeviceKeyboardCaptureHandle>(null);
  const previousOwner = useRef(owner);

  const refresh = useCallback(async () => {
    if (!api) {
      setStatus(EMPTY_STATUS);
      return;
    }
    setError(null);
    try {
      const [nextStatus, inventory] = await Promise.all([api.status(owner), api.list()]);
      setStatus(nextStatus);
      setDevices(inventory.devices);
      setSetup(inventory.setup ?? null);
      setSelectedUdid((current) => current || inventory.devices.find((device) => device.state === 'Booted')?.udid || inventory.devices[0]?.udid || '');
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : t('genericError'));
    }
  }, [api, owner, t]);

  useEffect(() => {
    if (!api) return;
    const fromOwner = previousOwner.current;
    previousOwner.current = owner;
    const removeFrame = api.onFrame((frame) => {
      if (frame.owner !== owner) return;
      const copy = new Uint8Array(frame.bytes.byteLength);
      copy.set(frame.bytes);
      const next = URL.createObjectURL(new Blob([copy.buffer], { type: frame.mimeType }));
      setFrameUrl((current) => {
        if (current) URL.revokeObjectURL(current);
        return next;
      });
    });
    const removeChanged = api.onChanged((payload) => {
      if (payload.owner === owner) setStatus(payload.status);
    });
    const removeError = api.onError((payload) => {
      if (payload.owner === owner) setError(payload.message);
    });
    const removeAgentActivity = api.onAgentActivity((payload) => {
      if (payload.owner === owner) setAgentAction(payload.active ? payload.action : null);
    });
    void (async () => {
      if (fromOwner !== owner && fromOwner.startsWith('draft:') && owner.startsWith('session:')) {
        await api.adopt(fromOwner, owner);
      }
      await refresh();
      setStatus(await api.activate(owner));
    })().catch((nextError) => setError(nextError instanceof Error ? nextError.message : t('genericError')));
    return () => {
      removeFrame();
      removeChanged();
      removeError();
      removeAgentActivity();
      void api.deactivate(owner).catch(() => undefined);
    };
  }, [api, owner, refresh, t]);

  // While the setup guide is showing, re-check when the user returns from Terminal/App Store
  // so a finished step clears the guide without any button press.
  const setupActive = Boolean(setup && devices.length === 0 && !status.attachment);
  useEffect(() => {
    if (!setupActive) return;
    const onFocus = () => { void refresh(); };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [setupActive, refresh]);

  useEffect(() => () => {
    if (frameUrl) URL.revokeObjectURL(frameUrl);
  }, [frameUrl]);

  const run = useCallback(async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : t('genericError'));
    } finally {
      setBusy(false);
    }
  }, [t]);
  const focusKeyboard = useCallback(() => {
    requestAnimationFrame(() => keyboardRef.current?.focus());
  }, []);
  const keyboardError = useCallback((nextError: unknown) => {
    setError(nextError instanceof Error ? nextError.message : t('genericError'));
  }, [t]);

  const pointFromPointer = useCallback((event: React.PointerEvent<HTMLImageElement>) => {
    const pointSize = status.attachment?.pointSize;
    if (!pointSize) return null;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: Math.max(0, Math.min(pointSize.width, ((event.clientX - rect.left) / rect.width) * pointSize.width)),
      y: Math.max(0, Math.min(pointSize.height, ((event.clientY - rect.top) / rect.height) * pointSize.height)),
    };
  }, [status.attachment?.pointSize]);

  const attached = status.attachment;
  const keyboardEnabled = Boolean(attached?.keyboard ?? attached?.interactive);
  const activeAgentAction = agentAction ?? attached?.agentAction ?? null;
  const selectedDevice = useMemo(() => devices.find((device) => device.udid === selectedUdid) || null, [devices, selectedUdid]);

  return (
    <section className={styles.panel} aria-label={t('title')}>
      <header className={styles.header}>
        <div className={styles.title}><Smartphone size={16} aria-hidden="true" /> {t('title')} <span>{t('beta')}</span></div>
        <div className={styles.headerActions}>
          <button type="button" onClick={() => void refresh()} disabled={busy} title={t('refresh')} aria-label={t('refresh')}>
            <RefreshCw size={15} aria-hidden="true" />
          </button>
          <button type="button" onClick={onClose} title={t('close')} aria-label={t('close')}>
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      </header>

      {error ? <div className={styles.error} role="alert">{error}</div> : null}

      {!status.available ? (
        <div className={styles.empty}>
          <Smartphone size={34} aria-hidden="true" />
          <strong>{t('needsMac')}</strong>
          <p>{status.reason || t('setupHint')}</p>
        </div>
      ) : !attached && setup && devices.length === 0 ? (
        <IosSimulatorSetupGuide setup={setup} api={api} busy={busy} onRetry={() => void run(refresh)} />
      ) : !attached ? (
        <div className={styles.attach}>
          <Smartphone size={36} aria-hidden="true" />
          <strong>{t('attachTitle')}</strong>
          <p>{t('attachDescription')}</p>
          <select value={selectedUdid} onChange={(event) => setSelectedUdid(event.target.value)} disabled={busy || devices.length === 0}>
            {devices.length === 0 ? <option value="">{t('noDevices')}</option> : null}
            {devices.map((device) => (
              <option key={device.udid} value={device.udid}>{device.name} · {device.runtime}{device.state === 'Booted' ? ` · ${t('booted')}` : ''}</option>
            ))}
          </select>
          <button className={styles.primary} type="button" disabled={busy || !selectedDevice} onClick={() => {
            if (selectedDevice) void run(async () => setStatus(await api!.attach(owner, selectedDevice.udid)));
          }}>
            {busy ? t('attaching') : t('attach')}
          </button>
          {!status.interactiveHelper ? <small>{t('helperHint')}</small> : null}
        </div>
      ) : (
        <>
          <div className={styles.deviceBar}>
            <div><strong>{attached.device.name}</strong><span>{activeAgentAction ? t('agentUsing') : attached.device.runtime}</span></div>
            <div className={styles.deviceActions}>
              <button type="button" disabled={busy || !!activeAgentAction || !keyboardEnabled} onClick={() => void run(() => api!.button(owner, 'home'))} title={t('home')} aria-label={t('home')}><House size={15} aria-hidden="true" /></button>
              <button type="button" disabled={busy || !!activeAgentAction || !keyboardEnabled} onClick={() => void run(() => api!.button(owner, 'lock'))} title={t('lock')} aria-label={t('lock')}><Lock size={15} aria-hidden="true" /></button>
              <button type="button" disabled={busy || !!activeAgentAction} onClick={() => void run(async () => setStatus(await api!.detach(owner)))} title={t('detach')} aria-label={t('detach')}><Unplug size={15} aria-hidden="true" /></button>
              <button type="button" disabled={busy || !!activeAgentAction} onClick={() => void run(async () => setStatus(await api!.shutdown(owner)))} title={t('shutdown')} aria-label={t('shutdown')}><Power size={15} aria-hidden="true" /></button>
            </div>
          </div>
          {attached.buildJob ? (
            <div className={styles.buildStatus} role="status">
              {attached.buildJob.state === 'running'
                ? t('buildRunning', { phase: attached.buildJob.phase })
                : attached.buildJob.state === 'succeeded'
                  ? t('buildSucceeded', { scheme: attached.buildJob.result?.scheme || '' })
                  : attached.buildJob.state === 'cancelled'
                    ? t('buildCancelled')
                    : t('buildFailed', { message: attached.buildJob.error?.message || t('genericError') })}
            </div>
          ) : null}
          <div className={styles.canvas}>
            {frameUrl ? (
              <img
                src={frameUrl}
                alt={t('liveAlt', { device: attached.device.name })}
                title={t('keyboardHint')}
                draggable={false}
                className={`${attached.interactive && !activeAgentAction ? styles.interactive : ''}${keyboardFocused ? ` ${styles.keyboardFocused}` : ''}`}
                onPointerDown={(event) => {
                  if (busy || activeAgentAction) return;
                  gestureStart.current = attached.interactive ? pointFromPointer(event) : null;
                  event.currentTarget.setPointerCapture?.(event.pointerId);
                }}
                onPointerUp={(event) => {
                  const start = gestureStart.current;
                  const end = pointFromPointer(event);
                  gestureStart.current = null;
                  if (busy || activeAgentAction) return;
                  if (!attached.interactive) { focusKeyboard(); return; }
                  if (!start || !end) return;
                  const distance = Math.hypot(end.x - start.x, end.y - start.y);
                  void run(() => distance < 8
                    ? api!.tap({ owner, x: end.x, y: end.y })
                    : api!.swipe({ owner, startX: start.x, startY: start.y, endX: end.x, endY: end.y })).then(focusKeyboard);
                }}
                onPointerCancel={() => { gestureStart.current = null; }}
              />
            ) : <div className={styles.waiting}><RefreshCw size={24} aria-hidden="true" /> {t('waiting')}</div>}
            <DeviceKeyboardCapture
              ref={keyboardRef}
              disabled={busy || !!activeAgentAction || !keyboardEnabled}
              label={t('keyboardHint')}
              onText={(text) => api!.type(owner, text)}
              onKey={(key) => api!.key(owner, key)}
              onError={keyboardError}
              onFocusChange={setKeyboardFocused}
            />
          </div>
          <form className={styles.keyboard} onSubmit={(event) => {
            event.preventDefault();
            const text = typing;
            if (!text.trim() || !keyboardEnabled || activeAgentAction) return;
            void run(async () => {
              await api!.type(owner, text);
              setTyping('');
            });
          }}>
            <input value={typing} onChange={(event) => setTyping(event.target.value)} disabled={busy || !!activeAgentAction || !keyboardEnabled} placeholder={keyboardEnabled ? t('typePlaceholder') : t('helperPlaceholder')} />
            <button type="submit" disabled={busy || !!activeAgentAction || !keyboardEnabled || !typing}>{t('typeAction')}</button>
          </form>
          {!keyboardEnabled ? <div className={styles.notice}>{t('readonlyNotice')}</div>
            : !attached.interactive ? <div className={styles.notice}>{t('keyboardOnlyNotice')}</div> : null}
        </>
      )}
    </section>
  );
}

export default IosSimulatorPanel;
