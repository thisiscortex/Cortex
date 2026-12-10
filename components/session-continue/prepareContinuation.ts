import type { EngineKind } from '@/lib/engines/types';
import type { ContinueSessionSource, PreparedContinuation } from './ContinueSessionDialog';

export async function prepareContinuation(source: ContinueSessionSource, provider: EngineKind, options: { signal?: AbortSignal; cwd?: string } = {}): Promise<PreparedContinuation> {
  const [transcript, cwd] = await Promise.all([fetchTranscript(source, options.signal),
    options.cwd ? Promise.resolve(options.cwd) : fetchProjectCwd(source, options.signal)]);
  options.signal?.throwIfAborted();
  return { provider, cwd, transcript, sourceTitle: source.title };
}

async function fetchTranscript(source: ContinueSessionSource, signal?: AbortSignal): Promise<File> {
  const query = new URLSearchParams({ provider: source.provider, format: 'jsonl' });
  const response = await fetch(
    `/api/session/${encodeURIComponent(source.slug)}/${encodeURIComponent(source.sessionId)}/export?${query.toString()}`,
    { cache: 'no-store', signal },
  );
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(typeof data.error === 'string' ? data.error : 'Could not read the conversation transcript.');
  }
  const blob = await response.blob();
  const filename = response.headers.get('content-disposition')?.match(/filename="([^"]+)"/i)?.[1]
    || `cortex-session-${source.sessionId}.jsonl`;
  return new File([blob], filename, { type: 'application/x-ndjson' });
}

async function fetchProjectCwd(source: ContinueSessionSource, signal?: AbortSignal): Promise<string | undefined> {
  try {
    const response = await fetch(`/api/projects/${encodeURIComponent(source.slug)}?provider=${source.provider}`, { cache: 'no-store', signal });
    const payload = await response.json().catch(() => ({}));
    return response.ok && typeof payload.cwd === 'string' && payload.cwd ? payload.cwd : undefined;
  } catch {
    return undefined;
  }
}
