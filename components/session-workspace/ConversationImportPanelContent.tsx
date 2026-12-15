'use client';

import { FolderOpen } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { CONTINUE_IN_CLI_TARGETS } from '@/lib/ui-conversation-sources';
import { providerLabel } from './providerInfo';
import type { ContinuationProvider, ConversationImportOperation } from './conversationImport';
import { conversationImportIntroCopy, conversationImportResultCopy, conversationImportResultTitle, conversationImportStageLabel, conversationImportStageMeta } from './conversationImportUi';

export function ConversationImportPanelContent({
  operation,
  onSetProvider,
  onChooseFolder,
  onRunImport,
  onOpenDraft,
}: {
  operation: ConversationImportOperation;
  onSetProvider: (provider: ContinuationProvider) => void;
  onChooseFolder: () => void | Promise<void>;
  onRunImport: () => void | Promise<void>;
  onOpenDraft: () => void;
}) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('sessionWorkspace');
  const canEditConfig = operation.status === 'idle' || operation.status === 'error' || operation.status === 'unconfirmed';
  const running = operation.status === 'running';
  const result = operation.result;
  const progressPercent = operation.stage === 'downloading' && operation.totalAssets > 0
    ? Math.round((operation.completedAssets / operation.totalAssets) * 100)
    : null;

  return (
    <>
      <div className="conversation-import-title">{t('continueWithAnAgent')}</div>
      <div className="conversation-import-copy">
        {conversationImportIntroCopy(operation.source)}
      </div>
      <label className="conversation-import-field">
        <span>{t('agent')}</span>
        <select
          value={operation.targetProvider}
          onChange={(event) => onSetProvider(event.target.value as ContinuationProvider)}
          disabled={!canEditConfig}
        >
          {CONTINUE_IN_CLI_TARGETS.map((target) => (
            <option key={target.value} value={target.value}>{target.label}</option>
          ))}
        </select>
      </label>
      <div className="conversation-import-folder">
        <button type="button" onClick={() => void onChooseFolder()} disabled={!canEditConfig}>
          <FolderOpen size={14} strokeWidth={2.2} aria-hidden="true" />
          {operation.targetDirectory ? ui('changeProjectFolder') : ui('chooseProjectFolder')}
        </button>
        <span title={operation.targetDirectory || undefined}>
          {operation.targetDirectory || 'Documents/Cortex/Imported Conversations (new project)'}
        </span>
      </div>
      {running && (
        <div className="conversation-import-progress" aria-busy="true">
          <div className="conversation-import-progress-title" role="status" aria-live="polite">
            {conversationImportStageLabel(operation, t)}
          </div>
          {conversationImportStageMeta(operation, t) && (
            <div className="conversation-import-progress-copy">{conversationImportStageMeta(operation, t)}</div>
          )}
          {progressPercent !== null && (
            <div
              className="conversation-import-progress-track"
              role="progressbar"
              aria-valuenow={progressPercent}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div className="conversation-import-progress-fill" style={{ width: `${progressPercent}%` }} />
            </div>
          )}
        </div>
      )}
      {operation.status === 'error' && operation.error && (
        <div className="conversation-import-error">{operation.error}</div>
      )}
      {operation.status === 'unconfirmed' && operation.error && (
        <div className="conversation-import-warning">
          <div className="conversation-import-result-title">{t('importStatusUnconfirmed')}</div>
          <div className="conversation-import-result-copy">{operation.error}</div>
        </div>
      )}
      {(operation.status === 'complete' || operation.status === 'partial') && result && (
        <div className={`conversation-import-result conversation-import-result-${operation.status}`}>
          <div className="conversation-import-result-title">
            {conversationImportResultTitle(result, t)}
          </div>
          <div className="conversation-import-result-copy">
            {conversationImportResultCopy(result)}
          </div>
          <div className="conversation-import-result-path" title={result.projectPath}>{result.projectPath}</div>
        </div>
      )}
      {running ? null : (operation.status === 'complete' || operation.status === 'partial') && result ? (
        <button
          type="button"
          className="conversation-import-submit"
          onClick={onOpenDraft}
        >
          {t('openAgentDraft')}
        </button>
      ) : (
        <button
          type="button"
          className="conversation-import-submit"
          onClick={() => void onRunImport()}
        >
          {operation.status === 'error' || operation.status === 'unconfirmed'
            ? ui('retryImport')
            : ui('createProjectForValue', { value: providerLabel(operation.targetProvider) })}
        </button>
      )}
    </>
  );
}
