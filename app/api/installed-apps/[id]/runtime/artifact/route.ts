import { requireInstalledAppsHost } from '@/lib/installed-apps/native-auth';
import { installedAppBody, installedAppJson, installedAppRouteError } from '@/lib/installed-apps/route';
import {
  completeInstalledAppLocalArtifact,
  inspectInstalledAppLocalArtifact,
  prepareInstalledAppLocalArtifact,
} from '@/lib/installed-apps/local-runtime/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  const refused = requireInstalledAppsHost(req);
  if (refused) return refused;
  try { const { id } = await context.params; return installedAppJson(inspectInstalledAppLocalArtifact(id)); }
  catch (error) { return installedAppRouteError(error); }
}

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  const refused = requireInstalledAppsHost(req);
  if (refused) return refused;
  try {
    const { id } = await context.params;
    const body = await installedAppBody(req) as Record<string, unknown>;
    if (body.artifactCompleted === true) return installedAppJson(completeInstalledAppLocalArtifact(id));
    return installedAppJson(await prepareInstalledAppLocalArtifact(id, body));
  } catch (error) { return installedAppRouteError(error); }
}
