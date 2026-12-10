'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { TOAST_CORNERS, toastPlacement, type ToastCorner } from './toastPlacement';
import { useTranslations } from 'next-intl';
import { X } from 'lucide-react';
import { playNotificationSound } from './playNotificationSound';
import type { InAppTaskNotification, TaskNotificationPreferences } from './types';
import { openDotPanel } from '../dots/dotsEvents';
import styles from './NotificationToast.module.css';

interface ToastRecord extends InAppTaskNotification { id: number; corner: ToastCorner }

const TOAST_MS = 6_000;
// An app alert is something to read, not just a status: it stays longer.
const ALERT_TOAST_MS = 12_000;
const MIN_TOAST_SEC = 4;
const MAX_TOAST_SEC = 30;

function visibleRects(selector: string): DOMRect[] {
  return [...document.querySelectorAll(selector)]
    .map((element) => element.getBoundingClientRect())
    .filter((rect) => rect.width > 0 && rect.height > 0);
}

function currentPlacement(corner: ToastCorner): CSSProperties {
  return toastPlacement(
    document.documentElement.clientWidth || window.innerWidth,
    document.documentElement.clientHeight || window.innerHeight,
    visibleRects('[data-native-view-host]'),
    visibleRects('[data-toast-avoid]'),
    corner,
  );
}

function cornerOf(value: InAppTaskNotification): ToastCorner {
  const placement = value.presentation?.placement;
  return placement && TOAST_CORNERS.includes(placement) ? placement : 'auto';
}

function toastMs(value: InAppTaskNotification): number {
  if (value.kind !== 'app_alert') return TOAST_MS;
  const seconds = value.presentation?.durationSec;
  return Number.isInteger(seconds) && seconds! >= MIN_TOAST_SEC && seconds! <= MAX_TOAST_SEC ? seconds! * 1000 : ALERT_TOAST_MS;
}

function boundedBody(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 300 && value.split('\n').length <= 4
    && value.split('\n').every((line) => boundedText(line, 300));
}

function boundedText(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value);
}

function validNotification(value: unknown): value is InAppTaskNotification {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const item = value as Partial<InAppTaskNotification>;
  const alertOk = item.kind === 'app_alert'
    ? !!item.alert && boundedText(item.alert.title, 80) && item.alert.title.length > 0 && boundedBody(item.alert.body) && !!item.label
    : item.alert === undefined;
  return typeof item.providerLabel === 'string' && item.providerLabel.length > 0 && item.providerLabel.length <= 40
    && (item.kind === 'task_completed' || item.kind === 'approval_required' || item.kind === 'question_required' || item.kind === 'app_alert' || item.kind === 'dot_message')
    && boundedText(item.label, 120)
    && typeof item.body === 'string' && item.body.length <= 180 && !/[\u0000-\u001f\u007f]/.test(item.body)
    && (item.action === undefined || item.kind === 'approval_required'
      && item.action.type === 'allow_once' && /^[0-9a-f-]{36}$/i.test(item.action.token))
    && alertOk
    && Number.isFinite(item.emittedAt)
    && !!item.activation && typeof item.activation === 'object';
}

