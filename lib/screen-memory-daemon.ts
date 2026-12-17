import { createScreenshotGate } from '../scripts/computer-mcp/screenshot-gate.mjs';
import { nextCaptureDecision, DEFAULT_SCHEDULE } from '../scripts/computer-mcp/screen-memory-scheduler.mjs';
import type { ScreenMemoryStore } from './screen-memory-store';

export interface DaemonProbe {
  app?: string;
  windowTitle?: string;
  text?: string;
  pixels?: Buffer | null;
}

export interface DaemonOptions {
  store: Pick<ScreenMemoryStore, 'record'>;
  probe: () => Promise<DaemonProbe> | DaemonProbe;
  idleMs?: number;
  minGapMs?: number;
}

export interface DaemonTick {
  captured: boolean;
  reason: string;
  recordId?: number;
}

function focusKey(probe: DaemonProbe): string {
  return `${probe.app ?? ''}\n${probe.windowTitle ?? ''}`;
}

export function createScreenMemoryDaemon(options: DaemonOptions) {
  const schedule = {
    idleMs: options.idleMs ?? DEFAULT_SCHEDULE.idleMs,
    minGapMs: options.minGapMs ?? DEFAULT_SCHEDULE.minGapMs,
  };
  const gate = createScreenshotGate();
  let lastCaptureAt: number | null = null;
  let lastFocus = '';

  async function tick(now = Date.now()): Promise<DaemonTick> {
    let sensed: DaemonProbe;
    try {
      sensed = await options.probe();
    } catch {
      return { captured: false, reason: 'probe-error' };
    }
    const focus = focusKey(sensed);
    const focusChanged = lastFocus !== '' && focus !== lastFocus;
    let pixelsChanged = false;
    if (sensed.pixels && sensed.pixels.length > 0) {
      pixelsChanged = gate.check('main:full', sensed.pixels).changed;
    }
    const decision = nextCaptureDecision(
      { now, lastCaptureAt, focusChanged, pixelsChanged },
      schedule,
    );
    if (!decision.capture) {
      if (focus !== '') lastFocus = focus;
      return { captured: false, reason: decision.reason };
    }
    const recordId = options.store.record({
      capturedAt: now,
      app: sensed.app ?? '',
      windowTitle: sensed.windowTitle ?? '',
      text: sensed.text ?? '',
    });
    lastCaptureAt = now;
    lastFocus = focus;
    return { captured: true, reason: decision.reason, recordId };
  }

  return { tick };
}
