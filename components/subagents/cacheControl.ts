import { clearSubagentRegistryCache } from './useSubagentRegistry';
import { clearSubagentTranscriptCache } from './useSubagentTranscript';

/** Clears bodies and aborts reads; ordinary deletion may revalidate an unrelated mounted drawer. */
export function clearSubagentClientCaches(options: { revalidateMounted?: boolean } = {}): void {
  const revalidate = options.revalidateMounted === true;
  clearSubagentTranscriptCache(revalidate);
  clearSubagentRegistryCache(revalidate);
}
