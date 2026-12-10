import { useCallback, useEffect, useRef, useState } from 'react';
import type { EngineKind } from '@/lib/engines/types';
import { BACKGROUND_TASK_SUPPORT, type BackgroundTask } from '@/lib/background-tasks/types';
import { attentionPollDelay } from '@/lib/poll-attention';

// Focused cadence; stretched while the window is unfocused or hidden.
const POLL_MS = 2_500;

export function backgroundTasksUrl(provider: string, slug: string, sessionId: string, suffix = ''): string {
  return `/api/session/${encodeURIComponent(slug)}/${encodeURIComponent(sessionId)}/background-tasks${suffix}?provider=${encodeURIComponent(provider)}`;
}

function sameTasks(current: BackgroundTask[], next: BackgroundTask[]): boolean {
  return current.length === next.length && current.every((task, index) => JSON.stringify(task) === JSON.stringify(next[index]));
}

/**
 * The session's background tasks, newest first. Polls while the session's turn
 * is active, while any task still runs, or while the panel is open; otherwise
 * it idles after one read. Only a session change cancels a read in flight: a
 * slow server must not have every poll aborted by turn or panel state flips.
 */
export function useBackgroundTasks(
  provider: EngineKind | null | undefined,
  slug: string | undefined,
  sessionId: string | null | undefined,
  { active, open }: { active: boolean; open: boolean },
) {
  const supported = !!provider && BACKGROUND_TASK_SUPPORT[provider];
  const [tasks, setTasks] = useState<BackgroundTask[]>([]);
  const keepPolling = useRef(false);
  keepPolling.current = active || open;
  const kickRef = useRef<() => void>(() => {});

  useEffect(() => {
    setTasks([]);
    if (!supported || !slug || !sessionId) {
      kickRef.current = () => {};
      return;
    }
    const controller = new AbortController();
    const url = backgroundTasksUrl(provider!, slug, sessionId);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let inFlight = false;
    // A kick during a read asks for one more read, since that read may have
    // started before the change it should reflect (for example a Stop).
    let rerun = false;
    let anyRunning = false;
    const load = async () => {
      if (controller.signal.aborted) return;
      if (inFlight) { rerun = true; return; }
      if (timer) { clearTimeout(timer); timer = undefined; }
      inFlight = true;
      rerun = false;
      try {
        const response = await fetch(url, { cache: 'no-store', signal: controller.signal });
        if (response.ok) {
          const data = await response.json();
          const next: BackgroundTask[] = Array.isArray(data.tasks) ? data.tasks : [];
          anyRunning = next.some((task) => task.status === 'running');
          setTasks((current) => sameTasks(current, next) ? current : next);
        }
      } catch { /* The transcript stays usable when the task list cannot load. */ }
      inFlight = false;
      if (controller.signal.aborted) return;
      if (rerun) void load();
      else if (keepPolling.current || anyRunning) timer = setTimeout(load, attentionPollDelay(POLL_MS));
    };
    kickRef.current = () => { void load(); };
    void load();
    // Coming back reads at once; an idle loop (no timer) stays idle.
    const onReturn = () => { if (timer && document.visibilityState === 'visible') void load(); };
    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onReturn);
    return () => {
      controller.abort(); if (timer) clearTimeout(timer);
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    };
  }, [supported, provider, slug, sessionId]);

  // Resume an idle loop when the turn starts or the panel opens.
  useEffect(() => { if (active || open) kickRef.current(); }, [active, open]);

  const refresh = useCallback(() => kickRef.current(), []);
  return { supported, tasks, refresh };
}
