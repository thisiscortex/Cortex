import { withBuilder } from '@/lib/builder/guard';
import { resolveMiniAppChat } from '@/lib/builder/mini-apps';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The existing chat a mini app source should resume, or null to start a new one in its folder. */
export async function GET(req: Request) {
  return withBuilder(async () => {
    const key = new URL(req.url).searchParams.get('key') || '';
    return { chat: await resolveMiniAppChat(key) };
  });
}
