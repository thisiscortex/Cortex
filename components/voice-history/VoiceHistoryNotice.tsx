'use client';
import { useLocale } from 'next-intl';
export function VoiceHistoryNotice({ message, retry }: { message: string | null; retry?: () => void }) {
  const locale = useLocale();
  if (!message) return null;
  return <div className="transcript-warning" role="status"><span>{message}</span>{retry && <button type="button" onClick={retry}>{locale === 'fr' ? 'Réessayer' : 'Retry'}</button>}</div>;
}
