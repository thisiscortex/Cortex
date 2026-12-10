'use client';

import { useEffect, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { Check, Download, LoaderCircle } from 'lucide-react';
import type { UiConversationSource } from '@/lib/ui-conversation-sources';
import {
  ConversationImportPanelContent,
} from './ConversationImportPanelContent';
import {
  createConversationImportOperation,
  type ContinuationProvider,
  type ConversationImportOperation,
} from './conversationImport';

/** Popover control that archives a remote conversation into a local CLI draft. */
export function ContinueInCliButton({
  source,
  conversationId,
  disabled,
  operation,
  onSetOpen,
  onSetProvider,
  onChooseFolder,
  onRunImport,
  onOpenDraft,
  compact = false,
}: {
  source: UiConversationSource;
  conversationId: string;
  disabled?: boolean;
  operation: ConversationImportOperation | null;
  onSetOpen: (source: UiConversationSource, conversationId: string, open: boolean) => void;
  onSetProvider: (source: UiConversationSource, conversationId: string, provider: ContinuationProvider) => void;
  onChooseFolder: (source: UiConversationSource, conversationId: string) => void | Promise<void>;
  onRunImport: (source: UiConversationSource, conversationId: string) => void | Promise<void>;
  onOpenDraft: (operation: ConversationImportOperation) => void;
  compact?: boolean;
}) {
  const t = useTranslations('sessionWorkspace');
  const current = operation || createConversationImportOperation(source, conversationId, null);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!current.open) return;
    const close = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) onSetOpen(source, conversationId, false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [conversationId, current.open, onSetOpen, source]);

  const buttonDisabled = !!disabled && current.status === 'idle';
  return (
    <div className={`conversation-import-control${compact ? ' side-chat-import-control' : ''}`} ref={rootRef}>
      <button type="button" className={`browser-quick-btn conversation-import-btn${compact ? ' side-chat-import-btn' : ''}${current.open ? ' active' : ''}`} onClick={() => onSetOpen(source, conversationId, !current.open)} disabled={buttonDisabled} aria-expanded={current.open} aria-haspopup="dialog" aria-label={t('continueThisConversationWith')} title={t('continueWithAnotherAgent')}>
        {current.status === 'running'
          ? <LoaderCircle className="quick-icon spin" size={17} strokeWidth={2.2} aria-hidden="true" />
          : current.status === 'complete' || current.status === 'partial'
            ? <Check className="quick-icon" size={17} strokeWidth={2.3} aria-hidden="true" />
            : <Download className="quick-icon" size={17} strokeWidth={2.3} aria-hidden="true" />}
      </button>
      {current.open && (
        <div className={`conversation-import-popover${compact ? ' side-chat-import-popover' : ''}`} role="dialog" aria-label={t('continueConversationWithAn')}>
          <ConversationImportPanelContent operation={current} onSetProvider={(provider) => onSetProvider(source, conversationId, provider)} onChooseFolder={() => onChooseFolder(source, conversationId)} onRunImport={() => onRunImport(source, conversationId)} onOpenDraft={() => onOpenDraft(current)} />
        </div>
      )}
    </div>
  );
}
