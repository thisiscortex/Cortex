import { requireInstalledAppsHost } from '@/lib/installed-apps/native-auth';
import { installedAppBody, installedAppJson, installedAppRouteError } from '@/lib/installed-apps/route';
import { setInstalledAppGrant } from '@/lib/installed-apps/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  const refused = requireInstalledAppsHost(req);
  if (refused) return refused;
  try {
    const { id } = await context.params;
    const body = await installedAppBody(req);
    return installedAppJson({ app: await setInstalledAppGrant(id, body.level as never, Array.isArray(body.noPromptActions) ? body.noPromptActions : []) });
  } catch (error) { return installedAppRouteError(error); }
}
