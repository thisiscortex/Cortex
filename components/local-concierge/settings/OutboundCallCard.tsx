'use client';

import { useEffect, useState } from 'react';
import { PhoneOff, PhoneOutgoing } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import styles from './call-assistant-settings.module.css';

const HEADERS = { 'x-cortex-local-concierge-ui': '1' };
const POLL_MS = 1500;
const ENDED = new Set(['confirmed', 'exhausted', 'stopped', 'failed', 'recovery_required', 'handoff_dispatched']);

interface ActiveCall {
  campaignId: string;
  owner: { provider: string; sessionId: string };
}

function campaignUrl(call: ActiveCall, suffix = ''): string {
  const query = new URLSearchParams(call.owner);
  return `/api/local-concierge/campaigns/${encodeURIComponent(call.campaignId)}${suffix}?${query}`;
}

async function post(url: string, body: unknown): Promise<Record<string, unknown>> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { ...HEADERS, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const value = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) throw new Error(typeof value.code === 'string' ? value.code : `HTTP ${response.status}`);
  return value;
}

export default function OutboundCallCard() {
  const t = useTranslations('callAssistantSettings');
  const locale = useLocale();
  const [number, setNumber] = useState('');
  const [purpose, setPurpose] = useState('');
  const [starting, setStarting] = useState(false);
  const [call, setCall] = useState<ActiveCall | null>(null);
  const [message, setMessage] = useState('');
  const dial = number.replace(/[\s().-]/g, '');
  const valid = /^\+[1-9]\d{7,14}$/.test(dial);

  useEffect(() => {
    if (!call) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const response = await fetch(campaignUrl(call), { headers: HEADERS, cache: 'no-store' });
        const body = await response.json() as {
          campaign?: { status: string; blockers?: { message: string }[] };
        };
        const status = body.campaign?.status;
        if (stopped) return;
        if (status && ENDED.has(status)) {
          setMessage(status === 'confirmed' || status === 'exhausted'
            ? t('outboundDone')
            : body.campaign?.blockers?.[0]?.message || t('outboundEnded'));
          setCall(null);
          return;
        }
      } catch { /* the next poll retries */ }
      if (!stopped) timer = setTimeout(() => void poll(), POLL_MS);
    };
    void poll();
    return () => { stopped = true; clearTimeout(timer); };
  }, [call, t]);

  const start = async () => {
    setStarting(true);
    setMessage('');
    try {
      const body = await post('/api/local-concierge/direct-call/start', { phoneNumber: dial, purpose, locale });
      setCall(body as unknown as ActiveCall);
    } catch (error) {
      setMessage(t('outboundFailed', { code: (error as Error).message }));
    } finally {
      setStarting(false);
    }
  };

  const hangUp = async () => {
    if (!call) return;
    try {
      await post(campaignUrl(call, '/stop'), {});
    } catch (error) {
      setMessage(t('outboundFailed', { code: (error as Error).message }));
    }
  };

  return (
    <div className={styles.card}>
      <div className={styles.title}><PhoneOutgoing size={16} aria-hidden="true" />{t('outboundTitle')}</div>
      <div className={styles.hint}>{t('outboundHint')}</div>
      <label className={styles.field}>
        {t('outboundNumber')}
        <input type="tel" value={number} placeholder={t('outboundNumberExample')}
          onChange={(event) => setNumber(event.target.value)} />
      </label>
      <label className={styles.field}>
        {t('outboundPurpose')}
        <textarea rows={5} value={purpose} maxLength={200} placeholder={t('outboundPurposeExample')}
          onChange={(event) => setPurpose(event.target.value)} />
      </label>
      {call ? (
        <button type="button" className={styles.action} onClick={() => void hangUp()}>
          <PhoneOff size={14} aria-hidden="true" /> {t('outboundHangUp')}
        </button>
      ) : (
        <button type="button" className={styles.action} disabled={!valid || starting} onClick={() => void start()}>
          <PhoneOutgoing size={14} aria-hidden="true" /> {t('outboundCall')}
        </button>
      )}
      {(call || message) && <div className={styles.hint} role="status">{call ? t('outboundCalling') : message}</div>}
    </div>
  );
}
