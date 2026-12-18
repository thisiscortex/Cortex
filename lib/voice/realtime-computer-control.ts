import { getScopedSessionSettings } from '@/lib/session-settings';
import type { RealtimeSession } from './codex-realtime-session';

// Continuity moves with settings adoption. The transport thread id can
// change earlier, while the draft is still the owner of the permission.
export function refreshRealtimeComputerControl(
  session: Pick<RealtimeSession, 'provider' | 'continuityIdentity' | 'businessCall' | 'computerControl'>,
): boolean {
  const identity = session.continuityIdentity;
  session.computerControl = false;
  if (!session.businessCall && identity && identity.provider === session.provider) {
    try {
      session.computerControl = getScopedSessionSettings(identity).computerControl;
    } catch {
      // Ambiguous legacy settings cannot authorize desktop access.
      return false;
    }
  }
  return session.computerControl;
}
