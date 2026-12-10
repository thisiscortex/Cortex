import { readUiResource, invalidateUiRead } from '../session-workspace/uiReadCache';
import { useAppStore } from '@/lib/stores/app-store';
import { useEffect, useState } from 'react';
import { attentionPollDelay } from '@/lib/poll-attention';

export interface AppProgramSession {
  provider: string;
  slug: string;
  sessionId: string;
}

export interface AppProgram {
  appId: string;
  state: 'running' | 'stopped' | 'error';
  label: string;
  detail: string;
  subscriptions: number;
  lastEventAt: string | null;
  sessions: AppProgramSession[];
  updatedAt: string;
  stale: boolean;
}

let installedRevision: string | undefined;
// Visible windows keep the 10 s heartbeat cadence; a hidden one slows down.
const POLL_MS = 10_000;
const HIDDEN_POLL_MS = 30_000;

/** App programs (API 1.12 `program.status`) bound to one session. */
export function useAppPrograms(slug: string | null, sessionId: string | null): AppProgram[] {
  const installedProducts = useAppStore(state => state.installedProducts);
  const [programs, setPrograms] = useState<AppProgram[]>([]);

  useEffect(() => {
    if (!slug || !sessionId) {
      setPrograms([]);
      return;
    }
    let cancelled = false;
    let timer: number | null = null;
    // No installed app may report a program: read once and stop. This effect
    // re-runs when `installedProducts` changes, so an install resumes polling.
    let capable = true;
    const load = async () => {
      try {
        // Timers can fire slightly early; never reuse an almost-ten-second
        // snapshot and accidentally defer this tick for another whole period.
        const data = await readUiResource<{ programs?: AppProgram[]; programCapable?: boolean }>('/api/appstore/programs', POLL_MS - 500);
        if (cancelled) return;
        // An older host omits the field; keep polling as before.
        capable = data.programCapable !== false;
        const next = (data.programs ?? []).filter(program => program.sessions.some(session => session.slug === slug && session.sessionId === sessionId));
        setPrograms(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next);
      } catch {
        // A disconnected status feed cannot prove a watcher is still running.
        if (!cancelled) setPrograms([]);
      }
    };
    const schedule = () => {
      if (cancelled || !capable) return;
      timer = window.setTimeout(() => {
        timer = null;
        void load().finally(schedule);
      }, attentionPollDelay(POLL_MS, { unfocusedMs: POLL_MS, hiddenMs: HIDDEN_POLL_MS }));
    };
    const revision = JSON.stringify(installedProducts);
    if (revision !== installedRevision) { installedRevision = revision; invalidateUiRead('/api/appstore/programs'); }
    void load().finally(schedule);
    const onFocus = () => {
      if (!capable) return;
      invalidateUiRead('/api/appstore/programs');
      void load();
    };
    window.addEventListener('focus', onFocus);
    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [slug, sessionId, installedProducts]);

  return programs.filter((program) => program.sessions
    .some((session) => session.slug === slug && session.sessionId === sessionId));
}
