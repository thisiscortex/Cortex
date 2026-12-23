'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Sparkles, X } from 'lucide-react';
import type { ChatMessage } from '@/lib/types';
import styles from './HudLiveCard.module.css';

/** How long a finished answer stays on screen before the HUD goes quiet again. */
const HOLD_MS = 20_000;

/** Markdown syntax is noise in a three-line caption. */
function caption(text: string): string {
  return text.replace(/```[\s\S]*?```/g, ' ').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`#>]+/g, '').replace(/\s+/g, ' ').trim();
}

function toolLabel(name: string): string {
  return (name.split('__').pop() || name).replace(/[_-]+/g, ' ');
}

/**
 * The HUD's stand-in for a transcript: only what is happening now. It appears
 * while a turn runs or just after an answer, never for history loaded on open.
 */
export default function HudLiveCard({ messages, working, error }: {
  messages: ChatMessage[] | null;
  working: boolean;
  error: string | null;
}) {
  const t = useTranslations('chatHud');
  const last = messages?.[messages.length - 1];
  const reply = last?.role === 'assistant' ? caption(last.text ?? '') : '';
  const tool = working && last?.role === 'assistant' ? last.toolUses?.[last.toolUses.length - 1]?.name : undefined;
  const signature = messages ? `${messages.length}:${reply.slice(-64)}` : null;

  const seen = useRef<string | null>(null);
  const [fresh, setFresh] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [dismissed, setDismissed] = useState<string | null>(null);

  useEffect(() => {
    if (signature === null) return;
    const previous = seen.current;
    seen.current = signature;
    if (previous !== null && previous !== signature) setFresh(true);
  }, [signature]);

  useEffect(() => {
    if (!fresh || working || hovered) return undefined;
    const timer = setTimeout(() => setFresh(false), HOLD_MS);
    return () => clearTimeout(timer);
  }, [fresh, working, hovered, signature]);

  const visible = !!error || working || (fresh && !!reply && dismissed !== signature);
  if (!visible) return null;

  return (
    <div
      className={`${styles.card}${working ? ` ${styles.working}` : ''}`}
      role="status"
      aria-live="polite"
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
    >
      <div className={styles.head}>
        <Sparkles size={13} aria-hidden="true" />
        <span className={styles.label}>
          {error ? t('cardError') : working ? (tool ? t('cardUsing', { tool: toolLabel(tool) }) : t('cardWorking')) : t('cardDone')}
        </span>
        {working && <span className={styles.dots} aria-hidden="true"><i /><i /><i /></span>}
        {!working && !error && (
          <button type="button" className={styles.dismiss} onClick={() => setDismissed(signature)} aria-label={t('cardDismiss')}>
            <X size={12} aria-hidden="true" />
          </button>
        )}
      </div>
      {(error || reply) && <p className={styles.reply}>{error || reply}</p>}
    </div>
  );
}
