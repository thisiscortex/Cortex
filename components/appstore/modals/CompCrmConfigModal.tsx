'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { AppOverlay } from '../../NativeViewOcclusion';
import FixableErrorBlock from '../../FixableErrorBlock';
import { COMP_CRM_PRODUCT_ID } from '@/lib/appstore';
import { resolveCompCrmInitialModelDraft } from '@/lib/comp-crm/model-defaults';
import { Check, Download, X } from 'lucide-react';
import type { Provider } from '../../session-workspace/types';

type CompCrmConfigView = {
  ports: { app: number; api: number; agent: number; postgres: number };
  allowedSignIn: string;
  googleClientId: string;
  googleClientSecret: { configured: boolean; suffix: string };
  microsoftClientId: string;
  microsoftClientSecret: { configured: boolean; suffix: string };
  microsoftTenantId: string;
  provider: 'claude' | 'codex' | 'grok';
  model: string;
  reasoning: string;
  contextWindowTokens: number;
  modelConfigured: boolean;
  modelTestedAt: string | null;
  modelTestReady: boolean;
  disclosureAcceptedAt: string | null;
  oauthReady: boolean;
  modelReady: boolean;
};

export default function CompCrmConfigModal({
  onClose,
  onChanged,
  capturedValues,
}: {
  onClose: () => void;
  onChanged: () => Promise<unknown> | void;
  capturedValues?: Record<string, string>;
}) {
  const t = useTranslations('appstore');
  const [config, setConfig] = useState<CompCrmConfigView | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [models, setModels] = useState<Array<{ value: string; label: string; contextWindow?: number; reasoningLevels?: string[]; defaultReasoning?: string }>>([]);
  const [busy, setBusy] = useState<string | null>('load');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [acceptDisclosure, setAcceptDisclosure] = useState(false);
  const [purgeConfirmation, setPurgeConfirmation] = useState('');
  const [oauthSetupReview, setOauthSetupReview] = useState<'google' | 'microsoft' | null>(null);

  const load = useCallback(async (provider?: string) => {
    setBusy('load');
    setError(null);
    try {
      const query = provider ? `?catalog=1&provider=${encodeURIComponent(provider)}` : '?catalog=1';
      const response = await fetch(`/api/appstore/crm-config${query}`, { cache: 'no-store' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || t('errCrmLoad'));
      const next = data.config as CompCrmConfigView;
      const nextModels = Array.isArray(data.modelCatalog?.models) ? data.modelCatalog.models : [];
      setModels(nextModels);
      if (provider) {
        setDraft((previous) => ({ ...previous, provider, model: '' }));
        return;
      }
      const initialModel = resolveCompCrmInitialModelDraft(next, nextModels);
      setConfig(next);
      setDraft({
        allowedSignIn: capturedValues?.ALLOWED_SIGN_IN || next.allowedSignIn,
        googleClientId: capturedValues?.GOOGLE_CLIENT_ID || next.googleClientId,
        googleClientSecret: capturedValues?.GOOGLE_CLIENT_SECRET || '',
        microsoftClientId: capturedValues?.MICROSOFT_CLIENT_ID || next.microsoftClientId,
        microsoftClientSecret: capturedValues?.MICROSOFT_CLIENT_SECRET || '',
        microsoftTenantId: capturedValues?.MICROSOFT_TENANT_ID || next.microsoftTenantId,
        provider: initialModel.provider,
        model: initialModel.model,
        reasoning: initialModel.reasoning,
        contextWindowTokens: String(next.contextWindowTokens),
        appPort: String(next.ports.app), apiPort: String(next.ports.api),
        agentPort: String(next.ports.agent), postgresPort: String(next.ports.postgres),
      });
      setAcceptDisclosure(!!next.disclosureAcceptedAt);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('errCrmLoad'));
    } finally { setBusy(null); }
  }, [capturedValues, t]);

  useEffect(() => { void load(); }, [load]);

  const persistDraft = async () => {
    const selected = models.find((model) => model.value === draft.model);
    const response = await fetch('/api/appstore/crm-config', {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        allowedSignIn: draft.allowedSignIn,
        googleClientId: draft.googleClientId,
        googleClientSecret: draft.googleClientSecret,
        microsoftClientId: draft.microsoftClientId,
        microsoftClientSecret: draft.microsoftClientSecret,
        microsoftTenantId: draft.microsoftTenantId,
        provider: draft.provider,
        model: draft.model,
        reasoning: draft.reasoning,
        contextWindowTokens: selected?.contextWindow || Number(draft.contextWindowTokens),
        ports: { app: Number(draft.appPort), api: Number(draft.apiPort), agent: Number(draft.agentPort), postgres: Number(draft.postgresPort) },
        acceptDisclosure,
      }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || t('errCrmSave'));
    setConfig(data.config);
    setDraft((previous) => ({ ...previous, googleClientSecret: '', microsoftClientSecret: '' }));
    return data as { config: CompCrmConfigView; restartRequired?: boolean };
  };

  const testSavedModel = async () => {
    const response = await fetch('/api/appstore/crm-config', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'test-model' }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || t('errCrmTest'));
    setConfig(data.config);
    return data as { config: CompCrmConfigView; modelTest: { provider: string; model: string } };
  };

  const save = async (restart = false) => {
    setBusy(restart ? 'restart' : 'save'); setError(null); setNotice(null);
    try {
      const data = await persistDraft();
      setNotice(data.restartRequired ? t('crmSavedRestart') : t('crmSaved'));
      if (restart) {
        const restarted = await fetch('/api/appstore/crm-config', {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'restart' }),
        });
        const payload = await restarted.json().catch(() => ({}));
        if (!restarted.ok) throw new Error(payload.error || t('errCrmRestart'));
        setNotice(t('crmSavedRestarted'));
      }
    } catch (cause) { setError(cause instanceof Error ? cause.message : t('errCrmSave')); }
    finally { setBusy(null); }
  };

  const clearSecret = async (kind: 'Google' | 'Microsoft') => {
    setBusy(`clear${kind}`); setError(null);
    try {
      const response = await fetch('/api/appstore/crm-config', {
        method: 'PUT', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ [`clear${kind}ClientSecret`]: true }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || t('errCrmClearSecret'));
      setConfig(data.config);
      setDraft((previous) => ({ ...previous, [`${kind.toLowerCase()}ClientSecret`]: '' }));
      setNotice(t('crmSecretCleared', { kind }));
    } catch (cause) { setError(cause instanceof Error ? cause.message : t('errCrmClearSecret')); }
    finally { setBusy(null); }
  };

  const applyCapturedOauthValues = (values: Record<string, unknown>) => {
    setDraft((previous) => ({
      ...previous,
      ...(typeof values.ALLOWED_SIGN_IN === 'string' ? { allowedSignIn: values.ALLOWED_SIGN_IN } : {}),
      ...(typeof values.GOOGLE_CLIENT_ID === 'string' ? { googleClientId: values.GOOGLE_CLIENT_ID } : {}),
      ...(typeof values.GOOGLE_CLIENT_SECRET === 'string' ? { googleClientSecret: values.GOOGLE_CLIENT_SECRET } : {}),
      ...(typeof values.MICROSOFT_CLIENT_ID === 'string' ? { microsoftClientId: values.MICROSOFT_CLIENT_ID } : {}),
      ...(typeof values.MICROSOFT_CLIENT_SECRET === 'string' ? { microsoftClientSecret: values.MICROSOFT_CLIENT_SECRET } : {}),
      ...(typeof values.MICROSOFT_TENANT_ID === 'string' ? { microsoftTenantId: values.MICROSOFT_TENANT_ID } : {}),
    }));
  };

  const captureOauth = async (provider: 'google' | 'microsoft', mode: 'auto-create' | 'capture-existing') => {
    setBusy(`capture-${provider}`); setError(null); setNotice(null);
    try {
      const startSetup = window.claudeSessions?.crm?.startOauthSetup;
      if (!startSetup) throw new Error(t('errCrmDesktopSetup'));
      await startSetup({
        provider,
        apiPort: Number(draft.apiPort),
        mode,
        confirmed: mode === 'auto-create',
      });
      setNotice(t('crmCaptureNotice'));
      if (mode === 'auto-create') setOauthSetupReview(null);
    } catch (cause) { setError(cause instanceof Error ? cause.message : t('errCrmCapture')); }
    finally { setBusy(null); }
  };

  const testModel = async () => {
    setBusy('test-model'); setError(null); setNotice(null);
    try {
      const data = await testSavedModel();
      setNotice(t('crmTestPassed', { provider: data.modelTest.provider, model: data.modelTest.model }));
    } catch (cause) { setError(cause instanceof Error ? cause.message : t('errCrmTest')); }
    finally { setBusy(null); }
  };

  const saveTestAndOpen = async () => {
    setBusy('open'); setError(null); setNotice(null);
    try {
      if (!draft.model) {
        throw new Error(t('errCrmChooseModel'));
      }
      if (!acceptDisclosure && !config?.disclosureAcceptedAt) {
        throw new Error(t('errCrmDisclosure'));
      }
      const saved = await persistDraft();
      let ready = saved.config;
      if (!ready.oauthReady) {
        throw new Error(t('errCrmOauthPair'));
      }
      if (!ready.modelConfigured) throw new Error(t('errCrmChooseModel'));
      if (!ready.disclosureAcceptedAt) {
        throw new Error(t('errCrmDisclosure'));
      }
      if (!ready.modelTestReady) ready = (await testSavedModel()).config;
      if (!ready.modelReady) throw new Error(t('errCrmModelNotReady'));
      const openNativeWindow = window.claudeSessions?.crm?.open;
      if (!openNativeWindow) throw new Error(t('errCrmDesktopOpen'));
      const desktopStatus = await openNativeWindow();
      if (!desktopStatus.open) throw new Error(t('errCrmOpenWindow'));
      setNotice(t('crmOpenedDesktop'));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('errCrmOpen'));
    } finally { setBusy(null); }
  };

  const purge = async () => {
    setBusy('purge'); setError(null);
    try {
      const response = await fetch('/api/appstore/install', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ productId: COMP_CRM_PRODUCT_ID, action: 'purge', confirmation: purgeConfirmation }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || t('errCrmPurgeStart'));
      await onChanged();
      onClose();
    } catch (cause) { setError(cause instanceof Error ? cause.message : t('errCrmPurge')); }
    finally { setBusy(null); }
  };

  const field = (label: string, key: string, type = 'text', placeholder?: string) => (
    <label className="callbot-config-field">
      <span className="control-label">{label}</span>
      <input type={type} value={draft[key] || ''} placeholder={placeholder} autoComplete="off"
        onChange={(event) => setDraft((previous) => ({ ...previous, [key]: event.target.value }))} />
    </label>
  );
  const reasoningOptions = models.find((model) => model.value === draft.model)?.reasoningLevels
    || ['none', 'low', 'medium', 'high', 'xhigh', 'max'];

  return (
    <AppOverlay className="webhook-modal-overlay" onClick={onClose} role="presentation">
      <div className="webhook-modal callbot-config-modal" onClick={(event) => event.stopPropagation()} role="dialog" aria-modal="true" aria-label={t('crmConfigureAria')}>
        <div className="webhook-modal-head">
          <div><div className="webhook-modal-title">{t('crmConfigureTitle')}</div><div className="webhook-modal-subtitle">{t('crmConfigureSub')}</div></div>
          <button className="webhook-modal-close" onClick={onClose} type="button" aria-label={t('crmCloseAria')}><X size={15} /></button>
        </div>
        <div className="callbot-config-body">
          {busy === 'load' || !config ? <div className="appstore-loading">{t('crmLoading')}</div> : (
            <>
              <div className="callbot-config-group">
                <div className="callbot-config-group-head"><strong>{t('crmSignInHead')}</strong><span>{config.oauthReady ? t('crmReady') : t('crmConfigRequired')}</span></div>
                <p className="callbot-config-help">{t('crmOauthHelp')}</p>
                {field('ALLOWED_SIGN_IN', 'allowedSignIn', 'text', 'you@company.com,you@gmail.com')}
                <div className="callbot-config-group-head"><span>Google · callback <span className="callbot-config-mono">http://localhost:{draft.apiPort || '4401'}/api/auth/callback/google</span></span><button className="appstore-btn ghost" type="button" disabled={busy !== null} onClick={() => setOauthSetupReview('google')}><Download size={13} />{t('crmSetupAuto')}</button></div>
                {oauthSetupReview === 'google' && <div className="callbot-config-help" role="note">
                  <strong>{t('crmReviewGoogle')}</strong><br />{t('crmReviewGoogleBody')}
                  <div className="callbot-config-group-head"><button className="appstore-btn ghost" type="button" disabled={busy !== null} onClick={() => setOauthSetupReview(null)}>{t('crmCancel')}</button><button className="appstore-btn install" type="button" disabled={busy !== null} onClick={() => void captureOauth('google', 'auto-create')}>{busy === 'capture-google' ? t('starting') : t('crmCreateCapture')}</button></div>
                </div>}
                <button className="appstore-btn ghost" type="button" disabled={busy !== null} onClick={() => void captureOauth('google', 'capture-existing')}>{t('crmCaptureGoogle')}</button>
                {field(t('crmGoogleId'), 'googleClientId')}
                {field(t('crmGoogleSecret'), 'googleClientSecret', 'password', config.googleClientSecret.configured ? t('crmSavedEndsIn', { suffix: config.googleClientSecret.suffix }) : '')}
                {config.googleClientSecret.configured && <button className="appstore-btn ghost" type="button" onClick={() => void clearSecret('Google')}>{t('crmClearGoogle')}</button>}
                <div className="callbot-config-group-head"><span>Microsoft · callback <span className="callbot-config-mono">http://localhost:{draft.apiPort || '4401'}/api/auth/callback/microsoft</span></span><button className="appstore-btn ghost" type="button" disabled={busy !== null} onClick={() => setOauthSetupReview('microsoft')}><Download size={13} />{t('crmSetupAuto')}</button></div>
                {oauthSetupReview === 'microsoft' && <div className="callbot-config-help" role="note">
                  <strong>{t('crmReviewMs')}</strong><br />{t('crmReviewMsBody')}
                  <div className="callbot-config-group-head"><button className="appstore-btn ghost" type="button" disabled={busy !== null} onClick={() => setOauthSetupReview(null)}>{t('crmCancel')}</button><button className="appstore-btn install" type="button" disabled={busy !== null} onClick={() => void captureOauth('microsoft', 'auto-create')}>{busy === 'capture-microsoft' ? t('starting') : t('crmRegisterCapture')}</button></div>
                </div>}
                <button className="appstore-btn ghost" type="button" disabled={busy !== null} onClick={() => void captureOauth('microsoft', 'capture-existing')}>{t('crmCaptureMs')}</button>
                {field(t('crmMsId'), 'microsoftClientId')}
                {field(t('crmMsSecret'), 'microsoftClientSecret', 'password', config.microsoftClientSecret.configured ? t('crmSavedEndsIn', { suffix: config.microsoftClientSecret.suffix }) : '')}
                {config.microsoftClientSecret.configured && <button className="appstore-btn ghost" type="button" onClick={() => void clearSecret('Microsoft')}>{t('crmClearMs')}</button>}
                {field(t('crmMsTenant'), 'microsoftTenantId')}
              </div>
              <div className="callbot-config-group">
                <div className="callbot-config-group-head"><strong>{t('crmAgentModel')}</strong><span>{t('crmManagedBy')}</span></div>
                <label className="callbot-config-field"><span className="control-label">{t('crmProvider')}</span><select value={draft.provider} onChange={(event) => { setDraft((previous) => ({ ...previous, provider: event.target.value, model: '' })); void load(event.target.value); }}><option value="claude">Claude</option><option value="codex">Codex</option><option value="grok">Grok</option></select></label>
                <label className="callbot-config-field"><span className="control-label">{t('crmLiveModel')}</span><select value={draft.model} onChange={(event) => setDraft((previous) => {
                  const selected = models.find((model) => model.value === event.target.value);
                  const levels = selected?.reasoningLevels || [];
                  return { ...previous, model: event.target.value, reasoning: levels.includes(previous.reasoning) ? previous.reasoning : (levels[0] || previous.reasoning) };
                })}><option value="">{t('crmSelectModel')}</option>{models.map((model) => <option key={model.value} value={model.value}>{model.label}</option>)}</select></label>
                <label className="callbot-config-field"><span className="control-label">{t('crmReasoning')}</span><select value={draft.reasoning} onChange={(event) => setDraft((previous) => ({ ...previous, reasoning: event.target.value }))}>{reasoningOptions.map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
                <div className="callbot-config-group-head"><span>{config.modelTestReady && config.modelTestedAt ? t('crmTestedAt', { date: new Date(config.modelTestedAt).toLocaleString() }) : t('crmMustTest')}</span><button className="appstore-btn ghost" type="button" disabled={busy !== null || !config.modelConfigured || draft.provider !== config.provider || draft.model !== config.model || draft.reasoning !== config.reasoning} onClick={() => void testModel()}>{busy === 'test-model' ? t('crmTesting') : t('crmTestSaved')}</button></div>
                <label className="callbot-config-field"><span className="control-label"><input type="checkbox" checked={acceptDisclosure} disabled={!!config.disclosureAcceptedAt} onChange={(event) => setAcceptDisclosure(event.target.checked)} /> {t('crmDisclosureCheck')}</span></label>
              </div>
              <div className="callbot-config-group">
                <div className="callbot-config-group-head"><strong>{t('crmPortsHead')}</strong><span>{t('crmLoopback')}</span></div>
                {field('Web', 'appPort', 'number')}{field('API / OAuth callback', 'apiPort', 'number')}{field('Eve agent', 'agentPort', 'number')}{field('Postgres', 'postgresPort', 'number')}
              </div>
              <div className="callbot-config-group">
                <div className="callbot-config-group-head"><strong>{t('crmPurgeHead')}</strong><span>{t('crmPermanent')}</span></div>
                <p className="callbot-config-help">{t('crmPurgeHelp')}</p>
                <input value={purgeConfirmation} onChange={(event) => setPurgeConfirmation(event.target.value)} placeholder="PURGE COMP AI CRM DATA" />
                <button className="appstore-btn ghost" type="button" disabled={busy !== null || purgeConfirmation !== 'PURGE COMP AI CRM DATA'} onClick={() => void purge()}>{t('crmPurgeBtn')}</button>
              </div>
            </>
          )}
        </div>
        <div className="callbot-config-footer">
          {error && (
            <div className="postiz-config-sticky-error" role="alert" aria-live="assertive">
              <FixableErrorBlock
                message={error}
                context={{ message: error, operation: t('crmConfigureAria') }}
                compact
              />
            </div>
          )}
          {notice && !error && (
            <span className="appstore-status ok" role="status">
              <Check size={13} strokeWidth={2.6} />
              {notice}
            </span>
          )}
          <div className="webhook-modal-actions" style={{ gap: 8 }}>
            <button className="appstore-btn ghost" type="button" onClick={() => void saveTestAndOpen()} disabled={busy !== null}>{busy === 'open' ? t('crmOpening') : busy === 'load' ? t('crmLoadingModels') : t('crmSaveTestOpen')}</button>
            <button className="appstore-btn ghost" type="button" onClick={() => void save(true)} disabled={busy !== null}>{t('crmSaveRestart')}</button>
            <button className="appstore-btn install" type="button" onClick={() => void save(false)} disabled={busy !== null}>{busy === 'save' ? t('crmSaving') : t('crmSave')}</button>
          </div>
        </div>
      </div>
    </AppOverlay>
  );
}
