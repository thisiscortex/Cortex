'use client';

import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import { useTranslations } from 'next-intl';
import type { TaskNotificationPreferences } from './types';

/**
 * Owns the notification-preference IPC state for the Settings section:
 * optimistic saves that ignore stale responses, custom-sound import/removal,
 * and a volume draft that commits once per drag/keypress/blur.
 */
export function useNotificationPreferences() {
  const t = useTranslations('taskNotifications');
  const [preferences, setPreferences] = useState<TaskNotificationPreferences | null>(null);
  const preferencesRef = useRef<TaskNotificationPreferences | null>(null);
  const saveSeq = useRef(0);
  const draggingVolume = useRef(false);
  const commitVolumeRef = useRef<() => void>(() => {});
  const [volumeDraft, setVolumeDraft] = useState(0.8);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const applyPreferences = useCallback((next: TaskNotificationPreferences | null) => {
    preferencesRef.current = next;
    setPreferences(next);
    if (next) setVolumeDraft(next.sound.volume);
  }, []);

  useEffect(() => {
    let disposed = false;
    void window.claudeSessions?.taskNotifications?.getPreferences?.().then((value) => {
      if (!disposed && value) applyPreferences(value as TaskNotificationPreferences);
    }).catch(() => { if (!disposed) setError(t('loadPreferencesError')); });
    // Chat or voice can change these while the page is open.
    const stop = window.claudeSessions?.taskNotifications?.onPreferencesChanged?.((value) => {
      if (!disposed && value && typeof value === 'object') applyPreferences(value as TaskNotificationPreferences);
    });
    return () => { disposed = true; stop?.(); };
  }, [applyPreferences, t]);

  const save = useCallback(async (next: TaskNotificationPreferences) => {
    const previous = preferencesRef.current;
    const seq = ++saveSeq.current;
    applyPreferences(next);
    setSaving(true);
    setError(null);
    try {
      const saved = await window.claudeSessions?.taskNotifications?.setPreferences?.(next);
      if (!saved) throw new Error(t('preferencesUnavailable'));
      if (seq === saveSeq.current) applyPreferences(saved as TaskNotificationPreferences);
    } catch {
      if (seq === saveSeq.current) {
        applyPreferences(previous);
        setError(t('savePreferencesError'));
      }
    } finally {
      if (seq === saveSeq.current) setSaving(false);
    }
  }, [applyPreferences, t]);

  const update = useCallback((mutate: (current: TaskNotificationPreferences) => TaskNotificationPreferences) => {
    const current = preferencesRef.current;
    if (current) void save(mutate(current));
  }, [save]);

  const chooseSound = useCallback(async () => {
    const seq = ++saveSeq.current;
    setSaving(true);
    setError(null);
    try {
      const result = await window.claudeSessions?.taskNotifications?.chooseSound?.();
      if (seq === saveSeq.current && result && !result.canceled && result.preferences) {
        applyPreferences(result.preferences as TaskNotificationPreferences);
      }
    } catch {
      if (seq === saveSeq.current) setError(t('importSoundError'));
    } finally {
      if (seq === saveSeq.current) setSaving(false);
    }
  }, [applyPreferences, t]);

  const removeCustomSound = useCallback(async () => {
    const seq = ++saveSeq.current;
    setSaving(true);
    setError(null);
    try {
      const result = await window.claudeSessions?.taskNotifications?.removeCustomSound?.();
      if (seq === saveSeq.current && result) applyPreferences(result as TaskNotificationPreferences);
    } catch {
      if (seq === saveSeq.current) setError(t('savePreferencesError'));
    } finally {
      if (seq === saveSeq.current) setSaving(false);
    }
  }, [applyPreferences, t]);

  const commitVolume = useCallback(() => {
    const current = preferencesRef.current;
    if (!current || current.sound.volume === volumeDraft) return;
    void save({ ...current, sound: { ...current.sound, volume: volumeDraft } });
  }, [save, volumeDraft]);
  commitVolumeRef.current = commitVolume;

  useEffect(() => {
    const finishOutside = () => {
      if (!draggingVolume.current) return;
      draggingVolume.current = false;
      commitVolumeRef.current();
    };
    window.addEventListener('pointerup', finishOutside);
    return () => window.removeEventListener('pointerup', finishOutside);
  }, []);

  /** Handlers for the volume `<input type="range">`; the drag stays local until release. */
  const volumeHandlers = {
    onPointerDown: (event: PointerEvent<HTMLInputElement>) => {
      draggingVolume.current = true;
      try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* Global pointerup remains the fallback. */ }
    },
    onChange: (event: { target: { value: string } }) => setVolumeDraft(Number(event.target.value)),
    onPointerUp: () => { draggingVolume.current = false; commitVolume(); },
    onKeyUp: commitVolume,
    onBlur: () => { draggingVolume.current = false; commitVolume(); },
  };

  return { preferences, saving, error, volumeDraft, update, chooseSound, removeCustomSound, volumeHandlers };
}
