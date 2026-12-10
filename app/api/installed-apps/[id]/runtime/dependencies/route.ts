import { requireInstalledAppsHost } from '@/lib/installed-apps/native-auth';
import { installedAppBody, installedAppJson, installedAppRouteError } from '@/lib/installed-apps/route';
import { inspectInstalledAppDependencies, prepareInstalledAppDependencies } from '@/lib/installed-apps/local-runtime/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  const refused = requireInstalledAppsHost(req);
  if (refused) return refused;
  try { const { id } = await context.params; return installedAppJson(inspectInstalledAppDependencies(id)); }
  catch (error) { return installedAppRouteError(error); }
}

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  const refused = requireInstalledAppsHost(req);
  if (refused) return refused;
  try {
    const { id } = await context.params;
    return installedAppJson(await prepareInstalledAppDependencies(id, await installedAppBody(req) as never));
  } catch (error) { return installedAppRouteError(error); }
}
