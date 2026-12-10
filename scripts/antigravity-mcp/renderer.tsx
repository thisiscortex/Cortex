import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { NextIntlClientProvider } from 'next-intl';
import ChatShell from '@/components/chat/ChatShell';
import { NativeViewOcclusionProvider } from '@/components/NativeViewOcclusion';
import AntigravityMcpModal from '@/components/mcp-manager/AntigravityMcpModal';
import type { Source } from '@/components/chat/types';
import en from '@/messages/en.json';
import vi from '@/messages/vi.json';

declare global {
  interface Window {
    mcpMenuHarness: { render(source?: Source, locale?: 'en' | 'vi'): void; sent: string[]; opened: number };
  }
}
const root = createRoot(document.getElementById('fixture')!);
function Fixture({ source }: { source: Source }) {
  const [open, setOpen] = useState(false);
  return <NativeViewOcclusionProvider>
    <ChatShell title="MCP menu fixture" meta="Antigravity" source={source} provider="antigravity"
      messages={[]} loading={false} error={null} sessionMetadataReady={false}
      skills={[{ name: 'mcp-creator', description: 'Create a custom MCP server', source: 'system' }]}
      onSendMessage={async (text) => { window.mcpMenuHarness.sent.push(text); }}
      onOpenMcp={() => { window.mcpMenuHarness.opened++; setOpen(true); }}
    />
    <AntigravityMcpModal open={open} onClose={() => setOpen(false)} onCreateUserMcp={() => { setOpen(false); window.mcpMenuHarness.sent.push('creator-start'); }} />
  </NativeViewOcclusionProvider>;
}
window.mcpMenuHarness = {
  sent: [], opened: 0,
  render(source = 'antigravity', locale = 'en') {
    flushSync(() => root.render(<NextIntlClientProvider locale={locale} messages={locale === 'vi' ? vi : en} timeZone="UTC">
      <Fixture key={`${source}:${locale}`} source={source} />
    </NextIntlClientProvider>));
  },
};
window.mcpMenuHarness.render();
