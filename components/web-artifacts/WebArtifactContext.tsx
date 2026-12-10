'use client';

import { createContext, useMemo, type ReactNode } from 'react';
import type { ChatMessage } from '@/lib/types';
import { MarkdownPathContext, MarkdownProjectPathContext } from '../markdown/MarkdownPathContext';

export interface WebArtifactRuntime {
  owner: string;
  inlineWidgets?: NonNullable<ChatMessage['webArtifact']>['widgets'];
  onOpenUrl: (url: string) => void | Promise<void>;
}

export const WebArtifactContext = createContext<WebArtifactRuntime | null>(null);

/** Remote web chats must not inherit the local session's working directory. */
export function WebArtifactBoundary({ owner, onOpenUrl, inlineWidgets, children }: WebArtifactRuntime & { children: ReactNode }) {
  const runtime = useMemo(() => ({ owner, onOpenUrl, inlineWidgets }), [onOpenUrl, owner, inlineWidgets]);
  return (
    <WebArtifactContext.Provider value={runtime}>
      <MarkdownProjectPathContext.Provider value={undefined}>
        <MarkdownPathContext.Provider value={undefined}>{children}</MarkdownPathContext.Provider>
      </MarkdownProjectPathContext.Provider>
    </WebArtifactContext.Provider>
  );
}
