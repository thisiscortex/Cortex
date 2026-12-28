'use client';

import { useEffect, useState } from 'react';
import { PhoneOutgoing } from 'lucide-react';
import { useTranslations } from 'next-intl';
import OutboundCallRecording from './OutboundCallRecording';
import type { OutboundCallHistoryItem } from '@/lib/local-concierge/outbound-history';

const OUTCOME_KEY = {
  confirmed: 'outboundConfirmed',
  in_progress: 'outboundInProgress',
  unfinished: 'outboundUnfinished',
} as const;

export default function OutboundCallHistory() {
  const t = useTranslations('localConcierge');
  const [calls, setCalls] = useState<readonly OutboundCallHistoryItem[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void fetch('/api/local-concierge/outbound/history', {
      headers: { 'x-cortex-local-concierge-ui': '1' }, cache: 'no-store', signal: controller.signal,
    }).then(async (response) => {
      if (!response.ok) throw new Error('history_unavailable');
      const body = await response.json() as { calls?: OutboundCallHistoryItem[] };
      setCalls(Array.isArray(body.calls) ? body.calls : []);
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, []);

  return (
    <>
      <span className="inbound-call-history-empty">{t('outboundHistoryTitle')}</span>
      {failed ? <span className="inbound-call-history-empty">{t('couldNotLoadSavedCalls')}</span>
        : calls === null ? <span className="inbound-call-history-empty">{t('loadingSavedCalls')}</span>
          : calls.length === 0 ? <span className="inbound-call-history-empty">{t('noSavedCallsYet')}</span>
            : calls.map((call) => (
              <div className="inbound-call-history-item" key={call.id}>
                <PhoneOutgoing size={13} aria-hidden="true" />
                <div className="inbound-call-history-copy">
                  <span title={call.summary ?? undefined}>{call.summary || t(OUTCOME_KEY[call.outcome])}</span>
                  <small>{new Date(call.startedAt).toLocaleString()} · {t(OUTCOME_KEY[call.outcome])}</small>
                </div>
                {call.recordingPath && (
                  <OutboundCallRecording id={call.id} path={call.recordingPath}
                    onDeleted={() => setCalls((current) => current?.map((item) =>
                      item.id === call.id ? { ...item, recordingPath: null } : item) ?? null)} />
                )}
              </div>
            ))}
      <span className="inbound-call-history-empty">{t('inboundHistoryTitle')}</span>
    </>
  );
}
