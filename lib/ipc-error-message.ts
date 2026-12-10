/**
 * Electron wraps a main-process handler rejection as
 * `Error invoking remote method '<channel>': Error: <real message>`.
 * The user needs the last part, not the plumbing — and the Store card's Docker
 * classifier reads the start of the message, so the prefix would also hide it.
 */
export function ipcErrorMessage(error: unknown, fallback: string): string {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  const unwrapped = raw.replace(/^Error invoking remote method '[^']*':\s*/, '');
  // Electron can nest the prefix more than once; strip any leading `Error: `.
  const message = unwrapped.replace(/^(Error:\s*)+/, '').trim();
  return message || fallback;
}