export function NotificationToast() {
  const t = useTranslations('taskNotifications');
  const [toasts, setToasts] = useState<ToastRecord[]>([]);
  // One stack per corner, so an app alert placed on purpose is not dragged
  // along by the next toast that uses the user's corner.
  const [placements, setPlacements] = useState<Partial<Record<ToastCorner, CSSProperties>>>({});
  const nextId = useRef(1);
  const timers = useRef(new Set<number>());

  useEffect(() => {
    const bridge = window.claudeSessions?.taskNotifications;
    const stopToasts = bridge?.onInAppNotification?.((value) => {
      if (!validNotification(value)) return;
      const id = nextId.current++;
      const corner = cornerOf(value);
      setPlacements((current) => ({ ...current, [corner]: currentPlacement(corner) }));
      setToasts((current) => [...current, { ...value, id, corner }].slice(-3));
      const timer = window.setTimeout(() => {
        timers.current.delete(timer);
        setToasts((current) => current.filter((toast) => toast.id !== id));
      }, toastMs(value));
      timers.current.add(timer);
    });
    const stopSounds = bridge?.onPlaySound?.((value) => {
      if (!value || typeof value !== 'object') return;
      void playNotificationSound(value as TaskNotificationPreferences['sound']);
    });
    return () => {
      stopToasts?.();
      stopSounds?.();
      for (const timer of timers.current) window.clearTimeout(timer);
      timers.current.clear();
    };
  }, []);

  const dismiss = (id: number) => setToasts((current) => current.filter((item) => item.id !== id));
  const corners = [...new Set(toasts.map((toast) => toast.corner))];
  const cornerKey = corners.join(',');
  useEffect(() => {
    if (!cornerKey) return undefined;
    // An approval card can appear or scroll into the stack's corner after the
    // toast is already up, so placement follows the page while toasts show.
    let frame = 0;
    const update = () => {
      frame = 0;
      const next = Object.fromEntries(cornerKey.split(',').map((corner) => [corner, currentPlacement(corner as ToastCorner)]));
      setPlacements((current) => (JSON.stringify(current) === JSON.stringify(next) ? current : next));
    };
    const schedule = () => { frame ||= window.requestAnimationFrame(update); };
    const mutations = new MutationObserver(schedule);
    mutations.observe(document.body, { childList: true, subtree: true });
    window.addEventListener('resize', schedule);
    window.addEventListener('scroll', schedule, true);
    schedule();
    return () => {
      mutations.disconnect();
      window.removeEventListener('resize', schedule);
      window.removeEventListener('scroll', schedule, true);
      window.cancelAnimationFrame(frame);
    };
  }, [cornerKey]);

  if (!toasts.length) return null;
  return <>{corners.map((stackCorner) => <div key={stackCorner} className={styles.stack} style={placements[stackCorner]} aria-live="polite">
    {toasts.filter((toast) => toast.corner === stackCorner).map((toast) => {
      const title = toast.kind === 'app_alert' && toast.alert
        ? t('toastAppAlertTitle', { app: toast.label, title: toast.alert.title })
        : toast.kind === 'dot_message'
          ? toast.label || t('toastDotTitle')
        : toast.label || (toast.kind === 'approval_required'
          ? t('toastApprovalTitle')
          : toast.kind === 'question_required'
            ? t('toastQuestionTitle')
            : t('toastTaskTitle'));
      const body = toast.kind === 'app_alert' && toast.alert
        ? toast.alert.body
        : toast.kind === 'dot_message'
          ? toast.body
        : toast.kind === 'approval_required'
          ? t('toastApprovalBody', { provider: toast.providerLabel })
          : toast.kind === 'question_required'
            ? t('toastQuestionBody', { provider: toast.providerLabel })
            : toast.body || t('toastTaskBody', { provider: toast.providerLabel });
      const open = () => {
        dismiss(toast.id);
        if (toast.preview === true) return;
        if (toast.activation.type === 'dot') { openDotPanel(toast.activation.dotId); return; }
        void window.claudeSessions?.taskNotifications?.activate?.({ activation: toast.activation, pendingKind: toast.pendingKind });
      };
      return <div key={toast.id} className={styles.toast}>
        <button type="button" className={styles.open} onClick={open}>
          <span className={styles.title}>{title}</span>
          {body && <span className={styles.body}>{body}</span>}
        </button>
        <button type="button" className={styles.close} aria-label={t('close')} title={t('close')} onClick={() => dismiss(toast.id)}>
          <X size={14} aria-hidden="true" />
        </button>
        {toast.action && <button
          type="button"
          className={styles.allow}
          onClick={() => {
            dismiss(toast.id);
            const approval = window.claudeSessions?.taskNotifications?.allowOnce?.(toast.action);
            if (!approval) { open(); return; }
            void approval.then((ok) => { if (!ok) open(); });
          }}
        >{t('allowOnce')}</button>}
      </div>;
    })}
  </div>)}</>;
}
