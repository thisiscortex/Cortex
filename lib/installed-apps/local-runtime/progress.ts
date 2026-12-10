// Live progress of a long native step that runs in the host (frozen dependency
// install): when it started, the last lines its commands printed, and a way to
// cancel it. In memory only; one entry per app while its step runs.

import os from 'node:os';
import type { DependencyCommandRunner } from './dependencies';

const MAX_LINES = 40;

export interface NativeStepProgress {
  step: string;
  startedAt: string;
  lines: string[];
  cancelled: boolean;
}

interface Entry extends NativeStepProgress {
  controller: AbortController;
  partial: string;
}

const entries = new Map<string, Entry>();

function redact(line: string): string {
  return line.replaceAll(os.homedir(), '<home>').replace(/\x1b\[[0-9;]*m/g, '').slice(0, 400);
}

function append(entry: Entry, chunk: string): void {
  const text = entry.partial + chunk;
  const parts = text.split(/\r?\n|\r/);
  entry.partial = parts.pop() ?? '';
  for (const line of parts) if (line.trim()) entry.lines.push(redact(line));
  if (entry.lines.length > MAX_LINES) entry.lines.splice(0, entry.lines.length - MAX_LINES);
}

/**
 * Starts tracking `appId`'s step and returns a runner that streams into it and
 * stops when the step is cancelled. Call `end` when the step settles.
 */
export function beginNativeStep(appId: string, step: string, runner: DependencyCommandRunner): { runner: DependencyCommandRunner; signal: AbortSignal; report: (line: string) => void; end: () => void } {
  const entry: Entry = { step, startedAt: new Date().toISOString(), lines: [], cancelled: false, controller: new AbortController(), partial: '' };
  entries.set(appId, entry);
  const tracked: DependencyCommandRunner = (command, args, options) => {
    if (entry.controller.signal.aborted) return Promise.reject(Object.assign(new Error('Cancelled.'), { code: 'installed_app_native_step_cancelled' }));
    entry.lines.push(`$ ${[command.split(/[\\/]/).pop(), ...args].join(' ')}`);
    return runner(command, args, { ...options, signal: entry.controller.signal, onOutput: (chunk) => append(entry, chunk) });
  };
  return { runner: tracked, signal: entry.controller.signal, report: (line) => append(entry, `${line}\n`), end: () => { if (entries.get(appId) === entry) entries.delete(appId); } };
}

export function nativeStepProgress(appId: string): NativeStepProgress | null {
  const entry = entries.get(appId);
  if (!entry) return null;
  const lines = entry.partial.trim() ? [...entry.lines, redact(entry.partial)] : [...entry.lines];
  return { step: entry.step, startedAt: entry.startedAt, lines: lines.slice(-MAX_LINES), cancelled: entry.cancelled };
}

/** Kills the running command of `appId`'s step. True when one was running. */
export function cancelNativeStep(appId: string): boolean {
  const entry = entries.get(appId);
  if (!entry) return false;
  entry.cancelled = true;
  entry.controller.abort();
  return true;
}
