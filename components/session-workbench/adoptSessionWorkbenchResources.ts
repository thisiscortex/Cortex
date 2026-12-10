'use client';

const cancelledTargets = new Set<string>();

export function cancelSessionWorkbenchAdoption(owner: string): void {
  if (!owner) return;
  cancelledTargets.add(owner);
  if (cancelledTargets.size > 512) cancelledTargets.delete(cancelledTargets.values().next().value!);
}

/** Move process-local resources when a first turn adopts its durable session. */
export async function adoptSessionWorkbenchResources(fromOwner: string, toOwner: string): Promise<void> {
  if (!fromOwner.startsWith('conversation:draft:') || !toOwner.startsWith('session:')) return;
  if (cancelledTargets.has(toOwner)) throw new Error('Session workbench adoption was cancelled.');
  const terminal = (window.claudeSessions as unknown as {
    terminal?: {
      adopt?: (fromOwner: string, toOwner: string) => Promise<unknown>;
      list: (owner: string) => Promise<Array<{ id: string }>>;
      kill: (id: string, owner: string) => Promise<boolean>;
    };
  } | undefined)?.terminal;
  const tasks: Promise<unknown>[] = [];
  if (terminal?.adopt) tasks.push(terminal.adopt(fromOwner, toOwner));
  tasks.push(fetch('/api/internal-browser', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'adopt-workspace-owner', workspaceOwner: fromOwner, fromOwner, toOwner,
      }),
    }).then(async (response) => {
      if (response.ok) return response;
      const body = await response.json().catch(() => ({}));
      throw new Error(typeof body?.error === 'string' ? body.error : `Browser adoption failed (${response.status})`);
    }));
  await Promise.all(tasks);
  if (!cancelledTargets.has(toOwner)) return;
  const sessions = await terminal?.list(toOwner).catch(() => []) || [];
  await Promise.allSettled([
    ...sessions.map((session) => terminal!.kill(session.id, toOwner)),
    fetch('/api/internal-browser', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'stop', workspaceOwner: toOwner }),
    }),
  ]);
  throw new Error('Session workbench adoption was cancelled.');
}
