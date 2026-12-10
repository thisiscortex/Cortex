import { NextResponse } from 'next/server';
import { readAppInstallState } from '@/lib/appstore/state';
import { ensureManagedService } from '@/lib/appstore/runtime-manager';
import { guard, json } from '../_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Start the app-owned Settings backend and redirect to its loopback page. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const checked = await guard(id);
  if (checked.failed) return checked.response;

  const surface = checked.app.manifest.surfaces.settings;
  if (surface === false) {
    return json({ error: 'This app does not provide a Settings page.', code: 'settings_unavailable' }, 404);
  }

  const service = checked.app.manifest.run.managed?.services.find((entry) => entry.id === surface.service);
  const state = readAppInstallState(id);
  const port = state.ports[surface.service];
  if (!service || !port) return json({ error: 'The Settings backend is not installed. Update or repair the app.', code: 'settings_backend_missing' }, 409);
  try {
    await ensureManagedService(checked.app.manifest, service);
  } catch (error) {
    return json(
      {
        error: error instanceof Error ? error.message : 'The Settings backend could not start.',
        code: (error as { code?: string }).code ?? 'settings_backend_unavailable',
      },
      503,
    );
  }
  return NextResponse.redirect(`http://127.0.0.1:${port}/${surface.entry.replace(/^settings\//, '')}`, 307);
}
