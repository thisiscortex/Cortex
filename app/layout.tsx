import type { Metadata } from 'next';
import type { CSSProperties } from 'react';
import './globals.css';
import { ChatGptTagBundleStartup } from '@/components/markdown/useChatGptTagBundle';
import { WindowChrome } from '@/components/window-chrome/WindowChrome';
import { loadSettings } from '@/lib/settings';
import { ACTIVE_PRODUCT_ID, ACTIVE_PRODUCT_PROFILE } from '@/lib/product/profile';
import { themeInitSnippet } from '@/lib/theme-preference';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getMessages } from 'next-intl/server';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: ACTIVE_PRODUCT_PROFILE.branding.documentTitle,
  description: 'Browse local AI sessions plus Claude.ai, ChatGPT, Gemini, Grok.com, and Cowork history.',
};

// Apply the saved theme before first paint so a light-theme user never sees a
// dark flash. The server-rendered font scale is set directly on <html> below.
// Mark the primary macOS integrated toolbar before paint as well.
// Also mark transparent auxiliary windows before paint so neither the chat HUD
// nor desktop pet flashes an opaque root/body before React hydrates.
const appearanceInitScript = `(function(){try{if(window.claudeSessions?.windowChrome==='integrated-macos'){document.documentElement.setAttribute('data-cortex-titlebar','integrated-macos');}}catch(e){}${themeInitSnippet}try{var w=new URLSearchParams(location.search).get('cortexWindow');if(w==='chat-hud'||w==='pet'){document.documentElement.setAttribute('data-cortex-window',w);}}catch(e){}})();`;

export default async function RootLayout({
  children,
  modal,
}: {
  children: React.ReactNode;
  modal: React.ReactNode;
}) {
  const { fontScale } = loadSettings();
  const locale = await getLocale();
  const messages = await getMessages();

  return (
    <html
      lang={locale}
      // Selects the product's accent family in globals.css. It is stamped
      // server-side because the active product is fixed at build time, so the
      // first paint is already branded — unlike the theme class, which is a
      // per-user choice the pre-paint script has to restore.
      data-cortex-product={ACTIVE_PRODUCT_ID}
      style={{ '--font-scale': String(fontScale) } as CSSProperties}
      // The pre-paint script intentionally adds the saved theme class and HUD
      // window/toolbar markers before React hydrates. Those client-owned appearance
      // attributes are expected to differ from the server's static <html>.
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: appearanceInitScript }} />
      </head>
      <body>
        <ChatGptTagBundleStartup />
        <WindowChrome />
        <NextIntlClientProvider locale={locale} messages={messages}>
          {children}
          {modal}
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
