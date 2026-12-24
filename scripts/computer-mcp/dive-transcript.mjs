// One JSONL file per Dive screen task: what was asked, what Skydive did, how it
// ended. Humans read it afterwards; the voice host tails it while the task runs.
// Typed text is included, so files are owner-only and old ones are pruned.
import fs from 'node:fs';
import path from 'node:path';

export const DIVE_TRANSCRIPT_DIRNAME = 'dive-transcripts';
const KEEP_FILES = 200;
const OUTCOME_LABEL = /^TASK_(DONE|FAILED):\s*([\s\S]{0,300})/;

/** The command JSON as sent by the daemon (possibly truncated) -> object or null. */
export function parseScreenCommand(raw) {
  try {
    const value = JSON.parse(String(raw || ''));
    return value && typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
}

/** Only a label or text1 ink carries the outcome; typed text or prose never does. */
export function readOutcomeLabel(command) {
  const ink = command?.type === 'computer.ink' && command.tool === 'text1';
  if (!ink && command?.type !== 'computer.label') return null;
  const match = OUTCOME_LABEL.exec(String(command.text || ''));
  return match ? { outcome: match[1] === 'DONE' ? 'done' : 'failed', report: match[2].trim() } : null;
}

function prune(dir) {
  const files = fs.readdirSync(dir).filter((name) => name.endsWith('.jsonl')).sort();
  for (const name of files.slice(0, Math.max(0, files.length - KEEP_FILES))) fs.rmSync(path.join(dir, name), { force: true });
}

/** Best-effort writer: a transcript failure must never fail the screen task. */
export function openDiveTranscript(logDir, { taskId, session, prompt, now = Date.now }) {
  let file = null;
  const write = (entry) => {
    if (!file) return;
    try { fs.appendFileSync(file, `${JSON.stringify({ at: new Date(now()).toISOString(), ...entry })}\n`, { mode: 0o600 }); } catch { /* advisory */ }
  };
  try {
    const dir = path.join(logDir, DIVE_TRANSCRIPT_DIRNAME);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    file = path.join(dir, `${new Date(now()).toISOString().replace(/[:.]/g, '-')}-${taskId}.jsonl`);
    write({ type: 'start', taskId, session, prompt });
    prune(dir);
  } catch {
    file = null;
  }
  return { file, write };
}
