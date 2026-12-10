import { X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { StagedReply } from './useReplyComposer';
import { ReplyQuoteChip } from './ReplyQuoteChip';
import styles from './selection-reply.module.css';
export function StagedReplyStrip({
  replies,
  onRemove,
}: {
  replies: StagedReply[];
  onRemove: (id: string) => void;
}) {
  const t = useTranslations('chatSelection');
  if (!replies.length) return null;
  return (
    <div className={styles.staged} aria-label={t('stagedReplies')}>
      {replies.map((reply) => (
        <div key={reply.id} className={styles.stagedItem}>
          <div className={styles.stagedContent}>
            <ReplyQuoteChip quote={reply.quote} />
            {reply.comment && <p className={styles.stagedComment}>{reply.comment}</p>}
          </div>
          <button
            type="button"
            className={styles.removeReply}
            onClick={() => onRemove(reply.id)}
            aria-label={t('removeReply')}
            title={t('removeReply')}
          >
            <X size={14} strokeWidth={1.8} aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>
  );
}
