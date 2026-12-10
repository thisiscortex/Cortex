import { NextResponse } from 'next/server';
import {
  ensureAutoReplyDefaultProvider,
  listActiveAutoReplyProviders,
} from '@/lib/messengers/auto-reply-default';
import { loadSettings } from '@/lib/settings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Which auto-reply providers can answer now; the panel warns when none can. */
export async function GET() {
  try {
    return NextResponse.json({ active: await listActiveAutoReplyProviders() });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Could not check the providers.' },
      { status: 500 },
    );
  }
}

/**
 * Waits for the first-start auto-reply default (shared with the bot's own
 * ready signal) and returns the providers the panel should show.
 */
export async function POST() {
  try {
    const result = await ensureAutoReplyDefaultProvider();
    return NextResponse.json({ ...result, autoReplyProviders: loadSettings().autoReplyProviders });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Could not choose an auto-reply provider.' },
      { status: 500 },
    );
  }
}
