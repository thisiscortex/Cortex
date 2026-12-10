import { NextResponse } from 'next/server';
import {
  cancelCopilotkitConnect,
  copilotkitConnectStatus,
  createCopilotkitProject,
  listCopilotkitProjects,
  startCopilotkitConnect,
  useCopilotkitProject,
} from '@/lib/openbot-copilotkit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Driving the CopilotKit CLI on the person's behalf.
 *
 * Started and then polled rather than held open on one request: the middle of
 * this flow is somebody signing in on a website, which is minutes, not
 * seconds. The status this returns never carries a key — only whether each one
 * arrived — so the secrets go from the CLI into the saved config without
 * passing back through the page.
 */
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({})) as { action?: string; name?: string; projectId?: string; force?: boolean };

  if (body.action === 'connect') {
    // `force` is the person answering the "you already have a key" warning
    // with "yes, issue another anyway" — never a default.
    const result = startCopilotkitConnect(body.force === true);
    if (!result.ok) {
      return NextResponse.json({ error: result.error || 'Could not start' }, { status: 409 });
    }
    return NextResponse.json({ status: copilotkitConnectStatus() });
  }

  if (body.action === 'cancel') {
    cancelCopilotkitConnect();
    return NextResponse.json({ status: copilotkitConnectStatus() });
  }

  // The picker `copilotkit project select` would have shown, moved in here.
  // Names and ids only; the key a project issues never comes back this way.
  try {
    if (body.action === 'projects') {
      return NextResponse.json({ projects: await listCopilotkitProjects() });
    }
    if (body.action === 'create-project') {
      const project = await createCopilotkitProject(String(body.name ?? ''));
      await useCopilotkitProject(project.id);
      return NextResponse.json({ project, status: copilotkitConnectStatus() });
    }
    if (body.action === 'use-project') {
      await useCopilotkitProject(String(body.projectId ?? ''));
      return NextResponse.json({ status: copilotkitConnectStatus() });
    }
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'That did not work' },
      { status: 400 },
    );
  }

  if (body.action === 'status') {
    return NextResponse.json({ status: copilotkitConnectStatus() });
  }

  return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
}
