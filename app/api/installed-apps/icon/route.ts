import { requireInstalledAppsHost } from '@/lib/installed-apps/native-auth';
import { generateInstalledAppIcon } from '@/lib/installed-apps/icon-generation';
import { installedAppBody, installedAppJson, installedAppRouteError } from '@/lib/installed-apps/route';
import { normalizeInstalledAppTitle } from '@/lib/installed-apps/schema';
import { inspectInstalledAppSource } from '@/lib/installed-apps/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const refused = requireInstalledAppsHost(req);
  if (refused) return refused;
  const controller = new AbortController();
  const abort = () => controller.abort();
  req.signal.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(() => controller.abort(), 180_000);
  try {
    const body = await installedAppBody(req);
    const inspected = inspectInstalledAppSource(body as never);
    const title = normalizeInstalledAppTitle(body.title, inspected.snapshot.title);
    return installedAppJson(await generateInstalledAppIcon({
      title,
      snapshot: inspected.snapshot,
      signal: controller.signal,
    }));
  } catch (error) {
    return installedAppRouteError(error);
  } finally {
    clearTimeout(timer);
    req.signal.removeEventListener('abort', abort);
  }
}
