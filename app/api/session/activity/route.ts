import { NextResponse } from 'next/server';
import {
  isActiveSessionActivity,
  SESSION_ACTIVITY_MAX_ITEMS,
} from '@/lib/session-activity';
import { activeSessionActivitySnapshot } from '@/lib/session-turn-gate';
import { activeTurnSessionActivitySnapshot } from '@/lib/turn-control-registry';
import { usageLimitWaitForSession } from '@/lib/usage-limit-continuation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Read-only projection of active durable-session owners for the local sidebar. */
export async function GET(req: Request) {
  if (new URL(req.url).search) {
    return NextResponse.json({ error: 'This route does not accept query parameters.' }, {
      status: 400,
      headers: { 'Cache-Control': 'no-store' },
    });
  }
  const seen = new Set<string>();
  const active = [...activeSessionActivitySnapshot(), ...activeTurnSessionActivitySnapshot()]
    .filter((activity) => {
      const key = `${activity.provider}:${activity.sessionId}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    // A turn parked on a usage-limit wait is idle until the reset: it shows
    // as done, and only reappears as working once it actually continues.
    .filter((activity) => !usageLimitWaitForSession(activity.provider, activity.sessionId))
    .filter(isActiveSessionActivity)
    .slice(0, SESSION_ACTIVITY_MAX_ITEMS);
  return NextResponse.json(
    { active, observedAt: Date.now() },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
