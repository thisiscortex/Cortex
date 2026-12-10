import { requireInstalledAppsHost } from '@/lib/installed-apps/native-auth';
import { installedAppJson, installedAppRouteError } from '@/lib/installed-apps/route';
import { cancelNativeStep, nativeStepProgress } from '@/lib/installed-apps/local-runtime/progress';
import { InstalledAppError } from '@/lib/installed-apps/errors';
import { readInstalledApp } from '@/lib/installed-apps/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function knownApp(id: string): string {
  if (!readInstalledApp(id)) throw new InstalledAppError('That installed app was not found.', 'installed_app_not_found', 404);
  return id;
}

/** The host-side native step of this app that is running now, if any. */
export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  const refused = requireInstalledAppsHost(req);
  if (refused) return refused;
  try { const { id } = await context.params; return installedAppJson({ progress: nativeStepProgress(knownApp(id)) }); }
  catch (error) { return installedAppRouteError(error); }
}

/** Cancels it. Nothing else is touched: a half-installed dependency tree has no receipt and is redone. */
export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  const refused = requireInstalledAppsHost(req);
  if (refused) return refused;
  try { const { id } = await context.params; return installedAppJson({ cancelled: cancelNativeStep(knownApp(id)) }); }
  catch (error) { return installedAppRouteError(error); }
}
