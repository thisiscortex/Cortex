import { NextResponse } from 'next/server';
import { normalizeEngineKind } from '@/lib/engines';
import { DisplayNameError, setProjectDisplayName } from '@/lib/display-names';
import { bestEffortRefreshSessionCatalogAfterMutation } from '@/lib/session-catalog/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function PUT(
  req: Request,
  { params }: { params: Promise<{ slug: string }> },
) {
  try {
    const { slug } = await params;
    const body = await req.json();
    const provider = normalizeEngineKind(body?.provider);
    if (!provider) throw new DisplayNameError('A valid local provider is required.');
    const name = setProjectDisplayName(provider, slug, body?.name);
    const snapshot = await bestEffortRefreshSessionCatalogAfterMutation(provider);
    const row = snapshot?.rows.find((candidate) => candidate.slug === slug);
    return NextResponse.json({
      name,
      label: row?.projectLabel ?? name,
      derivedLabel: row?.derivedProjectLabel ?? null,
      refreshed: snapshot !== null,
    });
  } catch (error) {
    const status = error instanceof DisplayNameError ? 400 : 500;
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not rename the folder.' }, { status });
  }
}
