'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, Copy, X } from 'lucide-react';
import type { ChatMarkdownWriteText } from './slots';
import { defaultWriteText } from './slots';
import styles from './markdown.module.css';

const STATUS_ICON = { idle: Copy, copied: Check, failed: X } as const;

export interface MarkdownCopyButtonProps {
  text: string | (() => string);
  label: string;
  copiedLabel?: string;
  failedLabel?: string;
  writeText?: ChatMarkdownWriteText;
  icon?: boolean;
}

export default function MarkdownCopyButton({ text, label, copiedLabel = 'Copied', failedLabel = 'Copy failed', writeText = defaultWriteText, icon = false }: MarkdownCopyButtonProps) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  async function copy() {
    try {
      await writeText(typeof text === 'function' ? text() : text);
      setStatus('copied');
    } catch { setStatus('failed'); }
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setStatus('idle'), 1500);
  }
  const statusLabel = status === 'copied' ? copiedLabel : failedLabel;
  if (icon) {
    const Icon = STATUS_ICON[status];
    return <button type="button" className={styles.iconButton} onClick={() => void copy()} aria-label={label} title={status === 'idle' ? label : statusLabel}>
      <Icon size={15} strokeWidth={2} aria-hidden="true" />
      {status === 'idle' ? null : <span role="status" className={styles.srOnly}>{statusLabel}</span>}
    </button>;
  }
  return <button type="button" onClick={() => void copy()} aria-label={label}>
    {status === 'idle' ? label : <span role="status">{statusLabel}</span>}
  </button>;
}
