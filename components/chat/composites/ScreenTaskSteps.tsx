import { useEffect, useState } from 'react';
import type { ScreenAction } from '@/lib/voice/screen-action';
import { ScreenActionTrail } from './ScreenActionTrail';

/** Live steps under a run_screen_task card. */
export function ScreenTaskSteps({ call, since = 0, live }: { call: string; since?: number; live?: boolean }) {
  const [steps, setSteps] = useState<ScreenAction[]>([]);

  const ended = steps.some((step) => step.kind === 'done' || step.kind === 'failed');

  useEffect(() => {
    let stopped = false;
    const load = async () => {
      try {
        const res = await fetch('/api/computer-control/dive-steps', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ call, since }),
        });
        const data = await res.json();
        if (!stopped && Array.isArray(data?.steps)) setSteps(data.steps);
      } catch { /* the card still works without steps */ }
    };
    void load();
    // A direct task has no tool-call state: poll until its transcript ends.
    const polling = live ?? (since > 0 && !ended && Date.now() - since < 10 * 60_000);
    const timer = polling ? window.setInterval(load, 800) : undefined;
    return () => { stopped = true; window.clearInterval(timer); };
  }, [call, since, live, ended]);

  return <ScreenActionTrail actions={steps.map((step, id) => ({ ...step, id }))} />;
}
