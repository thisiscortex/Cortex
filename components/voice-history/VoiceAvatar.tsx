'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { Volume2 } from 'lucide-react';
import styles from './voice-avatar.module.css';

/** Marks speech provenance; this is not a playback control. */
export function VoiceAvatar({ children, voice = true, role }: {
  children: ReactNode;
  voice?: boolean;
  role: 'user' | 'assistant';
}) {
  const t = useTranslations('voice');
  if (!voice) return children;
  const label = t(role === 'user' ? 'spokenUserMessage' : 'spokenAssistantMessage');
  return (
    <div className={styles.avatar} data-voice-avatar={role}>
      {children}
      <span className={styles.speaker} role="img" aria-label={label} title={label}>
        <Volume2 size={11} strokeWidth={2} aria-hidden="true" />
      </span>
    </div>
  );
}
