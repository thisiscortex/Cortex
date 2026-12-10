import { NextResponse } from 'next/server';
import { getEngine, normalizeEngineKind } from '@/lib/engines';
import { getGoal } from '@/lib/goals';
import { loadSettings } from '@/lib/settings';
import type { EngineGoal } from '@/lib/engines/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Lets the UI show a "/goal active" badge for a session that already had a
// goal set in an earlier visit — e.g. after switching sessions or reopening
// the app — without waiting for the next message to be sent.
export async function GET(req: Request) {
  const url = new URL(req.url);
  const sessionId = url.searchParams.get('sessionId');
  if (!sessionId) return NextResponse.json({ error: 'sessionId is required' }, { status: 400 });
  const providerKind = normalizeEngineKind(url.searchParams.get('provider')) || loadSettings().defaultProvider;
  const engine = getEngine(providerKind);
  if (engine.getGoal) {
    try {
      return NextResponse.json({ goal: normalizeNativeGoal(await engine.getGoal(sessionId)) });
    } catch {
      // Fall back to the legacy Cortex store for older Codex builds or transient
      // app-server failures.
    }
  }
  return NextResponse.json({ goal: getGoal(providerKind, sessionId) });
}

function normalizeNativeGoal(goal: EngineGoal | null) {
  if (!goal) return null;
  return {
    status: goal.status === 'complete'
      ? 'achieved'
      : goal.status === 'active'
        ? 'active'
        : 'paused',
    condition: goal.objective,
    lastReason: nativeGoalReason(goal),
  };
}

function nativeGoalReason(goal: EngineGoal): string | undefined {
  const parts: string[] = [];
  if (typeof goal.tokensUsed === 'number') parts.push(`Tokens used: ${goal.tokensUsed}`);
  if (typeof goal.timeUsedSeconds === 'number') parts.push(`Time used: ${formatDuration(goal.timeUsedSeconds * 1000)}`);
  return parts.length ? parts.join(' · ') : undefined;
}

function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return minutes > 0 ? `${minutes}m ${seconds}s` : `${seconds}s`;
}
