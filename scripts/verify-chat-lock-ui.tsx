import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { ChatLockDialog } from '@/components/chat-lock/ChatLockDialog';
import { NativeViewOcclusionProvider } from '@/components/NativeViewOcclusion';
import en from '@/messages/en.json';
import vi from '@/messages/vi.json';
import fr from '@/messages/fr.json';

for (const [locale, messages] of Object.entries({ en, vi, fr })) {
  const html = renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} messages={messages} timeZone="UTC">
      <NativeViewOcclusionProvider>
        <ChatLockDialog mode="create" target={{ scope: 'session', provider: 'claude', slug: 'fixture', sessionId: 'session', label: 'Private fixture' }} onClose={() => {}} onSuccess={() => {}} />
      </NativeViewOcclusionProvider>
    </NextIntlClientProvider>,
  );
  assert.match(html, /role="dialog"/);
  assert.match(html, /inputMode="numeric"/);
  assert.match(html, /maxLength="6"/);
  assert.match(html, /<select/);
  assert.match(html, /Private fixture/);
  assert(!html.includes('MISSING_MESSAGE'), `${locale} chat-lock messages are incomplete`);
}

const css = fs.readFileSync(path.join(process.cwd(), 'components/chat-lock/chat-lock.module.css'), 'utf8');
for (const token of ['--cortex-surface', '--cortex-text', '--cortex-text-muted', '--cortex-accent', '--cortex-danger']) assert(css.includes(token));
assert.match(css, /prefers-reduced-motion:\s*reduce/);
assert.match(css, /max-width:\s*520px/);
assert.match(css, /pointer:\s*coarse/);
assert.match(css, /backdrop-filter/);
console.log('verify:chat-lock-ui OK');
