import { requireInstalledAppsHost } from '@/lib/installed-apps/native-auth';
import { installedAppBody, installedAppJson, installedAppRouteError } from '@/lib/installed-apps/route';
import {
  completeInstalledAppNativeInstall,
  inspectInstalledAppNativeInstall,
  prepareInstalledAppNativeInstall,
} from '@/lib/installed-apps/local-runtime/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  const refused = requireInstalledAppsHost(req);
  if (refused) return refused;
  try { const { id } = await context.params; return installedAppJson(inspectInstalledAppNativeInstall(id)); }
  catch (error) { return installedAppRouteError(error); }
}

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  const refused = requireInstalledAppsHost(req);
  if (refused) return refused;
  try {
    const { id } = await context.params;
    const body = await installedAppBody(req) as Record<string, unknown>;
    if (body.installCompleted === true) return installedAppJson(completeInstalledAppNativeInstall(id));
    return installedAppJson(prepareInstalledAppNativeInstall(id, body));
  } catch (error) { return installedAppRouteError(error); }
}
