import type { EngineKind } from '@/lib/engines/types';
import type { ContinueSessionSource } from '@/components/session-continue/ContinueSessionDialog';
import { prepareContinuation } from '@/components/session-continue/prepareContinuation';
import { quotaAlternativeAvailable } from './alternative-providers';

const refuse = (code: string): never => { throw Object.assign(new Error(code), { code }); };
async function readSource(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal, cache: 'no-store' });
  if (!response.ok) refuse('switchSourceUnavailable');
  return response.json();
}

/** Continue's existing attachment/prompt pipeline, with click-time login and source guards. */
export async function prepareQuotaContinuation(source: ContinueSessionSource, target: EngineKind, signal: AbortSignal) {
  if (target === source.provider) refuse('switchTargetUnavailable');
  const url = `/api/session/${encodeURIComponent(source.slug)}/${encodeURIComponent(source.sessionId)}?provider=${source.provider}`;
  const [available, runtime, metadata] = await Promise.all([
    quotaAlternativeAvailable(target, signal), readSource(`${url}&runtime=1`, signal), readSource(`${url}&metadata=1`, signal),
  ]);
  signal.throwIfAborted();
  if (!available) refuse('switchTargetUnavailable');
  if (runtime.activeTurn !== false) refuse('switchSourceBusy');
  if (typeof metadata.cwd !== 'string' || !metadata.cwd) refuse('switchSourceUnavailable');
  const draft = await prepareContinuation(source, target, { signal, cwd: metadata.cwd });
  const latest = await readSource(`${url}&runtime=1`, signal);
  signal.throwIfAborted();
  if (latest.activeTurn !== false) refuse('switchSourceBusy');
  return draft;
}
