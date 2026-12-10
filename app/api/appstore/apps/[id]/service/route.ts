import { servicePid, serviceRunning, stopService } from '@/lib/appstore/engine/process-supervisor';
import { closeAppHostBridge, ensureManagedService } from '@/lib/appstore/runtime-manager';
import { readAppInstallState } from '@/lib/appstore/state';
import { guard, json } from '../_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Start and stop the services a product declares.
 *
 * The engine can already do this — it has to, to finish an install — but until
 * now nothing exposed it, so a manifest-driven app that stopped could not be
 * started again without reinstalling it.
 *
 * Compose products are absent from here on purpose: compose owns its
 * containers' lifecycle, and a second owner is how one of them ends up
 * signalling a container the other thinks it manages.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const checked = await guard(id);
  if (checked.failed) return checked.response;

  const install = readAppInstallState(id);
  const services = (checked.app.manifest.run.managed?.services ?? []).map((service) => ({
    id: service.id,
    supervised: service.start !== null,
    running: service.start !== null && serviceRunning(id, service.id),
    pid: service.start !== null ? servicePid(id, service.id) : null,
    port: install.ports[service.id] ?? null,
  }));
  return json({ id, services });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const checked = await guard(id);
  if (checked.failed) return checked.response;

  let body: { action?: unknown; service?: unknown };
  try {
    const raw = await req.text();
    body = raw.trim() ? JSON.parse(raw) : {};
  } catch {
    return json({ error: 'The request body is not valid JSON.', code: 'invalid_json' }, 400);
  }

  const action = body.action;
  if (action !== 'start' && action !== 'stop') {
    return json({ error: `Unknown action "${String(action)}".`, code: 'unknown_action' }, 400);
  }

  const install = readAppInstallState(id);
  if (install.status !== 'installed') {
    return json({ error: 'That app is not installed.', code: 'not_installed' }, 409);
  }

  const declared = checked.app.manifest.run.managed?.services ?? [];
  const wanted = typeof body.service === 'string'
    ? declared.filter((service) => service.id === body.service)
    : declared;
  if (wanted.length === 0) {
    return json({ error: 'That app declares no such service.', code: 'unknown_service' }, 404);
  }

  const startable = wanted.filter((service) => service.start !== null);
  if (startable.length === 0) {
    return json(
      { error: 'That service is started by its own strategy, not by Cortex.', code: 'not_supervised' },
      409,
    );
  }

  try {
    for (const service of startable) {
      if (action === 'stop') {
        await stopService(id, service.id);
        continue;
      }
      const port = install.ports[service.id];
      if (port === undefined) {
        return json(
          { error: `No port was recorded for "${service.id}". Repair the app.`, code: 'no_recorded_port' },
          409,
        );
      }
      await ensureManagedService(checked.app.manifest, service);
    }
    if (action === 'stop' && declared.every((service) => !service.start || !serviceRunning(id, service.id))) {
      await closeAppHostBridge(id);
    }
  } catch (error) {
    return json(
      {
        error: error instanceof Error ? error.message : 'That service could not be changed.',
        code: (error as { code?: string }).code ?? 'service_failed',
      },
      500,
    );
  }

  // POST answers with the shape GET does, so a client needs one parser.
  return GET(new Request('http://127.0.0.1/'), { params: Promise.resolve({ id }) });
}
