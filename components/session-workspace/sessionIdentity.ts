import type { EngineKind } from '@/lib/engines/types';
import { GIT_REVIEW_AVAILABILITY_CONTRACT } from '@/lib/git-review-contract';
import type { AssistantBrand } from '../ChatView';

export { GIT_REVIEW_AVAILABILITY_CONTRACT };

// A local CLI session's sendUrl looks like /api/session/<slug>/<sessionId>[?provider=...].
export function localSessionIdsFromSendUrl(sendUrl: string): { slug: string; sessionId: string } | null {
  const match = sendUrl.match(/^\/api\/session\/([^/]+)\/([^/?]+)/);
  return match ? { slug: match[1], sessionId: match[2] } : null;
}

// The assistant avatar mark for a session. Codex-backed sessions can share the
// generic 'local' source value with other CLI engines, so read the engine from
// the provider-prefixed session key. ChatGPT web retains the OpenAI mark.
export function assistantBrandForKey(key: string | null): AssistantBrand {
  if (key?.startsWith('grok:') || key?.startsWith('draft:grok:') || key?.startsWith('grok-web:')) return 'grok';
  if (key?.startsWith('kimi:') || key?.startsWith('draft:kimi:')) return 'kimi';
  if (key?.startsWith('antigravity:') || key?.startsWith('draft:antigravity:') || key?.startsWith('gemini:')) return 'gemini';
  if (key?.startsWith('codex:') || key?.startsWith('draft:codex:')) return 'codex';
  if (key?.startsWith('meta:') || key?.startsWith('draft:meta:')) return 'meta';
  if (key?.startsWith('local:') || key?.startsWith('draft:local:')) return 'openai';
  return 'claude';
}

export function cliProviderForKey(key: string | null): EngineKind {
  if (key?.startsWith('claude:') || key?.startsWith('draft:claude:')) return 'claude';
  if (key?.startsWith('codex:') || key?.startsWith('draft:codex:')) return 'codex';
  if (key?.startsWith('meta:') || key?.startsWith('draft:meta:')) return 'meta';
  if (key?.startsWith('local:') || key?.startsWith('draft:local:')) return 'local';
  if (key?.startsWith('antigravity:') || key?.startsWith('draft:antigravity:')) return 'antigravity';
  if (key?.startsWith('grok:') || key?.startsWith('draft:grok:')) return 'grok';
  if (key?.startsWith('kimi:') || key?.startsWith('draft:kimi:')) return 'kimi';
  return 'claude';
}

export function gitReviewUrlFromSessionUrl(sessionUrl: string | null | undefined): string | null {
  if (!sessionUrl) return null;
  const match = sessionUrl.match(/^\/api\/session\/([^/?]+)\/([^/?]+)/);
  if (!match) return null;
  const provider = new URL(sessionUrl, 'http://cortex.local').searchParams.get('provider');
  const query = provider ? `?provider=${encodeURIComponent(provider)}` : '';
  return `/api/git/session/${match[1]}/${match[2]}${query}`;
}

export function gitReviewAvailabilityUrl(reviewUrl: string): string {
  return `${reviewUrl}${reviewUrl.includes('?') ? '&' : '?'}status=1`;
}
