import { NextResponse } from 'next/server';
import { codexGlobalSearch } from '@/lib/codex-web';
import { codexCliLoginRequiredPayload, isCodexCliLoginRequiredError } from '@/lib/codex-cli-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 50;

// Account-wide ChatGPT search across chats, library files (images/documents),
// and projects. The recent-conversations listing stays on
// /api/codex/conversations; this route exists so the side-chat search can offer
// the same tabbed results ChatGPT's own panel does.
export async function GET(req: Request) {
  const url = new URL(req.url);
  const query = (url.searchParams.get('query') || '').trim();
  const limit = boundedQueryInteger(url.searchParams.get('limit'), DEFAULT_LIMIT, MAX_LIMIT, 1);
  if (!query) return NextResponse.json({ items: [] });
  if (query.length > 200) return NextResponse.json({ error: 'Search query is too long' }, { status: 400 });
  try {
    const items = await codexGlobalSearch(query, limit);
    return NextResponse.json({ items });
  } catch (e: any) {
    if (isCodexCliLoginRequiredError(e)) {
      return NextResponse.json(codexCliLoginRequiredPayload(), { status: 401 });
    }
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}

function boundedQueryInteger(value: string | null, fallback: number, maximum: number, minimum = 0): number {
  if (value === null || !/^\d+$/.test(value)) return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) return fallback;
  return Math.max(minimum, Math.min(maximum, parsed));
}
