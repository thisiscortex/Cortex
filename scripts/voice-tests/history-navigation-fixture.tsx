import React from 'react';
import { createRoot } from 'react-dom/client';
import { useSavedVoiceHistory } from '../../components/voice-history/useSavedVoiceHistory';
import { projectSavedVoiceHistory } from '../../lib/voice/history-merge';
const g = window as any;
g.lockListeners = new Set<() => void>();
g.claudeSessions = { chatLock: { onChanged(callback: () => void) { g.lockListeners.add(callback); return () => g.lockListeners.delete(callback); } } };
const root = createRoot(document.getElementById('root')!);
function Fixture({ owner = 'A', callId = null }: { owner?: string; callId?: string | null }) {
  const saved = useSavedVoiceHistory({ provider: 'codex', slug: owner, sessionId: owner, conversationKey: owner, generation: 0, enabled: true });
  const projection = projectSavedVoiceHistory([], saved.rows.filter(row => !callId || !row.id.startsWith(callId + ':')));
  return <div data-owner={owner}><div data-history>{projection.turns.map(turn => turn.text).join('|')}</div><div data-error>{saved.error}</div></div>;
}
g.voiceHistoryHarness = { render(props: { owner?: string; callId?: string | null }) { root.render(<Fixture {...props} />); }, lockChanged() { for (const callback of g.lockListeners) callback(); } };
g.voiceHistoryHarness.render({});
