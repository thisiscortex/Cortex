'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';

const HEADERS = { 'x-cortex-local-concierge-ui': '1' };

/** Play, reveal or delete one recorded call. */
export default function OutboundCallRecording({ id, path, onDeleted }: {
  id: string; path: string; onDeleted: () => void;
}) {
  const t = useTranslations('localConcierge');
  const [source, setSource] = useState<string | null>(null);
  const url = `/api/local-concierge/outbound/recording?id=${encodeURIComponent(id)}`;

  useEffect(() => () => { if (source) URL.revokeObjectURL(source); }, [source]);

  const play = async () => {
    const response = await fetch(url, { headers: HEADERS, cache: 'no-store' }).catch(() => null);
    if (response?.ok) setSource(URL.createObjectURL(await response.blob()));
  };

  const remove = async () => {
    if (!window.confirm(t('recordingDeleteConfirm'))) return;
    const response = await fetch(url, { method: 'DELETE', headers: HEADERS }).catch(() => null);
    if (response?.ok) onDeleted();
  };

  return (
    <div className="inbound-call-history-actions outbound-call-recording">
      {source && <audio src={source} controls autoPlay />}
      {source
        ? <button type="button" onClick={() => setSource(null)}>{t('recordingHide')}</button>
        : <button type="button" onClick={() => void play()}>{t('recordingPlay')}</button>}
      <button type="button" disabled={!window.claudeSessions?.showItemInFolder}
        onClick={() => void window.claudeSessions?.showItemInFolder?.(path)}>{t('btnShow')}</button>
      <button type="button" onClick={() => void remove()}>{t('recordingDelete')}</button>
    </div>
  );
}
