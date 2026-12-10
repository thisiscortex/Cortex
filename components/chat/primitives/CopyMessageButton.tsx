'use client';

import { useContext, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Check, Copy } from 'lucide-react';
import { writeClipboard } from '@/lib/clipboard';
import { WebArtifactContext } from '../../web-artifacts/WebArtifactContext';

const COPIED_RESET_MS = 1_500;

export function CopyMessageButton({ text }: { readonly text: string }) {
  const t = useTranslations('common');
  const webRuntime = useContext(WebArtifactContext);
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
  }, []);

  const copy = async () => {
    try {
      const plainText = webRuntime?.owner.startsWith('chatgpt:')
        ? webRuntime.inlineWidgets?.reduce((value, widget) => value.split(widget.marker).join(''), text) ?? text
        : text;
      await writeClipboard(plainText);
    } catch {
      return;
    }
    setCopied(true);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setCopied(false), COPIED_RESET_MS);
  };

  const label = copied ? t('copied') : t('copy');
  const Icon = copied ? Check : Copy;
  return (
    <button
      type="button"
      className="msg-export-btn"
      onClick={() => void copy()}
      aria-label={label}
      title={label}
    >
      <Icon size={15} strokeWidth={2.2} aria-hidden="true" />
    </button>
  );
}
