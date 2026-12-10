/**
 * The private Electron reporting listener, as handed to the coordinated Next
 * host. Anything else (a missing, malformed or non-loopback value) means this
 * process has no reporting bridge, and callers must do nothing.
 */
export function bridgeConfig(): { url: string; token: string } | null {
  const url = process.env.ELECTRON_OBSERVABILITY_URL;
  const token = process.env.ELECTRON_OBSERVABILITY_TOKEN;
  if (!url || !token || !/^[a-f0-9]{64}$/.test(token)) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' || parsed.hostname !== '127.0.0.1' || !parsed.port
      || parsed.username || parsed.password || parsed.search || parsed.hash || parsed.pathname !== '/') return null;
    return { url: parsed.origin, token };
  } catch { return null; }
}
