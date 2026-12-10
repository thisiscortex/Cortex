import type { EngineKind } from '@/lib/engines/types';
import { isSessionForkOmissionSummary } from '@/lib/session-fork/types';
import type { ForkSessionSource, PreparedForkDraft } from './ForkSessionDialog';
import { readForkLineageTail } from './useForkLineagePaging';

export async function prepareForkDraft(input: {
  source: ForkSessionSource;
  targetProvider: EngineKind;
  destination?: string | null;
  onCopy?: () => void;
}): Promise<PreparedForkDraft> {
  const { source, targetProvider, destination, onCopy } = input;
  const forkRequestId = `fork-request-${crypto.randomUUID()}`;
  const response = await fetch('/api/session-forks', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sourceProvider: source.provider, sourceSlug: source.slug,
      sourceSessionId: source.sessionId, targetProvider, clientRequestId: forkRequestId,
      ...(source.cutoff ? { cutoff: source.cutoff } : {}),
    }),
  });
  const prepared = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(prepared.error || 'Could not prepare the fork.'), { code: prepared.code });

  let cwd = prepared.cwd as string;
  if (destination) {
    onCopy?.();
    const copyResponse = await fetch(`/api/session-forks/${encodeURIComponent(prepared.forkId)}/folder`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ destination }),
    });
    const copied = await copyResponse.json().catch(() => ({}));
    if (!copyResponse.ok || typeof copied.cwd !== 'string') throw new Error(copied.error || 'Could not copy the project folder.');
    cwd = copied.cwd;
  }
  const capabilityResponse = await fetch(`/api/session-forks/${encodeURIComponent(prepared.forkId)}/first-send-capability`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider: targetProvider }),
  });
  const capability = await capabilityResponse.json().catch(() => ({}));
  if (!capabilityResponse.ok || typeof capability.capability !== 'string') {
    throw new Error(capability.error || 'Could not authorize the fork first send.');
  }
  const inheritedMessageCount = Number(prepared.messageCount) || 0;
  const history = await readForkLineageTail(prepared.forkId, inheritedMessageCount);
  return {
    forkId: prepared.forkId, forkRequestId, capability: capability.capability,
    provider: targetProvider, cwd, inheritedMessages: history.messages, inheritedMessageCount, earlierCursor: history.earlierCursor,
    ...(isSessionForkOmissionSummary(prepared.omissions) ? { omissions: prepared.omissions } : {}),
    sourceTitle: source.title,
    source: { provider: source.provider, slug: source.slug, sessionId: source.sessionId, title: source.title },
  };
}
