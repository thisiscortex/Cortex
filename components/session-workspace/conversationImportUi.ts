import { formatLocalRuntimeBytes } from '../local-llm/helpers';
import {
  conversationImportIntroCopy,
  conversationImportResultCopy,
  conversationImportResultTitle,
  conversationImportSourceLabel,
  type ConversationImportOperation,
} from './conversationImport';

export { conversationImportIntroCopy, conversationImportResultCopy, conversationImportResultTitle, conversationImportSourceLabel };

export function conversationImportStageLabel(operation: ConversationImportOperation): string {
  if (operation.stage === 'fetching') return operation.source === 'gemini' || operation.source === 'grok-web' ? `Reading ${conversationImportSourceLabel(operation.source)} conversation excerpt...` : `Reading full ${conversationImportSourceLabel(operation.source)} conversation...`;
  if (operation.stage === 'preparing') return `Preparing ${operation.messages.toLocaleString()} messages and ${operation.totalAssets.toLocaleString()} file${operation.totalAssets === 1 ? '' : 's'}...`;
  if (operation.stage === 'downloading') return `Saving files - ${operation.completedAssets.toLocaleString()} of ${operation.totalAssets.toLocaleString()}`;
  if (operation.stage === 'writing') return 'Writing project context...';
  if (operation.stage === 'verifying') return 'Verifying imported files...';
  if (operation.stage === 'finalizing') return 'Finalizing project...';
  return 'Importing conversation...';
}

export function conversationImportStageMeta(operation: ConversationImportOperation): string | null {
  if (operation.stage !== 'downloading') return null;
  const parts = [`${operation.downloadedAssets.toLocaleString()} saved`, `${operation.failedAssets.toLocaleString()} failed`];
  if (operation.downloadedBytes > 0) parts.push(formatLocalRuntimeBytes(operation.downloadedBytes));
  return parts.join(' · ');
}

export function conversationImportPillLabel(operation: ConversationImportOperation): string {
  if (operation.status === 'running') return operation.stage === 'downloading' && operation.totalAssets > 0 ? `Importing ${conversationImportSourceLabel(operation.source)} - ${operation.completedAssets}/${operation.totalAssets} files` : `Importing ${conversationImportSourceLabel(operation.source)}`;
  if ((operation.status === 'complete' || operation.status === 'partial') && operation.result) return operation.status === 'partial' ? `${conversationImportResultTitle(operation.result)} - ${operation.result.report.totals.messages} messages` : `Project ready - ${operation.result.report.totals.messages} messages`;
  if (operation.status === 'error') return `Import failed - ${conversationImportSourceLabel(operation.source)}`;
  if (operation.status === 'unconfirmed') return `Import status unconfirmed - ${conversationImportSourceLabel(operation.source)}`;
  return `Continue ${conversationImportSourceLabel(operation.source)} with an agent`;
}
