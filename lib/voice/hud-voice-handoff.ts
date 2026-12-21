/**
 * Moving a live Jarvis call from the main window to the Chat HUD. The call is
 * bound to its renderer, so the main window stops it, leaves this note in the
 * same-origin storage both windows share, and the HUD starts it again.
 */
export const HUD_VOICE_HANDOFF_KEY = 'cortex:hud-voice-handoff';
const TTL_MS = 20_000;

export interface HudVoiceHandoff {
  provider: string;
  /** Null for a session that has not been created yet. */
  sessionId: string | null;
  dive: boolean;
}

export function writeHudVoiceHandoff(handoff: HudVoiceHandoff, storage: Storage = localStorage, now = Date.now()): void {
  storage.setItem(HUD_VOICE_HANDOFF_KEY, JSON.stringify({ ...handoff, at: now }));
}

/** Consumes a fresh note addressed to this conversation; anything stale is dropped. */
export function takeHudVoiceHandoff(
  target: { provider: string; sessionId: string | null },
  storage: Storage = localStorage,
  now = Date.now(),
): HudVoiceHandoff | null {
  const raw = storage.getItem(HUD_VOICE_HANDOFF_KEY);
  if (!raw) return null;
  try {
    const note = JSON.parse(raw) as HudVoiceHandoff & { at: number };
    if (!(now - note.at < TTL_MS)) {
      storage.removeItem(HUD_VOICE_HANDOFF_KEY);
      return null;
    }
    if (note.provider !== target.provider || note.sessionId !== target.sessionId) return null;
    storage.removeItem(HUD_VOICE_HANDOFF_KEY);
    return { provider: note.provider, sessionId: note.sessionId, dive: note.dive === true };
  } catch {
    storage.removeItem(HUD_VOICE_HANDOFF_KEY);
    return null;
  }
}
