/** Handler exceptions are terminal; only malformed JSON lines are skipped. */
export async function readErrorFixStream(res: Response, onMessage: (msg: any) => void): Promise<void> {
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body?.error || `Request failed (${res.status})`);
  }
  const reader = res.body?.getReader();
  if (!reader) throw new Error('Empty response body');
  let terminal = false;
  let buffer = '';
  const decoder = new TextDecoder();
  const flush = (line: string) => {
    if (!line.trim()) return;
    let msg: any;
    try { msg = JSON.parse(line); } catch { return; }
    if (!msg || typeof msg !== 'object' || terminal) return;
    onMessage(msg);
    if (['done', 'stopped'].includes(msg.type)) terminal = true;
  };
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      if (buffer.length > 2 * 1024 * 1024) throw new Error('Repair stream line exceeded its limit.');
      let index: number;
      while ((index = buffer.indexOf('\n')) !== -1) { flush(buffer.slice(0, index)); buffer = buffer.slice(index + 1); }
    }
    flush(buffer + decoder.decode());
    if (!terminal) throw new Error('The attempt ended without a completion result.');
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}
