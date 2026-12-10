import type { Provider } from './types';

export async function downloadSessionTranscript({
  slug,
  sessionId,
  provider,
  turnIndex,
  turnTimestamp,
}: {
  slug: string;
  sessionId: string;
  provider: Provider;
  turnIndex?: number;
  turnTimestamp?: string | number;
}) {
  const query = new URLSearchParams({ provider, format: 'markdown' });
  const timestampDate = turnTimestamp === undefined ? null : new Date(turnTimestamp);
  if (timestampDate && !Number.isNaN(timestampDate.valueOf())) query.set('turnTimestamp', timestampDate.toISOString());
  else if (turnIndex !== undefined) query.set('turn', String(turnIndex));
  const res = await fetch(
    `/api/session/${encodeURIComponent(slug)}/${encodeURIComponent(sessionId)}/export?${query.toString()}`,
  );
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(typeof data.error === 'string' ? data.error : 'Could not export the transcript.');
  }
  const blob = await res.blob();
  const disposition = res.headers.get('content-disposition') || '';
  const filename = disposition.match(/filename="([^"]+)"/i)?.[1]
    || `cortex-session-${sessionId}${turnIndex === undefined ? '' : `-turn-${turnIndex + 1}`}.md`;
  const href = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = href;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(href), 0);
}
