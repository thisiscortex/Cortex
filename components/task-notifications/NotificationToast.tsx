'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { toastPlacement } from './toastPlacement';
import { useTranslations } from 'next-intl';
import { X } from 'lucide-react';
import { playNotificationSound } from './playNotificationSound';
import type { InAppTaskNotification, TaskNotificationPreferences } from './types';
import { openDotPanel } from '../dots/dotsEvents';
import styles from './NotificationToast.module.css';

interface ToastRecord extends InAppTaskNotification { id: number }

function visibleRects(selector: string): DOMRect[] {
  return [...document.querySelectorAll(selector)]
    .map((element) => element.getBoundingClientRect())
    .filter((rect) => rect.width > 0 && rect.height > 0);
}

function currentPlacement(): CSSProperties {
  return toastPlacement(
    document.documentElement.clientWidth || window.innerWidth,
    document.documentElement.clientHeight || window.innerHeight,
    visibleRects('[data-native-view-host]'),
    visibleRects('[data-toast-avoid]'),
  );
}

function validNotification(value: unknown): value is InAppTaskNotification {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const item = value as Partial<InAppTaskNotification>;
  return typeof item.providerLabel === 'string' && item.providerLabel.length > 0 && item.providerLabel.length <= 40
    && (item.kind === 'task_completed' || item.kind === 'approval_required' || item.kind === 'question_required' || item.kind === 'dot_message')
    && typeof item.label === 'string' && item.label.length <= 120 && !/[\u0000-\u001f\u007f]/.test(item.label)
    && typeof item.body === 'string' && item.body.length <= 180 && !/[\u0000-\u001f\u007f]/.test(item.body)
    && (item.action === undefined || item.kind === 'approval_required'
      && item.action.type === 'allow_once' && /^[0-9a-f-]{36}$/i.test(item.action.token))
    && Number.isFinite(item.emittedAt)
    && !!item.activation && typeof item.activation === 'object';
}

export function NotificationToast() {
  const t = useTranslations('taskNotifications');
  const [toasts, setToasts] = useState<ToastRecord[]>([]);
  const [placement, setPlacement] = useState<CSSProperties>({});
  const nextId = useRef(1);
  const timers = useRef(new Set<number>());

  useEffect(() => {
    const bridge = window.claudeSessions?.taskNotifications;
    const stopToasts = bridge?.onInAppNotification?.((value) => {
      if (!validNotification(value)) return;
      const id = nextId.current++;
      setPlacement(currentPlacement());
      setToasts((current) => [...current, { ...value, id }].slice(-3));
      const timer = window.setTimeout(() => {
        timers.current.delete(timer);
        setToasts((current) => current.filter((toast) => toast.id !== id));
      }, 6_000);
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
  useEffect(() => {
    if (!toasts.length) return undefined;
    // An approval card can appear or scroll into the stack's corner after the
    // toast is already up, so placement follows the page while toasts show.
    let frame = 0;
    const update = () => {
      frame = 0;
      const next = currentPlacement();
      setPlacement((current) => (JSON.stringify(current) === JSON.stringify(next) ? current : next));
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
  }, [toasts.length]);

  if (!toasts.length) return null;
  return <div className={styles.stack} style={placement} aria-live="polite">
    {toasts.map((toast) => {
      const title = toast.kind === 'dot_message'
        ? toast.label || t('toastDotTitle')
        : toast.label || (toast.kind === 'approval_required'
        ? t('toastApprovalTitle')
        : toast.kind === 'question_required'
          ? t('toastQuestionTitle')
          : t('toastTaskTitle'));
      const body = toast.kind === 'dot_message'
        ? toast.body
        : toast.kind === 'approval_required'
        ? t('toastApprovalBody', { provider: toast.providerLabel })
        : toast.kind === 'question_required'
          ? t('toastQuestionBody', { provider: toast.providerLabel })
          : toast.body || t('toastTaskBody', { provider: toast.providerLabel });
      const open = () => {
        dismiss(toast.id);
        if (toast.activation.type === 'dot') { openDotPanel(toast.activation.dotId); return; }
        void window.claudeSessions?.taskNotifications?.activate?.({ activation: toast.activation, pendingKind: toast.pendingKind });
      };
      return <div key={toast.id} className={styles.toast}>
        <button type="button" className={styles.open} onClick={open}>
          <span className={styles.title}>{title}</span>
          <span className={styles.body}>{body}</span>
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
  </div>;
}
