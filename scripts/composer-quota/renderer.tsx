import React, { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { NextIntlClientProvider } from 'next-intl';
import { NativeViewOcclusionProvider } from '@/components/NativeViewOcclusion';
import { ChatInput } from '@/components/chat/composer/ChatComposer';
import ComposerQuota from '@/components/composer-quota/ComposerQuota';
import QuotaSwitchBanner from '@/components/composer-quota/QuotaSwitchBanner';
import QuotaContinuationCoordinator from '@/components/composer-quota/QuotaContinuationCoordinator';
import { prepareQuotaContinuation } from '@/components/composer-quota/prepareQuotaContinuation';
import type { PreparedContinuation } from '@/components/session-continue/ContinueSessionDialog';
import type { EngineKind } from '@/lib/engines/types';
import en from '@/messages/en.json';
import vi from '@/messages/vi.json';
import fr from '@/messages/fr.json';

interface FixtureOptions { provider?: EngineKind; model?: string; locale?: 'en' | 'vi' | 'fr'; copies?: number; responding?: boolean; switchAdvice?: boolean; conversationKey?: string }
declare global {
  interface Window {
    quotaHarness: { render: (options?: FixtureOptions) => void; unmount: () => void; visibility: (visible: boolean) => void; online: (online: boolean) => void; continuations: PreparedContinuation[]; switchDebug: string[]; browserUrls: string[] };
  }
}
const element = document.getElementById('fixture')!;
const root = createRoot(element);
window.quotaHarness = {
  continuations: [],
  switchDebug: [],
  browserUrls: [],
  render({ provider = 'codex', model = 'gpt-6-sol', locale = 'en', copies = 1, responding = false, switchAdvice = false, conversationKey = 'fixture-source' } = {}) {
    flushSync(() => root.render(<StrictMode><NextIntlClientProvider locale={locale} messages={{ en, vi, fr }[locale]} timeZone="UTC">
      <NativeViewOcclusionProvider>
        <QuotaContinuationCoordinator busy={responding} conversationKey={conversationKey} onPrepared={(draft) => window.quotaHarness.continuations.push(draft)} />
        {Array.from({ length: copies }, (_, index) => <div key={index} data-fixture-composer style={{ paddingTop: 320 }}>
          <ChatInput onSend={async () => {}} cwd="/fixture/working-folder-with-a-long-project-name" onCwdChange={() => {}} composerFooter={<ComposerQuota provider={provider} model={model} responding={responding} />}
            composerNotice={switchAdvice ? <QuotaSwitchBanner provider={provider} model={model} responding={responding} conversationKey={conversationKey}
              onOpenInternalBrowser={async (url) => { window.quotaHarness.browserUrls.push(url); }} onCloseInternalBrowser={async () => {}}
              switchDisabled={responding} onSwitch={async (target, signal) => {
                window.quotaHarness.switchDebug.push(`start:${target}`);
                signal.addEventListener('abort', () => window.quotaHarness.switchDebug.push('aborted'), { once: true });
                const draft = await prepareQuotaContinuation({ provider, slug: 'source-project', sessionId: conversationKey, title: 'Source chat' }, target, signal);
                window.quotaHarness.switchDebug.push(`prepared:${signal.aborted}`);
                if (!signal.aborted) window.quotaHarness.continuations.push(draft);
              }} /> : undefined} />
        </div>)}
      </NativeViewOcclusionProvider>
    </NextIntlClientProvider></StrictMode>));
  },
  unmount() { flushSync(() => root.render(null)); },
  visibility(visible) {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: visible ? 'visible' : 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  },
  online(online) {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: online });
    window.dispatchEvent(new Event(online ? 'online' : 'offline'));
  },
};
