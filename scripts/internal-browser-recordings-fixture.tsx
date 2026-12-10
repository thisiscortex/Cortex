import React from 'react';
import { createRoot } from 'react-dom/client';
import { NextIntlClientProvider } from 'next-intl';
import InternalBrowser from '../components/InternalBrowser';
import { NativeViewOcclusionProvider } from '../components/NativeViewOcclusion';
import en from '../messages/en.json';
import vi from '../messages/vi.json';
import fr from '../messages/fr.json';
import '../app/globals.css';

// Bun's fixture bundle uses classic JSX for the imported Next components.
Object.assign(globalThis, { React });
const locale = new URLSearchParams(window.location.search).get('locale') || 'en';
const messages = ({ en, vi, fr } as const)[locale as 'en' | 'vi' | 'fr'] || en;
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale={locale} messages={messages} timeZone="Asia/Ho_Chi_Minh">
    <NativeViewOcclusionProvider>
      <InternalBrowser />
    </NativeViewOcclusionProvider>
  </NextIntlClientProvider>,
);
