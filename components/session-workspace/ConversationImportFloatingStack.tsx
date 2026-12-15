'use client';

import { X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { UiConversationSource } from '@/lib/ui-conversation-sources';
import type { ContinuationProvider, ConversationImportOperation } from './conversationImport';
import { ConversationImportPanelContent } from './ConversationImportPanelContent';
import { conversationImportPillLabel, conversationImportSourceLabel } from './conversationImportUi';

export function ConversationImportFloatingStack({
  operations,
  onSetOpen,
  onSetProvider,
  onChooseFolder,
  onRunImport,
  onOpenDraft,
  onDismiss,
}: {
  operations: ConversationImportOperation[];
  onSetOpen: (source: UiConversationSource, conversationId: string, open: boolean) => void;
  onSetProvider: (source: UiConversationSource, conversationId: string, provider: ContinuationProvider) => void;
  onChooseFolder: (source: UiConversationSource, conversationId: string) => void | Promise<void>;
  onRunImport: (source: UiConversationSource, conversationId: string) => void | Promise<void>;
  onOpenDraft: (operation: ConversationImportOperation) => void;
  onDismiss: (source: UiConversationSource, conversationId: string) => void;
}) {
  const t = useTranslations('sessionWorkspace');
  if (!operations.length) return null;
  return (
    <div className="conversation-import-floating-stack">
      {operations.map((operation) => operation.open ? (
        <div key={operation.key} className="conversation-import-floating-card" role="dialog" aria-label={t('conversationImportProgress')}>
          <div className="conversation-import-floating-head">
            <span>{conversationImportSourceLabel(operation.source)}</span>
            <div className="conversation-import-floating-actions">
              {operation.status !== 'running' && (
                <button type="button" onClick={() => onDismiss(operation.source, operation.conversationId)}>
                  {t('dismiss')}
                </button>
              )}
              <button type="button" onClick={() => onSetOpen(operation.source, operation.conversationId, false)} aria-label={t('minimizeImportDetails')}>
                <X size={13} strokeWidth={2.3} aria-hidden="true" />
              </button>
            </div>
          </div>
          <ConversationImportPanelContent
            operation={operation}
            onSetProvider={(provider) => onSetProvider(operation.source, operation.conversationId, provider)}
            onChooseFolder={() => onChooseFolder(operation.source, operation.conversationId)}
            onRunImport={() => onRunImport(operation.source, operation.conversationId)}
            onOpenDraft={() => onOpenDraft(operation)}
          />
        </div>
      ) : (
        <button
          key={operation.key}
          type="button"
          className={`conversation-import-pill conversation-import-pill-${operation.status}`}
          onClick={() => onSetOpen(operation.source, operation.conversationId, true)}
        >
          {conversationImportPillLabel(operation, t)}
        </button>
      ))}
    </div>
  );
}
