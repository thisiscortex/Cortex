import { previewClaudeCleanup, runClaudeCleanup } from './claude-cleanup';
import { previewCodexCleanup, runCodexCleanup } from './codex-cleanup';
import { previewEngineCleanup, runEngineCleanup } from './engine-cleanup';
import type { CleanupPreview, CleanupProvider, CleanupResult, CleanupWindowDays } from './types';

/** The one place that maps a cleanup provider to its preview and run, for the route and the agent tools. */
export function cleanupFor(provider: CleanupProvider): {
  preview: (days: CleanupWindowDays) => Promise<CleanupPreview>;
  run: (token: string) => Promise<CleanupResult>;
} {
  if (provider === 'claude') return { preview: (days) => previewClaudeCleanup(days), run: (token) => runClaudeCleanup(token) };
  if (provider === 'codex') return { preview: (days) => previewCodexCleanup(days), run: (token) => runCodexCleanup(token) };
  return { preview: (days) => previewEngineCleanup(provider, days), run: (token) => runEngineCleanup(provider, token) };
}
