import { AppAgUiError } from '@/lib/appstore/ag-ui/contract';
import { installedAppAgUiGateway } from '@/lib/installed-apps/ag-ui-gateway';
import { requireInstalledAppsHost } from '@/lib/installed-apps/native-auth';
import { installedAppJson } from '@/lib/installed-apps/route';
import { readInstalledApp } from '@/lib/installed-apps/store';
import { getEngine } from '@/lib/engines';
import { recordInstalledAppConversation } from '@/lib/installed-apps/conversations';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  const refused = requireInstalledAppsHost(req);
  if (refused) return refused;
  const { id } = await context.params;
  const app = readInstalledApp(id);
  if (!app) return installedAppJson({ error: 'That installed app was not found.', code: 'installed_app_not_found' }, 404);
  if (!req.headers.get('content-type')?.startsWith('application/json')) {
    return installedAppJson({ error: 'Use application/json.', code: 'content_type' }, 415);
  }
  try {
    const sourceProject = getEngine(app.source.provider).getProjectDirectory?.(app.source.slug);
    if (!sourceProject) throw new AppAgUiError('The installed app source project is unavailable.', 'installed_app_source_project_missing', 409);
    const gateway = installedAppAgUiGateway(app.id);
    const input = gateway.parse(await req.text());
    const result = await gateway.complete(input, req.signal);
    const conversation = await recordInstalledAppConversation({ app, sourceProject, request: input, result }).catch(() => {
      throw new AppAgUiError('The model completed, but Cortex could not save the app conversation.', 'installed_app_conversation_save_failed', 500);
    });
    return installedAppJson({ ...result, conversation: { provider: conversation.provider, slug: conversation.slug, sessionId: conversation.sessionId } });
  } catch (error) {
    return installedAppJson({
      error: error instanceof AppAgUiError ? error.message : 'The Cortex provider could not complete the run.',
      code: error instanceof AppAgUiError ? error.code : 'app_ag_ui_provider_error',
    }, error instanceof AppAgUiError ? error.status : 502);
  }
}
