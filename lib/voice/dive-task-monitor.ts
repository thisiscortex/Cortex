import fs from 'node:fs';
import path from 'node:path';

/**
 * Watches the transcript a Dive screen task writes (see
 * scripts/computer-mcp/dive-transcript.mjs). The executor's `run_screen_task`
 * call is one long silent tool call, so without this the voice host only learns
 * anything after the whole turn ends.
 */
export interface DiveTaskUpdate {
  phase: 'started' | 'working' | 'finished';
  text: string;
}

type Entry = Record<string, unknown>;

const clip = (value: unknown, max: number) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** Typed text is deliberately not echoed: it can be private and may be read aloud. */
function describeCommand(command: unknown): string | null {
  const type = String((command as Entry | null)?.type || '');
  if (type === 'computer.text') return 'typing';
  if (type === 'computer.press' || type === 'computer.hotkey') return 'pressing keys';
  if (/click|drag/.test(type)) return 'clicking';
  if (type === 'computer.scroll') return 'scrolling';
  return null;
}

export function describeDiveEntry(entry: Entry, actions: number): DiveTaskUpdate | null {
  // Never echo the prompt: the speech model reads these lines as user-role context
  // and a restated instruction gets delegated a second time.
  if (entry.type === 'start') return { phase: 'started', text: 'Screen agent is now working on the current request.' };
  if (entry.type === 'command') {
    const action = describeCommand(entry.command);
    return action ? { phase: 'working', text: `Screen agent is ${action} (step ${actions}).` } : null;
  }
  if (entry.type !== 'end') return null;
  const report = clip(entry.report, 240);
  if (entry.outcome === 'done') return { phase: 'finished', text: `Screen agent FINISHED the action successfully: ${report}` };
  if (entry.outcome === 'unconfirmed') return { phase: 'finished', text: `Screen agent stopped without confirming success (${report}).` };
  return { phase: 'finished', text: `Screen agent did NOT complete the action: ${report}` };
}

export function watchDiveTasks(options: {
  logDir: string;
  /** Ids the executor's computer tools may run under (CC_SESSION_ID). */
  sessionIds: string[];
  onUpdate: (update: DiveTaskUpdate) => void;
  now?: () => number;
  pollMs?: number;
  workingGapMs?: number;
}): () => void {
  const now = options.now || Date.now;
  const dir = path.join(options.logDir, 'dive-transcripts');
  // File names begin with the ISO start time, so older tasks sort before this.
  const since = new Date(now()).toISOString().replace(/[:.]/g, '-');
  const seen = new Map<string, { lines: number; actions: number; mine: boolean }>();
  let lastWorkingAt = 0;

  const poll = () => {
    let names: string[];
    try { names = fs.readdirSync(dir).filter((name) => name.endsWith('.jsonl') && name >= since).sort(); } catch { return; }
    for (const name of names) {
      let lines: string[];
      // Only newline-terminated records: a half-written one is read next poll.
      try { lines = fs.readFileSync(path.join(dir, name), 'utf8').split('\n').slice(0, -1); } catch { continue; }
      const state = seen.get(name) || { lines: 0, actions: 0, mine: false };
      seen.set(name, state);
      for (const line of lines.slice(state.lines)) {
        let entry: Entry;
        try { entry = JSON.parse(line) as Entry; } catch { continue; }
        if (entry.type === 'start') state.mine = options.sessionIds.includes(String(entry.session || ''));
        if (!state.mine) continue;
        if (entry.type === 'command') state.actions += 1;
        const update = describeDiveEntry(entry, state.actions);
        if (!update) continue;
        if (update.phase === 'working') {
          if (now() - lastWorkingAt < (options.workingGapMs ?? 6_000)) continue;
          lastWorkingAt = now();
        }
        options.onUpdate(update);
      }
      state.lines = lines.length;
    }
  };

  const timer = setInterval(poll, options.pollMs ?? 700);
  timer.unref?.();
  return () => {
    clearInterval(timer);
    poll(); // the end record usually lands just before the turn returns
  };
}
