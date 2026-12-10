'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, House, Power, RefreshCw, Smartphone, SquareStack, Unplug, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { DeviceKeyboardCapture, type DeviceKeyboardCaptureHandle } from '@/components/mobile-emulator/DeviceKeyboardCapture';
import { AndroidEmulatorFrame } from './AndroidEmulatorFrame';
import type { AndroidEmulatorDevice, AndroidEmulatorFrame as Frame, AndroidEmulatorStatus } from './types';
import styles from '../ios-simulator/ios-simulator.module.css';

const EMPTY_STATUS: AndroidEmulatorStatus = { available: false, reason: null, interactiveHelper: false, attachment: null };

export function AndroidEmulatorPanel({ owner, onClose }: { owner: string; onClose: () => void }) {
  const t = useTranslations('androidEmulator');
  const api = typeof window === 'undefined' ? undefined : window.claudeSessions?.androidEmulator;
  const [status, setStatus] = useState<AndroidEmulatorStatus>(EMPTY_STATUS);
  const [devices, setDevices] = useState<AndroidEmulatorDevice[]>([]);
  const [selected, setSelected] = useState('');
  const [frame, setFrame] = useState<Frame | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [typing, setTyping] = useState('');
  const [keyboardFocused, setKeyboardFocused] = useState(false);
  const [agentAction, setAgentAction] = useState<string | null>(null);
  const gestureStart = useRef<{ x: number; y: number } | null>(null);
  const keyboardRef = useRef<DeviceKeyboardCaptureHandle>(null);
  const previousOwner = useRef(owner);

  const refresh = useCallback(async () => {
    if (!api) { setStatus(EMPTY_STATUS); return; }
    setError(null);
    try {
      const [next, inventory] = await Promise.all([api.status(owner), api.list()]);
      setStatus(next);
      setDevices(inventory.devices);
      setSelected((current) => inventory.devices.some((device) => device.id === current)
        ? current
        : inventory.devices.find((device) => device.state === 'Booted')?.id || inventory.devices[0]?.id || '');
    } catch (nextError) { setError(nextError instanceof Error ? nextError.message : t('genericError')); }
  }, [api, owner, t]);

  useEffect(() => {
    if (!api) return;
    const fromOwner = previousOwner.current;
    previousOwner.current = owner;
    const removeFrame = api.onFrame((frame) => {
      if (frame.owner !== owner) return;
      setFrame(frame);
    });
    const removeChanged = api.onChanged((payload) => { if (payload.owner === owner) setStatus(payload.status); });
    const removeError = api.onError((payload) => { if (payload.owner === owner) setError(payload.message); });
    const removeActivity = api.onAgentActivity((payload) => { if (payload.owner === owner) setAgentAction(payload.active ? payload.action : null); });
    void (async () => {
      if (fromOwner !== owner && fromOwner.startsWith('draft:') && owner.startsWith('session:')) await api.adopt(fromOwner, owner);
      await refresh();
      setStatus(await api.activate(owner));
    })().catch((nextError) => setError(nextError instanceof Error ? nextError.message : t('genericError')));
    return () => { removeFrame(); removeChanged(); removeError(); removeActivity(); void api.deactivate(owner).catch(() => undefined); };
  }, [api, owner, refresh, t]);

  const run = useCallback(async (operation: () => Promise<unknown>) => {
    setBusy(true); setError(null);
    try { await operation(); } catch (nextError) { setError(nextError instanceof Error ? nextError.message : t('genericError')); }
    finally { setBusy(false); }
  }, [t]);
  const focusKeyboard = useCallback(() => {
    requestAnimationFrame(() => keyboardRef.current?.focus());
  }, []);
  const keyboardError = useCallback((nextError: unknown) => {
    setError(nextError instanceof Error ? nextError.message : t('genericError'));
  }, [t]);
  const point = useCallback((event: React.PointerEvent<HTMLCanvasElement>) => {
    const size = status.attachment?.pointSize;
    const rect = event.currentTarget.getBoundingClientRect();
    if (!size || rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: Math.max(0, Math.min(size.width, ((event.clientX - rect.left) / rect.width) * size.width)),
      y: Math.max(0, Math.min(size.height, ((event.clientY - rect.top) / rect.height) * size.height)),
    };
  }, [status.attachment?.pointSize]);
  const framePresented = useCallback((sequence: number) => api?.framePresented(owner, sequence), [api, owner]);

  const attached = status.attachment;
  const activeAction = agentAction ?? attached?.agentAction ?? null;
  const selectedDevice = useMemo(() => devices.find((device) => device.id === selected) || null, [devices, selected]);
  return (
    <section className={styles.panel} aria-label={t('title')}>
      <header className={styles.header}>
        <div className={styles.title}><Smartphone size={16} aria-hidden="true" /> {t('title')} <span>{t('beta')}</span></div>
        <div className={styles.headerActions}>
          <button type="button" onClick={() => void refresh()} disabled={busy} title={t('refresh')}><RefreshCw size={15} /></button>
          <button type="button" onClick={onClose} title={t('close')}><X size={16} /></button>
        </div>
      </header>
      {error ? <div className={styles.error} role="alert">{error}</div> : null}
      {!status.available ? (
        <div className={styles.empty}><Smartphone size={34} /><strong>{t('unavailable')}</strong><p>{status.reason || t('setupHint')}</p></div>
      ) : !attached ? (
        <div className={styles.attach}>
          <Smartphone size={36} /><strong>{t('attachTitle')}</strong><p>{t('attachDescription')}</p>
          <select value={selected} onChange={(event) => setSelected(event.target.value)} disabled={busy || !devices.length}>
            {!devices.length ? <option value="">{t('noDevices')}</option> : null}
            {devices.map((device) => <option key={device.id} value={device.id}>{device.name}{device.state === 'Booted' ? ` · ${t('booted')}` : ''}</option>)}
          </select>
          <button className={styles.primary} type="button" disabled={busy || !selectedDevice} onClick={() => selectedDevice && void run(async () => setStatus(await api!.attach(owner, selectedDevice.id)))}>
            {busy ? t('attaching') : t('attach')}
          </button>
        </div>
      ) : (
        <>
          <div className={styles.deviceBar}>
            <div><strong>{attached.device.name}</strong><span>{activeAction ? t('agentUsing') : attached.device.serial}</span></div>
            <div className={styles.deviceActions}>
              <button type="button" disabled={busy || !!activeAction} onClick={() => void run(() => api!.button(owner, 'back'))} title={t('back')}><ArrowLeft size={15} /></button>
              <button type="button" disabled={busy || !!activeAction} onClick={() => void run(() => api!.button(owner, 'home'))} title={t('home')}><House size={15} /></button>
              <button type="button" disabled={busy || !!activeAction} onClick={() => void run(() => api!.button(owner, 'recent'))} title={t('recent')}><SquareStack size={15} /></button>
              <button type="button" disabled={busy || !!activeAction} onClick={() => void run(async () => setStatus(await api!.detach(owner)))} title={t('detach')}><Unplug size={15} /></button>
              <button type="button" disabled={busy || !!activeAction} onClick={() => void run(async () => setStatus(await api!.shutdown(owner)))} title={t('shutdown')}><Power size={15} /></button>
            </div>
          </div>
          {attached.buildJob ? <div className={styles.buildStatus} role="status">
            {attached.buildJob.state === 'running'
              ? t('buildRunning', { phase: attached.buildJob.phase })
              : attached.buildJob.state === 'succeeded'
                ? t('buildSucceeded', { packageName: attached.buildJob.result?.packageName || '' })
                : attached.buildJob.state === 'cancelled'
                  ? t('buildCancelled')
                  : t('buildFailed', { message: attached.buildJob.error?.message || t('genericError') })}
          </div> : null}
          <div className={styles.canvas}>
            {frame ? <AndroidEmulatorFrame key={frame.encoding} frame={frame} label={t('liveAlt', { device: attached.device.name })} title={t('keyboardHint')} onPresented={framePresented} className={`${!activeAction ? styles.interactive : ''}${keyboardFocused ? ` ${styles.keyboardFocused}` : ''}`}
              onPointerDown={(event) => { if (busy || activeAction) return; gestureStart.current = point(event); event.currentTarget.setPointerCapture?.(event.pointerId); }}
              onPointerUp={(event) => { const start = gestureStart.current; const end = point(event); gestureStart.current = null; if (!start || !end || busy || activeAction) return; const distance = Math.hypot(end.x - start.x, end.y - start.y); void run(() => distance < 8 ? api!.tap({ owner, x: end.x, y: end.y }) : api!.swipe({ owner, startX: start.x, startY: start.y, endX: end.x, endY: end.y })).then(focusKeyboard); }}
              onPointerCancel={() => { gestureStart.current = null; }} />
              : <div className={styles.waiting}><RefreshCw size={24} /> {t('waiting')}</div>}
            <DeviceKeyboardCapture
              ref={keyboardRef}
              disabled={busy || !!activeAction}
              label={t('keyboardHint')}
              onText={(text) => api!.type(owner, text)}
              onKey={(key) => api!.key(owner, key)}
              onError={keyboardError}
              onFocusChange={setKeyboardFocused}
            />
          </div>
          <form className={styles.keyboard} onSubmit={(event) => { event.preventDefault(); const text = typing; if (!text.trim() || activeAction) return; void run(async () => { await api!.type(owner, text); setTyping(''); }); }}>
            <input value={typing} onChange={(event) => setTyping(event.target.value)} disabled={busy || !!activeAction} placeholder={t('typePlaceholder')} />
            <button type="submit" disabled={busy || !!activeAction || !typing}>{t('typeAction')}</button>
          </form>
        </>
      )}
    </section>
  );
}
