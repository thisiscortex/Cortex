import styles from './selection-reply.module.css';
import type { RefObject } from 'react';
import { useTranslations } from 'next-intl';
import { SelectionActionToolbar } from '../selection/SelectionActionToolbar';
import { useTranscriptSelection } from '../selection/useTranscriptSelection';
import { useSelectionReplyDraft } from './useSelectionReplyDraft';
import { SelectionReplyBox } from './SelectionReplyBox';
import type { ReplyComposerApi } from './useReplyComposer';
import { formatReply } from './replyFormat';
export const selectionReplyScopeClass = styles.scope;
const selectionReplyHighlightStyles = `
.${styles.scope} ::highlight(cortex-reply-selection) {
  background-color: color-mix(in srgb, var(--cortex-accent) 30%, transparent);
  color: inherit;
}`;
export function SelectionReplyLayer({
  bodyRef,
  sessionKey,
  composer,
  enabled,
  assistant,
  readOnlyBefore,
  onReplyStart,
  onStartSideChat,
}: {
  bodyRef: RefObject<HTMLElement | null>;
  sessionKey: string;
  composer: ReplyComposerApi | null;
  enabled: boolean;
  assistant: string;
  readOnlyBefore: number;
  onReplyStart?: () => void;
  /** Opens the session side chat with the selected text; works while a turn runs. */
  onStartSideChat?: (text: string) => void;
}) {
  const t = useTranslations('chatSelection');
  const reply = useSelectionReplyDraft(sessionKey);
  const replyEnabled = enabled && !!composer && !composer.disabledReason;
  const selection = useTranscriptSelection(
    bodyRef,
    (replyEnabled || !!onStartSideChat) && !reply.draft,
    sessionKey,
    readOnlyBefore,
  );
  if (reply.draft && enabled && composer)
    return (
      <>
        <style>{selectionReplyHighlightStyles}</style>
        <SelectionReplyBox
          key={`${sessionKey}:${reply.draft.id}`}
          bodyRef={bodyRef}
          draft={reply.draft}
          busy={reply.busy}
          disabledReason={composer.disabledReason}
          assistant={assistant}
          onChange={reply.change}
          onDismiss={reply.dismiss}
          onSubmit={() =>
            reply.submit((draft) => composer.submitText(formatReply(draft.quote, draft.comment)))
          }
          onStage={() =>
            reply.submit((draft) => composer.stage({ quote: draft.quote, comment: draft.comment }))
          }
        />
      </>
    );
  if (!selection.selection) return null;
  return (
    <SelectionActionToolbar
      bodyRef={bodyRef}
      range={selection.selection.range}
      actions={[
        {
          id: 'side-chat',
          label: t('startSideChat'),
          enabled: !!onStartSideChat,
          onSelect: () => {
            onStartSideChat?.(selection.selection!.text);
            selection.clear();
          },
        },
        {
          id: 'reply',
          label: t('reply'),
          enabled: replyEnabled,
          onSelect: () => {
            onReplyStart?.();
            reply.start(selection.selection!);
            selection.clear();
          },
        },
      ]}
    />
  );
}
