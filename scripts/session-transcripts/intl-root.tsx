import React from 'react';
import { createRoot as createReactRoot, type Root, type RootOptions } from 'react-dom/client';
import { NextIntlClientProvider } from 'next-intl';
import messages from '@/messages/en.json';

export * from 'react-dom/client';

// Same missing-message behavior as `i18n/request.ts`: render the key, do not throw.
const ignoreIntlError = () => {};
const messageKey = ({ key }: { key: string }) => key;

/**
 * The renderer bundle resolves `react-dom/client` here, so every fixture root
 * gets the provider `app/layout.tsx` gives the real app. Components that call
 * `useTranslations` otherwise throw before any assertion runs.
 */
export function createRoot(container: Element | DocumentFragment, options?: RootOptions): Root {
  const root = createReactRoot(container, options);
  return {
    render: (children) => root.render(<NextIntlClientProvider locale="en" messages={messages} timeZone="UTC" onError={ignoreIntlError} getMessageFallback={messageKey}>{children}</NextIntlClientProvider>),
    unmount: () => root.unmount(),
  };
}
