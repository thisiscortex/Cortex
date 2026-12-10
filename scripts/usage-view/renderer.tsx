import React from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { NextIntlClientProvider } from 'next-intl';
import UsageView from '../../components/UsageView';
import { NativeViewOcclusionProvider } from '../../components/NativeViewOcclusion';
import en from '../../messages/en.json';

// Mounts the real dashboard the way ModalsContainer does: it stays mounted while closed.
const root = createRoot(document.getElementById('fixture')!);
function render(open: boolean) {
  flushSync(() => root.render(<NextIntlClientProvider locale="en" messages={en}>
    <NativeViewOcclusionProvider>
      <UsageView open={open} onClose={() => render(false)} />
    </NativeViewOcclusionProvider>
  </NextIntlClientProvider>));
}
Object.assign(window, { usageViewFixture: { render } });
render(false);
