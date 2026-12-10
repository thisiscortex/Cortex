import { isCodexHarnessProvider } from '@/lib/codex-harness-provider';
import { isInstalledAppConversationSessionId } from '@/lib/installed-apps/conversation-id';

const CODEX_SESSION_PAGE_SIZE = 200;
const WORKER_SESSION_PAGE_SIZE = 24;

function isInstalledAppConversationUrl(url: URL): boolean {
  const match = /^\/api\/session\/[^/]+\/([^/]+)$/.exec(url.pathname);
  if (!match) return false;
  try { return isInstalledAppConversationSessionId(decodeURIComponent(match[1])); }
  catch { return false; }
}

export function codexSessionPageUrl(baseUrl: string, before?: number): string | null {
  const url = new URL(baseUrl, 'http://cortex.local');
  if (url.searchParams.get('chatLock') === '1') return null;
  if (!/^\/api\/session\/[^/]+\/[^/]+$/.test(url.pathname)) return null;
  if (isInstalledAppConversationUrl(url)) return null;
  if (!isCodexHarnessProvider(url.searchParams.get('provider'))) return null;
  url.searchParams.set('limit', String(CODEX_SESSION_PAGE_SIZE));
  if (before === undefined) url.searchParams.delete('before');
  else url.searchParams.set('before', String(before));
  return `${url.pathname}${url.search}`;
}

export function workerSessionPageUrl(baseUrl: string): string | null {
  const url = new URL(baseUrl, 'http://cortex.local');
  if (url.searchParams.get('chatLock') === '1') return null;
  if (!/^\/api\/session\/[^/]+\/[^/]+$/.test(url.pathname)) return null;
  if (isInstalledAppConversationUrl(url)) return null;
  if (!isCodexHarnessProvider(url.searchParams.get('provider'))) return null;
  url.pathname = `${url.pathname}/page`;
  url.searchParams.set('limit', String(WORKER_SESSION_PAGE_SIZE));
  url.searchParams.set('direction', 'backward');
  url.searchParams.delete('before');
  return `${url.pathname}${url.search}`;
}

export function workerSessionPageCursorUrl(baseUrl: string, cursor: string): string | null {
  const url = workerSessionPageUrl(baseUrl);
  if (!url || !cursor) return null;
  const next = new URL(url, 'http://cortex.local');
  next.searchParams.set('cursor', cursor);
  next.searchParams.delete('direction');
  return `${next.pathname}${next.search}`;
}
