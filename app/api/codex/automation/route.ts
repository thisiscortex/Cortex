import { NextResponse } from 'next/server';
import { codexSaveAutomationSchedule, codexSetAutomationStatus } from '@/lib/codex-web';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Update a ChatGPT scheduled task ("automation"). Two operations, keyed off the
// body shape, both proxied to chatgpt.com's backend-api via the authed Codex
// bridge:
//   { id, schedule }            → change recurrence (/automations/save)
//   { id, isEnabled }           → pause/resume       (/automations/set_status)
// A `schedule` may carry an `isEnabled` alongside it to save both at once.
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const id = typeof body?.id === 'string' ? body.id.trim() : '';
  if (!id) {
    return NextResponse.json({ error: 'Missing automation id' }, { status: 400 });
  }

  const schedule = typeof body?.schedule === 'string' ? body.schedule.trim() : '';
  const hasEnabled = typeof body?.isEnabled === 'boolean';

  try {
    // Recurrence change (optionally also toggling enabled in the same save).
    if (schedule) {
      const saved = await codexSaveAutomationSchedule(
        id,
        schedule,
        hasEnabled ? body.isEnabled : undefined,
      );
      return NextResponse.json({
        id: saved.id,
        isEnabled: saved.isEnabled,
        schedule: saved.schedule,
        lastRunTime: saved.lastRunTime,
        nextRunTime: saved.nextRunTime,
      });
    }

    // Pause / resume only.
    if (!hasEnabled) {
      return NextResponse.json(
        { error: 'Provide isEnabled (pause/resume) or schedule (change recurrence)' },
        { status: 400 },
      );
    }
    await codexSetAutomationStatus(id, body.isEnabled);
    return NextResponse.json({ id, isEnabled: body.isEnabled });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'Failed to update automation' }, { status: 500 });
  }
}
