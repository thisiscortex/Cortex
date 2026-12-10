import { NextResponse } from 'next/server';
import { getPostizConfigView, savePostizConfig } from '@/lib/postiz-config';
import { ensurePostizRunning } from '@/lib/postiz-runtime';
import { requireActiveAppStoreSubscription } from '@/lib/appstore-subscription';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 100;

export async function GET() {
  return NextResponse.json({ config: getPostizConfigView() });
}

export async function PUT(req: Request) {
  try {
    const body = await req.json();
    return NextResponse.json({ config: savePostizConfig(body) });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Could not save configuration' },
      { status: 400 },
    );
  }
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  if (body?.action !== 'start') {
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

  const result = await ensurePostizRunning();
  if (!result.ok || !result.openUrl) {
    return NextResponse.json(
      { error: result.error || 'Could not start Postiz' },
      { status: 503 },
    );
  }
  return NextResponse.json({ ok: true, openUrl: result.openUrl });
}
