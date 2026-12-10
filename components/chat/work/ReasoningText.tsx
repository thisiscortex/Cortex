'use client';

import { memo, useMemo } from 'react';
import { Lightbulb } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { formatText } from '../../format';
import styles from './work.module.css';

/** Only the provider's UI-visible thinking field; no hidden runtime context. */
export const ReasoningText = memo(function ReasoningText({ text, streaming = false }: { text: string; streaming?: boolean }) {
  const t = useTranslations('chat');
  const content = useMemo(() => formatText(text, false, { streaming }), [text, streaming]);
  return (
    <section className={styles.reasoning} aria-label={t('reasoning')} data-reasoning-text>
      <div className={styles.reasoningLabel}><Lightbulb size={13} aria-hidden="true" />{t('reasoning')}</div>
      <div className={styles.reasoningContent}>{content}</div>
    </section>
  );
});

export default ReasoningText;
