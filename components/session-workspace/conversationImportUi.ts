import type { useTranslations } from 'next-intl';
import { formatLocalRuntimeBytes } from '../local-llm/helpers';
import {
  conversationImportIntroCopy,
  conversationImportResultCopy,
  conversationImportIsTextOnlyExcerpt,
  conversationImportHasGaps,
  conversationImportSourceLabel,
  type ConversationImportOperation,
} from './conversationImport';

export { conversationImportIntroCopy, conversationImportResultCopy, conversationImportSourceLabel };

type Labels = ReturnType<typeof useTranslations<'sessionWorkspace'>>;

export function conversationImportResultTitle(result: NonNullable<ConversationImportOperation['result']>, t: Labels) {
  const completeness = result.archive.completeness;
  if (!conversationImportHasGaps(completeness)) return t('projectReady');
  return t(conversationImportIsTextOnlyExcerpt(completeness) ? 'projectExcerpt' : 'projectMissing');
}

export function conversationImportStageLabel(operation: ConversationImportOperation, t: Labels): string {
  const source = conversationImportSourceLabel(operation.source);
  switch (operation.stage) {
    case 'fetching': return t(operation.source === 'gemini' || operation.source === 'grok-web' ? 'readExcerpt' : 'readFull', { source });
    case 'preparing': return t('importPreparing', { messages: operation.messages, files: operation.totalAssets });
    case 'downloading': return t('importSaving', { done: operation.completedAssets, total: operation.totalAssets });
    case 'writing': return t('importWriting');
    case 'verifying': return t('importVerifying');
    case 'finalizing': return t('importFinalizing');
    default: return t('importProgress');
  }
}

export function conversationImportStageMeta(operation: ConversationImportOperation, t: Labels): string | null {
  if (operation.stage !== 'downloading') return null;
  const parts = [t('importStats', { saved: operation.downloadedAssets, failed: operation.failedAssets })];
  if (operation.downloadedBytes > 0) parts.push(formatLocalRuntimeBytes(operation.downloadedBytes));
  return parts.join(' · ');
}

export function conversationImportPillLabel(operation: ConversationImportOperation, t: Labels): string {
  const source = conversationImportSourceLabel(operation.source);
  if (operation.status === 'running') return operation.stage === 'downloading' && operation.totalAssets > 0
    ? t('importingFiles', { source, done: operation.completedAssets, total: operation.totalAssets })
    : t('importingSource', { source });
  if ((operation.status === 'complete' || operation.status === 'partial') && operation.result) {
    return t('projectImported', { title: conversationImportResultTitle(operation.result, t), n: operation.result.report.totals.messages });
  }
  if (operation.status === 'error') return t('importFailedSource', { source });
  if (operation.status === 'unconfirmed') return t('importUnconfirmedSource', { source });
  return t('continueSource', { source });
}
