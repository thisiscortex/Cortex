import type { ReactNode } from 'react';
import { Cpu } from 'lucide-react';
import ClaudeMark from '@/assets/claude-color.svg';
import { CodexMark, GeminiMark, GrokMark, KimiMark, MetaMark } from '../BrandMarks';
import type { Source } from '../ChatView';
import type { Provider, ToolingProvider, UnattendedProvider } from './types';

export const PROVIDERS: Provider[] = ['claude', 'codex', 'meta', 'grok', 'kimi', 'antigravity', 'local'];
export const UNATTENDED_PROVIDERS: UnattendedProvider[] = ['claude', 'codex', 'local'];

export function isProvider(value: unknown): value is Provider {
  return PROVIDERS.includes(value as Provider);
}

export function isAgentCliSource(source: Source): boolean {
  return source === 'local' || source === 'antigravity' || source === 'grok' || source === 'kimi';
}

export function isSubscriptionCliProvider(provider: Provider): provider is Extract<Provider, 'antigravity' | 'grok' | 'kimi'> {
  return provider === 'antigravity' || provider === 'grok' || provider === 'kimi';
}

export function supportsMcpTools(provider: Provider): provider is ToolingProvider {
  return !isSubscriptionCliProvider(provider);
}

export function isAntigravityReadOnlySessionId(sessionId: string | undefined): boolean {
  return typeof sessionId === 'string' && sessionId.startsWith('import:');
}

export function providerLabel(provider: Provider): string {
  if (provider === 'claude') return 'Claude';
  if (provider === 'codex') return 'Codex';
  if (provider === 'meta') return 'Meta';
  if (provider === 'antigravity') return 'Antigravity';
  if (provider === 'grok') return 'Grok';
  if (provider === 'kimi') return 'Kimi';
  return 'Local';
}

export function providerControlLabel(provider: Provider): string {
  return provider === 'local' ? 'Local LLM' : providerLabel(provider);
}

export function providerMark(provider: Provider): ReactNode {
  if (provider === 'claude') {
    return <ClaudeMark width={16} height={16} aria-hidden="true" />;
  }
  if (provider === 'codex') {
    return <CodexMark size={16} />;
  }
  if (provider === 'meta') {
    return <MetaMark size={18} />;
  }
  if (provider === 'antigravity') {
    return <GeminiMark size={16} />;
  }
  if (provider === 'grok') {
    return <GrokMark size={16} />;
  }
  if (provider === 'kimi') {
    return <KimiMark size={16} />;
  }
  return <Cpu size={14} strokeWidth={2.2} aria-hidden="true" />;
}

export function providerTabClass(provider: Provider): string {
  if (provider === 'antigravity') return 'antigravity';
  if (provider === 'grok') return 'grok';
  if (provider === 'kimi') return 'local';
  return provider === 'claude' ? 'claudeai' : provider;
}

export function cliSourceForProvider(provider: Provider): Source {
  if (provider === 'antigravity') return 'antigravity';
  if (provider === 'grok') return 'grok';
  if (provider === 'kimi') return 'kimi';
  return 'local';
}

export function providerFromLocalSendUrl(sendUrl: string, fallback: Provider): Provider {
  const queryStart = sendUrl.indexOf('?');
  if (queryStart === -1) return fallback;
  const provider = new URLSearchParams(sendUrl.slice(queryStart + 1)).get('provider');
  return isProvider(provider) ? provider : fallback;
}
