import { withBuilder } from '@/lib/builder/guard';
import { readMiniAppEntry } from '@/lib/builder/mini-apps';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The HTML entry of one mini app source, for the studio's sandboxed preview. */
export async function GET(req: Request) {
  return withBuilder(async () => {
    const key = new URL(req.url).searchParams.get('key') || '';
    return { html: readMiniAppEntry(key) };
  });
}
