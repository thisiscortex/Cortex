import { NextResponse } from 'next/server';
import { checkPostizDocker, getPostizDockerInstallStatus, launchDockerDesktop, startPostizDockerInstall, startPostizDockerRepair } from '@/lib/postiz-installer';
import { requireActiveAppStoreSubscription } from '@/lib/appstore-subscription';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const url = new URL(req.url);
  // ?probe=1 runs the actual `docker info` check (a few seconds, since it
  // spawns a process) rather than just reading install/repair op state — the
  // DockerInstallButton "Start Docker" flow polls this to notice the moment
  // the engine finishes starting. Opt-in so the plain status poll used
  // everywhere else stays instant.
  if (url.searchParams.get('probe') === '1') {
    const dockerError = checkPostizDocker();
    return NextResponse.json({ ...getPostizDockerInstallStatus(), dockerReady: dockerError === null, dockerError });
  }
  return NextResponse.json(getPostizDockerInstallStatus());
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const action = body?.action;
  if (action !== 'install' && action !== 'launch' && action !== 'repair') {
    return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  }

  try {
    await requireActiveAppStoreSubscription();
  } catch (error) {
    const coded = error as Error & { code?: string };
    return NextResponse.json(
      { error: coded.message, code: coded.code || 'subscription_required' },
      { status: coded.code === 'subscription_unavailable' ? 503 : 402 },
    );
  }

  if (action === 'launch') {
    const launched = launchDockerDesktop();
    if (!launched.ok) {
      return NextResponse.json({ error: launched.error || 'Could not start Docker Desktop' }, { status: 422 });
    }
    return NextResponse.json({ ok: true });
  }

  if (action === 'repair') {
    const repaired = startPostizDockerRepair();
    if (!repaired.ok) {
      return NextResponse.json({ error: repaired.error || 'Could not start the Docker repair' }, { status: 422 });
    }
    return NextResponse.json(getPostizDockerInstallStatus());
  }

  const result = startPostizDockerInstall();
  if (!result.ok) {
    return NextResponse.json({ error: result.error || 'Could not start the Docker install' }, { status: 422 });
  }
  return NextResponse.json(getPostizDockerInstallStatus());
}
