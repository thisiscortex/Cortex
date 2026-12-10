/**
 * Electron's native clipboard works even when the renderer lacks focus;
 * the web API is the fallback for web-only Next.
 */
export async function writeClipboard(text: string): Promise<void> {
  const nativeWrite = window.claudeSessions?.clipboard?.writeText;
  if (nativeWrite) await nativeWrite(text);
  else if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
  else throw new Error('Clipboard access is unavailable');
}

export async function readClipboard(): Promise<string> {
  const nativeRead = window.claudeSessions?.clipboard?.readText;
  if (nativeRead) return nativeRead();
  if (navigator.clipboard?.readText) return navigator.clipboard.readText();
  throw new Error('Clipboard access is unavailable');
}
