import fs from 'fs';
import path from 'path';
import { APPS_ROOT } from './paths';
import { readCortexAppManifest } from './manifest';
import { readAppInstallState } from './state';
import { enqueueTurnCompleted } from './host-bridge/events';
import { ensureManagedService } from './runtime-manager';

/** Publish a completed-turn signal without exposing session or transcript data. */
export async function publishTurnCompleted(cwd: string): Promise<void> {
  if (!path.isAbsolute(cwd)) return;
  let appIds: string[] = [];
  try {
    appIds = fs.readdirSync(APPS_ROOT, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch {
    return;
  }

  await Promise.allSettled(appIds.map(async (appId) => {
    if (readAppInstallState(appId).status !== 'installed') return;
    const manifest = readCortexAppManifest(path.join(APPS_ROOT, appId, 'current', 'cortex-app.json'));
    if (!manifest
      || !manifest.permissions.includes('events:read')
      || !manifest.subscriptions.events.includes('turn.completed')) return;
    enqueueTurnCompleted(appId, cwd);
    await Promise.allSettled(
      (manifest.run.managed?.services ?? [])
        .filter((service) => service.start !== null)
        .map((service) => ensureManagedService(manifest, service)),
    );
  }));
}
