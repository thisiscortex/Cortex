/**
 * The renderer skips re-attaching browser context a chat already received. The
 * attached text also carries diagnostics that change on their own (event counts
 * and the newest network requests), so comparing the raw text never matches on
 * a page that polls. Compare without them; the model can read both live.
 */
export function browserContextDedupeKey(contextMemory: string): string {
  const kept: string[] = [];
  let inNetworkEvents = false;
  for (const line of contextMemory.split('\n')) {
    if (inNetworkEvents) {
      if (line.startsWith('- ')) continue;
      inNetworkEvents = false;
    }
    if (line.startsWith('Recent network events:')) {
      inNetworkEvents = line.trim() === 'Recent network events:';
      continue;
    }
    if (/^(?:Network request|Console) memory: \d+ retained event\(s\)\./.test(line)) continue;
    kept.push(line);
  }
  return kept.join('\n');
}
