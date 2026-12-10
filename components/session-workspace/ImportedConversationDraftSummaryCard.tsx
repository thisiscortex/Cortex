'use client';

import type { ImportedConversationDraftSummary } from './conversationImport';
import { useTranslations } from 'next-intl';
import { conversationImportSourceLabel } from './conversationImportUi';

export function ImportedConversationDraftSummaryCard({ summary }: { summary: ImportedConversationDraftSummary }) {
  const t = useTranslations('sessionWorkspace');

  const partial = summary.rawConversation !== 'complete'
    || summary.messageGraph !== 'complete'
    || summary.assetCompleteness !== 'complete';
  return (
    <div className={`imported-draft-summary${partial ? ' warning' : ' complete'}`}>
      <div className="imported-draft-summary-title">
        {partial
          ? (summary.rawConversation !== 'complete' || summary.messageGraph !== 'complete' || summary.assetCompleteness === 'unavailable')
            ? 'Imported conversation ready as a text-only excerpt'
            : 'Imported conversation ready with missing resources'
          : 'Imported conversation ready'}
      </div>
      <div className="imported-draft-summary-copy">
        {conversationImportSourceLabel(summary.source)} · {summary.title}
      </div>
      <div className="imported-draft-summary-copy">
        {summary.messages.toLocaleString()} {t('messages')} {summary.assets.toLocaleString()} {t('files')}
      </div>
      <div className="imported-draft-summary-path" title={summary.projectPath}>{summary.projectPath}</div>
      <div className="imported-draft-summary-note">
        {t('reviewThePrefilledPrompt')}
      </div>
      {partial && (
        <div className="imported-draft-summary-note">
          {summary.assetCompleteness === 'unavailable'
            ? 'This source could only provide a text-only excerpt. Review CONTEXT.md and `.cortex/import-report.json` before relying on missing files or alternate branches.'
            : 'Some resources are missing. Review `.cortex/import-report.json` before relying on an absent file.'}
        </div>
      )}
    </div>
  );
}
