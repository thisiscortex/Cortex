import {
  defaultContinueInCliTarget,
  type ContinueInCliTarget,
  type UiConversationSource,
  uiConversationSourceLabel,
} from '@/lib/ui-conversation-sources';

export type ContinuationProvider = ContinueInCliTarget;

export interface ConversationProjectImportResult {
  projectPath: string;
  archivePath: string;
  bootstrapPrompt: string;
  archive: {
    source: { provider: UiConversationSource };
    title: string;
    completeness: {
      rawConversation: 'complete' | 'partial' | 'unavailable';
      messageGraph: 'complete' | 'partial' | 'unavailable';
      assets: 'complete' | 'partial' | 'unavailable';
      warnings: string[];
    };
  };
  report: {
    source: { provider: UiConversationSource };
    projectPath: string;
    archivePath: string;
    totals: {
      messages: number;
      assets: number;
      downloadedAssets: number;
      failedAssets: number;
      downloadedBytes: number;
    };
    warnings: string[];
  };
}

export type ConversationProjectImportStage =
  | 'fetching'
  | 'preparing'
  | 'downloading'
  | 'writing'
  | 'verifying'
  | 'finalizing';

export type ConversationProjectImportEvent =
  | { type: 'progress'; stage: 'fetching'; source: UiConversationSource }
  | { type: 'progress'; stage: 'preparing'; messages: number; totalAssets: number }
  | {
      type: 'progress';
      stage: 'downloading';
      completedAssets: number;
      totalAssets: number;
      downloadedAssets: number;
      failedAssets: number;
      downloadedBytes: number;
    }
  | { type: 'progress'; stage: 'writing' | 'verifying' | 'finalizing' }
  | { type: 'done'; result: ConversationProjectImportResult }
  | { type: 'error'; error: string; code?: string; actionUrl?: string };

export interface ImportedConversationDraftSummary {
  source: UiConversationSource;
  title: string;
  projectPath: string;
  archivePath: string;
  messages: number;
  assets: number;
  downloadedAssets: number;
  failedAssets: number;
  rawConversation: 'complete' | 'partial' | 'unavailable';
  messageGraph: 'complete' | 'partial' | 'unavailable';
  assetCompleteness: 'complete' | 'partial' | 'unavailable';
  warnings: string[];
}

export type ConversationImportOperationStatus = 'idle' | 'running' | 'complete' | 'partial' | 'error' | 'unconfirmed';

export interface ConversationImportOperation {
  key: string;
  source: UiConversationSource;
  conversationId: string;
  targetProvider: ContinuationProvider;
  targetDirectory: string | null;
  status: ConversationImportOperationStatus;
  stage: ConversationProjectImportStage | null;
  messages: number;
  completedAssets: number;
  totalAssets: number;
  downloadedAssets: number;
  failedAssets: number;
  downloadedBytes: number;
  open: boolean;
  minimized: boolean;
  startedFromActiveConversation: boolean;
  error?: string;
  result?: ConversationProjectImportResult;
}

export function conversationImportKey(source: UiConversationSource, conversationId: string): string {
  return `${source}:${conversationId}`;
}

export function defaultContinuationProviderForSource(source: UiConversationSource): ContinuationProvider {
  return defaultContinueInCliTarget(source) || 'codex';
}

export function conversationImportSourceLabel(source: UiConversationSource): string {
  return uiConversationSourceLabel(source);
}

export function conversationImportHasGaps(
  completeness: ConversationProjectImportResult['archive']['completeness'],
): boolean {
  return completeness.rawConversation !== 'complete'
    || completeness.messageGraph !== 'complete'
    || completeness.assets !== 'complete';
}

export function conversationImportIsTextOnlyExcerpt(
  completeness: ConversationProjectImportResult['archive']['completeness'],
): boolean {
  return completeness.rawConversation !== 'complete'
    || completeness.messageGraph !== 'complete'
    || completeness.assets === 'unavailable';
}

export function conversationImportIntroCopy(source: UiConversationSource): string {
  if (source === 'gemini' || source === 'grok-web') {
    return `Save a text-only excerpt of the ${conversationImportSourceLabel(source)} conversation as a local project. Missing structure and files will be recorded in the archive.`;
  }
  return `Save the full ${conversationImportSourceLabel(source)} conversation and its files as a local project.`;
}

export function conversationImportResultStatus(result: ConversationProjectImportResult): ConversationImportOperationStatus {
  return conversationImportHasGaps(result.archive.completeness) ? 'partial' : 'complete';
}

export function conversationImportResultTitle(result: ConversationProjectImportResult): string {
  if (!conversationImportHasGaps(result.archive.completeness)) return 'Project ready';
  return conversationImportIsTextOnlyExcerpt(result.archive.completeness)
    ? 'Project ready as a text-only excerpt'
    : 'Project ready with missing resources';
}

export function conversationImportResultCopy(result: ConversationProjectImportResult): string {
  const totals = result.report.totals;
  const completeness = result.archive.completeness;
  if (!conversationImportHasGaps(completeness)) {
    return `${totals.messages.toLocaleString()} messages and ${totals.assets.toLocaleString()} files imported`;
  }
  if (conversationImportIsTextOnlyExcerpt(completeness)) {
    return `${totals.messages.toLocaleString()} messages imported. Referenced files and full provider structure were not fully retrievable.`;
  }
  return `${totals.downloadedAssets.toLocaleString()} of ${totals.assets.toLocaleString()} files imported`;
}

export function conversationImportDraftSummary(imported: ConversationProjectImportResult): ImportedConversationDraftSummary {
  return {
    source: imported.archive.source.provider,
    title: imported.archive.title,
    projectPath: imported.projectPath,
    archivePath: imported.archivePath,
    messages: imported.report.totals.messages,
    assets: imported.report.totals.assets,
    downloadedAssets: imported.report.totals.downloadedAssets,
    failedAssets: imported.report.totals.failedAssets,
    rawConversation: imported.archive.completeness.rawConversation,
    messageGraph: imported.archive.completeness.messageGraph,
    assetCompleteness: imported.archive.completeness.assets,
    warnings: imported.archive.completeness.warnings,
  };
}

export function createConversationImportOperation(
  source: UiConversationSource,
  conversationId: string,
  activeKey: string | null,
): ConversationImportOperation {
  return {
    key: conversationImportKey(source, conversationId),
    source,
    conversationId,
    targetProvider: defaultContinuationProviderForSource(source),
    targetDirectory: null,
    status: 'idle',
    stage: null,
    messages: 0,
    completedAssets: 0,
    totalAssets: 0,
    downloadedAssets: 0,
    failedAssets: 0,
    downloadedBytes: 0,
    open: false,
    minimized: false,
    startedFromActiveConversation: activeKey === conversationImportKey(source, conversationId),
  };
}
