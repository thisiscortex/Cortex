import type { EngineKind } from '@/lib/engines/types';
import type { SessionForkMessageCutoff } from '@/lib/session-fork/message-cutoff';

export async function requestSessionRewind(
  session: { readonly provider: EngineKind; readonly slug: string; readonly sessionId: string },
  selection: SessionForkMessageCutoff,
): Promise<{ mode: 'rewound' | 'restart' }> {
  const response = await fetch(`/api/session/${encodeURIComponent(session.slug)}/${encodeURIComponent(session.sessionId)}/rewind`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider: session.provider, selection }),
  });
  const payload = await response.json().catch(() => ({}));
  if (response.ok) return { mode: payload.mode === 'restart' ? 'restart' : 'rewound' };
  throw new Error(typeof payload.error === 'string' ? payload.error : 'Could not rewind the conversation.');
}
