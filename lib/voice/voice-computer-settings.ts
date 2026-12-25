import { effectiveComputerBackend, isComputerBackend, type ComputerBackend } from '@/lib/computer-backend';
import type { RealtimeSession } from './codex-realtime-session';

type Patch = { computerControl?: boolean; computerBackend?: ComputerBackend };

/** The spoken setting change as a session patch. Choosing a provider also turns computer use on. */
export function voiceComputerPatch(provider: string, raw: unknown): Patch {
  const args = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : null;
  const { enabled, backend } = args ?? {};
  if (!args || Object.keys(args).some((key) => key !== 'enabled' && key !== 'backend')
    || (enabled !== undefined && typeof enabled !== 'boolean')
    || (backend !== undefined && !isComputerBackend(backend))
    || (enabled === undefined && backend === undefined)) {
    throw new Error('computer_use_settings needs enabled (boolean) and/or a known backend.');
  }
  return {
    ...(backend !== undefined ? { computerBackend: backend as ComputerBackend } : {}),
    computerControl: enabled ?? true,
  };
}

/**
 * Saves it through the session PATCH route, which owns plan checks, driver
 * provisioning and the stop-on-off side effects.
 */
export async function applyVoiceComputerSettings(
  session: Pick<RealtimeSession, 'id' | 'slug' | 'provider' | 'continuityIdentity' | 'browserBaseUrl'>,
  raw: unknown,
): Promise<{ status: string; summary: string }> {
  const patch = voiceComputerPatch(session.provider, raw);
  const { computerBackend: backend } = patch;
  if (backend && effectiveComputerBackend(session.provider, backend) !== backend) {
    return { status: 'failed', summary: `${backend} is not available for a ${session.provider} session.` };
  }
  const identity = session.continuityIdentity;
  if (!identity) return { status: 'failed', summary: 'This conversation cannot change computer settings.' };
  const slug = session.slug || `draft-voice:${session.id}`;
  const response = await fetch(
    `${session.browserBaseUrl}/api/session/${encodeURIComponent(slug)}/${encodeURIComponent(identity.sessionId)}?provider=${encodeURIComponent(session.provider)}`,
    { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ settings: patch }) },
  ).catch(() => null);
  const data = await response?.json().catch(() => null) as { error?: string; settings?: { computerBackend?: string } } | null | undefined;
  if (!response?.ok) return { status: 'failed', summary: data?.error || 'The computer setting could not be saved.' };
  if (!patch.computerControl) return { status: 'completed', summary: 'Computer use is off.' };
  const stored = data?.settings?.computerBackend;
  if (backend && stored && stored !== backend) {
    return { status: 'failed', summary: `${backend} is not available right now; computer use is on with ${stored}.` };
  }
  return { status: 'completed', summary: backend ? `Computer use is on with ${backend}.` : 'Computer use is on.' };
}
