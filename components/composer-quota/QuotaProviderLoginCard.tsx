'use client';

import type { EngineKind } from '@/lib/engines/types';
import ClaudeCliLoginCard from '@/components/provider-onboarding/ClaudeCliLoginCard';
import CodexCliLoginCard from '@/components/provider-onboarding/CodexCliLoginCard';
import AntigravityCliLoginCard from '@/components/provider-onboarding/AntigravityCliLoginCard';
import GrokCliLoginCard from '@/components/provider-onboarding/GrokCliLoginCard';
import KimiCliLoginCard from '@/components/provider-onboarding/KimiCliLoginCard';

export default function QuotaProviderLoginCard({ provider, onOpenInternalBrowser, onCloseInternalBrowser, onLoggedIn }: {
  provider: EngineKind;
  onOpenInternalBrowser: (url: string) => Promise<void>;
  onCloseInternalBrowser: () => Promise<void>;
  onLoggedIn: () => void;
}) {
  if (provider === 'claude') return <ClaudeCliLoginCard autoStart onOpenInternalBrowser={onOpenInternalBrowser} onCloseInternalBrowser={onCloseInternalBrowser} onLoggedIn={onLoggedIn} />;
  if (provider === 'codex') return <CodexCliLoginCard autoStart onOpenInternalBrowser={onOpenInternalBrowser} onCloseInternalBrowser={onCloseInternalBrowser} onLoggedIn={onLoggedIn} />;
  if (provider === 'antigravity') return <AntigravityCliLoginCard autoStart onOpenInternalBrowser={onOpenInternalBrowser} onCloseInternalBrowser={onCloseInternalBrowser} onLoggedIn={onLoggedIn} />;
  if (provider === 'grok') return <GrokCliLoginCard autoStart onOpenInternalBrowser={onOpenInternalBrowser} onLoggedIn={onLoggedIn} />;
  if (provider === 'kimi') return <KimiCliLoginCard autoStart onOpenInternalBrowser={onOpenInternalBrowser} onLoggedIn={onLoggedIn} />;
  return null;
}
