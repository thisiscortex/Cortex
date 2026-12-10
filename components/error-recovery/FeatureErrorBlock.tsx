'use client';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import FixableErrorBlock from '../FixableErrorBlock';
import { featureReference, type FeatureReference } from '@/lib/self-debug/feature-client';
import { normalizeFeatureIncident, sameFeatureTarget, type FeatureIncident, type FeatureTarget } from '@/lib/self-debug/features';

interface Props { message: string; target: FeatureTarget; operation: string; recoveryContent?: ReactNode;
  logLabel?: string; onOpenLog?: () => void; compact?: boolean; reference?: FeatureReference | null;
  onRetry?: () => void; onSelfFix?: (signal: AbortSignal) => Promise<string | void>; }

export default function FeatureErrorBlock({ message, target, operation, reference: explicitReference, ...presentation }: Props) {
  const [incident, setIncident] = useState<FeatureIncident | null>(null);
  const [captureFailed, setCaptureFailed] = useState(false);
  const t = useTranslations('errorRecovery');
  const feature = target.feature;
  const scope = target.feature === 'app-install' ? target.appId : target.feature === 'browser-use' ? 'browser' : target.operationId;
  // Freeze the target when this error is presented, before browser polling
  // changes the active page. Browser error events remount this panel by sequence.
  const targetKey = useMemo(() => JSON.stringify(explicitReference?.target ?? target), [feature, scope, message, explicitReference]);
  useEffect(() => {
    const controller = new AbortController(); setIncident(null); setCaptureFailed(false);
    const reference = explicitReference === undefined ? featureReference(feature, scope) : explicitReference;
    const selected = reference?.target ?? JSON.parse(targetKey) as FeatureTarget;
    const query = new URLSearchParams({ feature });
    if (selected.feature === 'app-install') query.set('appId', selected.appId);
    else if (selected.feature === 'browser-use') { query.set('pageId', selected.pageId); if (selected.epoch !== null) query.set('epoch', String(selected.epoch)); }
    else if (selected.feature === 'session-operation') { query.set('operationId', selected.operationId); query.set('provider', selected.provider);
      query.set('slug', selected.slug); query.set('sessionId', selected.sessionId); }
    else if (selected.feature === 'cli-update') { query.set('operationId', selected.operationId); query.set('provider', selected.provider); }
    else if (selected.feature === 'mcp-operation') { query.set('operationId', selected.operationId); query.set('provider', selected.provider); }
    else { query.set('operationId', selected.operationId); }
    if (reference) query.set('incidentId', reference.incidentId);
    const capture = () => fetch(`/api/error-fix/incident?${query}`, { headers: { 'x-cortex-meta-model-api': '1' }, signal: controller.signal });
    void capture().then(async response => {
      // A restart/expiry loses evidence. Capture an explicitly unknown snapshot,
      // never attach a different operation as if it were the failed one.
      if (response.status === 409 && reference) { query.delete('incidentId'); response = await capture(); }
      if (!response.ok) throw new Error('capture_unavailable');
      return response.json();
    }).then(value => {
      if (!controller.signal.aborted) {
        const normalized = normalizeFeatureIncident(value?.incident);
        const captured = normalized && sameFeatureTarget(normalized.target, selected) ? normalized : null;
        setIncident(captured); setCaptureFailed(!captured);
      }
    }).catch(() => { if (!controller.signal.aborted) setCaptureFailed(true); });
    return () => controller.abort();
  }, [feature, scope, targetKey, message, explicitReference]);
  return <FixableErrorBlock {...presentation} message={message} context={{ message, operation }} diagnosticIncident={incident} diagnosticOnly
    recoveryContent={<>{captureFailed && <div className="fixable-error-failure" role="status">{t('contextUnavailable')}</div>}{presentation.recoveryContent}</>} />;
}
