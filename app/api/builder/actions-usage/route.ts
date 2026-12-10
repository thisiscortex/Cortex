import { withBuilder } from '@/lib/builder/guard';
import { actionsUsage } from '@/lib/builder/actions-usage';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// GitHub Actions minutes of the source repository's owner, for the opt-in
// Windows build. Read-only; `?refresh=1` skips the five-minute cache.
export async function GET(req: Request) {
  return withBuilder(async () => ({
    usage: await actionsUsage({ refresh: new URL(req.url).searchParams.get('refresh') === '1' }),
  }));
}
