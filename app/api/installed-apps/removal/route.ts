import { forgetRemovedMiniApp, planMiniAppRemoval } from '@/lib/builder/mini-app-removal';
import { MiniAppError } from '@/lib/builder/mini-apps';
import { InstalledAppError } from '@/lib/installed-apps/errors';
import { requireInstalledAppsHost } from '@/lib/installed-apps/native-auth';
import { installedAppBody, installedAppJson, installedAppRouteError } from '@/lib/installed-apps/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Deleting a mini app, Builder installed or not. Only Electron main calls this.
function failure(error: unknown) {
  return installedAppRouteError(error instanceof MiniAppError ? new InstalledAppError(error.message, error.code, 404) : error);
}

export async function GET(req: Request) {
  const refused = requireInstalledAppsHost(req);
  if (refused) return refused;
  try { return installedAppJson({ plan: await planMiniAppRemoval(new URL(req.url).searchParams.get('key')) }); } catch (error) { return failure(error); }
}

export async function POST(req: Request) {
  const refused = requireInstalledAppsHost(req);
  if (refused) return refused;
  try {
    const body = await installedAppBody(req) as { folder?: unknown };
    forgetRemovedMiniApp(body.folder);
    return installedAppJson({ ok: true });
  } catch (error) { return failure(error); }
}
