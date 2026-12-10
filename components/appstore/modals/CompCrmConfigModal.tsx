'use client';

import { useCallback, useEffect, useState } from 'react';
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
      if (!response.ok) throw new Error(data.error || 'Could not load CRM configuration.');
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
      setError(cause instanceof Error ? cause.message : 'Could not load CRM configuration.');
    } finally { setBusy(null); }
  }, [capturedValues]);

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
    if (!response.ok) throw new Error(data.error || 'Could not save CRM configuration.');
    setConfig(data.config);
    setDraft((previous) => ({ ...previous, googleClientSecret: '', microsoftClientSecret: '' }));
    return data as { config: CompCrmConfigView; restartRequired?: boolean };
  };

  const testSavedModel = async () => {
    const response = await fetch('/api/appstore/crm-config', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'test-model' }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'CRM model test failed.');
    setConfig(data.config);
    return data as { config: CompCrmConfigView; modelTest: { provider: string; model: string } };
  };

  const save = async (restart = false) => {
    setBusy(restart ? 'restart' : 'save'); setError(null); setNotice(null);
    try {
      const data = await persistDraft();
      setNotice(data.restartRequired
        ? 'CRM configuration saved. Restart the runtime to apply it; secrets remain stored owner-only.'
        : 'CRM configuration saved. Secrets remain stored owner-only.');
      if (restart) {
        const restarted = await fetch('/api/appstore/crm-config', {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'restart' }),
        });
        const payload = await restarted.json().catch(() => ({}));
        if (!restarted.ok) throw new Error(payload.error || 'CRM restart failed.');
        setNotice('CRM configuration saved and runtime restarted.');
      }
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not save CRM configuration.'); }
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
      if (!response.ok) throw new Error(data.error || 'Could not clear OAuth secret.');
      setConfig(data.config);
      setDraft((previous) => ({ ...previous, [`${kind.toLowerCase()}ClientSecret`]: '' }));
      setNotice(`${kind} OAuth secret cleared.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not clear OAuth secret.'); }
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
      if (!startSetup) throw new Error('CRM OAuth setup requires the Cortex desktop app.');
      await startSetup({
        provider,
        apiPort: Number(draft.apiPort),
        mode,
        confirmed: mode === 'auto-create',
      });
      setNotice('Complete the provider steps in the Cortex CRM setup window. Captured values will return here for review before Save.');
      if (mode === 'auto-create') setOauthSetupReview(null);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not capture CRM OAuth values.'); }
    finally { setBusy(null); }
  };

  const testModel = async () => {
    setBusy('test-model'); setError(null); setNotice(null);
    try {
      const data = await testSavedModel();
      setNotice(`CRM model test passed with ${data.modelTest.provider} · ${data.modelTest.model}.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'CRM model test failed.'); }
    finally { setBusy(null); }
  };

  const saveTestAndOpen = async () => {
    setBusy('open'); setError(null); setNotice(null);
    try {
      if (!draft.model) {
        throw new Error('Choose a live Cortex model before opening CRM.');
      }
      if (!acceptDisclosure && !config?.disclosureAcceptedAt) {
        throw new Error('Review and accept the CRM provider disclosure before opening CRM.');
      }
      const saved = await persistDraft();
      let ready = saved.config;
      if (!ready.oauthReady) {
        throw new Error('Enter ALLOWED_SIGN_IN and save either the Google or Microsoft OAuth credential pair before opening CRM.');
      }
      if (!ready.modelConfigured) throw new Error('Choose a live Cortex model before opening CRM.');
      if (!ready.disclosureAcceptedAt) {
        throw new Error('Review and accept the CRM provider disclosure before opening CRM.');
      }
      if (!ready.modelTestReady) ready = (await testSavedModel()).config;
      if (!ready.modelReady) throw new Error('The saved Cortex model is not ready for CRM.');
      const openNativeWindow = window.claudeSessions?.crm?.open;
      if (!openNativeWindow) throw new Error('Comp AI CRM requires the Cortex desktop app.');
      const desktopStatus = await openNativeWindow();
      if (!desktopStatus.open) throw new Error('Could not open the Comp AI CRM desktop window.');
      setNotice('CRM configuration saved, model verified, and opened in its desktop window.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not open Comp AI CRM.');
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
      if (!response.ok) throw new Error(data.error || 'Could not start CRM purge.');
      await onChanged();
      onClose();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not purge CRM data.'); }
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
      <div className="webhook-modal callbot-config-modal" onClick={(event) => event.stopPropagation()} role="dialog" aria-modal="true" aria-label="Configure Comp AI CRM">
        <div className="webhook-modal-head">
          <div><div className="webhook-modal-title">Configure</div><div className="webhook-modal-subtitle">Comp AI CRM · managed locally by Cortex</div></div>
          <button className="webhook-modal-close" onClick={onClose} type="button" aria-label="Close"><X size={15} /></button>
        </div>
        <div className="callbot-config-body">
          {busy === 'load' || !config ? <div className="appstore-loading">Loading CRM configuration…</div> : (
            <>
              <div className="callbot-config-group">
                <div className="callbot-config-group-head"><strong>Sign-in and OAuth</strong><span>{config.oauthReady ? 'Ready' : 'Configuration required'}</span></div>
                <p className="callbot-config-help">The Cortex CRM setup window can create the provider app, fill the exact callback and capture the credential pair. It uses the documented provider-safe audience default and pauses instead of guessing organization or tenant ownership. Captured values stay in this draft until you review and save them; ALLOWED_SIGN_IN is filled only when exactly one signed-in email is visible.</p>
                {field('ALLOWED_SIGN_IN', 'allowedSignIn', 'text', 'you@company.com,you@gmail.com')}
                <div className="callbot-config-group-head"><span>Google · callback <span className="callbot-config-mono">http://localhost:{draft.apiPort || '4401'}/api/auth/callback/google</span></span><button className="appstore-btn ghost" type="button" disabled={busy !== null} onClick={() => setOauthSetupReview('google')}><Download size={13} />Set up automatically</button></div>
                {oauthSetupReview === 'google' && <div className="callbot-config-help" role="note">
                  <strong>Review Google changes</strong><br />Cortex will create or use the project and Web client named “Cortex Comp AI CRM”, enable only Gmail API and Google Calendar API, and set the callback shown above. It prefers an enabled Internal audience and otherwise uses enabled External testing; it still pauses for organization or folder ownership choices.
                  <div className="callbot-config-group-head"><button className="appstore-btn ghost" type="button" disabled={busy !== null} onClick={() => setOauthSetupReview(null)}>Cancel</button><button className="appstore-btn install" type="button" disabled={busy !== null} onClick={() => void captureOauth('google', 'auto-create')}>{busy === 'capture-google' ? 'Starting…' : 'Create and capture'}</button></div>
                </div>}
                <button className="appstore-btn ghost" type="button" disabled={busy !== null} onClick={() => void captureOauth('google', 'capture-existing')}>Capture an existing Google client</button>
                {field('Google client ID', 'googleClientId')}
                {field('Google client secret', 'googleClientSecret', 'password', config.googleClientSecret.configured ? `Saved · ends in ${config.googleClientSecret.suffix}` : '')}
                {config.googleClientSecret.configured && <button className="appstore-btn ghost" type="button" onClick={() => void clearSecret('Google')}>Clear Google secret</button>}
                <div className="callbot-config-group-head"><span>Microsoft · callback <span className="callbot-config-mono">http://localhost:{draft.apiPort || '4401'}/api/auth/callback/microsoft</span></span><button className="appstore-btn ghost" type="button" disabled={busy !== null} onClick={() => setOauthSetupReview('microsoft')}><Download size={13} />Set up automatically</button></div>
                {oauthSetupReview === 'microsoft' && <div className="callbot-config-help" role="note">
                  <strong>Review Microsoft changes</strong><br />Cortex will create or reuse the single-tenant app “Cortex Comp AI CRM”, set the Web callback shown above and create one new six-month client secret without deleting existing secrets. CRM requests delegated Mail.Read when you sign in; Cortex will not grant admin consent or bypass tenant policy.
                  <div className="callbot-config-group-head"><button className="appstore-btn ghost" type="button" disabled={busy !== null} onClick={() => setOauthSetupReview(null)}>Cancel</button><button className="appstore-btn install" type="button" disabled={busy !== null} onClick={() => void captureOauth('microsoft', 'auto-create')}>{busy === 'capture-microsoft' ? 'Starting…' : 'Register and capture'}</button></div>
                </div>}
                <button className="appstore-btn ghost" type="button" disabled={busy !== null} onClick={() => void captureOauth('microsoft', 'capture-existing')}>Capture an existing Microsoft app</button>
                {field('Microsoft client ID', 'microsoftClientId')}
                {field('Microsoft client secret', 'microsoftClientSecret', 'password', config.microsoftClientSecret.configured ? `Saved · ends in ${config.microsoftClientSecret.suffix}` : '')}
                {config.microsoftClientSecret.configured && <button className="appstore-btn ghost" type="button" onClick={() => void clearSecret('Microsoft')}>Clear Microsoft secret</button>}
                {field('Microsoft tenant', 'microsoftTenantId')}
              </div>
              <div className="callbot-config-group">
                <div className="callbot-config-group-head"><strong>Agent model</strong><span>Managed by Cortex</span></div>
                <label className="callbot-config-field"><span className="control-label">Provider</span><select value={draft.provider} onChange={(event) => { setDraft((previous) => ({ ...previous, provider: event.target.value, model: '' })); void load(event.target.value); }}><option value="claude">Claude</option><option value="codex">Codex</option><option value="grok">Grok</option></select></label>
                <label className="callbot-config-field"><span className="control-label">Live model</span><select value={draft.model} onChange={(event) => setDraft((previous) => {
                  const selected = models.find((model) => model.value === event.target.value);
                  const levels = selected?.reasoningLevels || [];
                  return { ...previous, model: event.target.value, reasoning: levels.includes(previous.reasoning) ? previous.reasoning : (levels[0] || previous.reasoning) };
                })}><option value="">Select a live provider model</option>{models.map((model) => <option key={model.value} value={model.value}>{model.label}</option>)}</select></label>
                <label className="callbot-config-field"><span className="control-label">Reasoning</span><select value={draft.reasoning} onChange={(event) => setDraft((previous) => ({ ...previous, reasoning: event.target.value }))}>{reasoningOptions.map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
                <div className="callbot-config-group-head"><span>{config.modelTestReady && config.modelTestedAt ? `Tested ${new Date(config.modelTestedAt).toLocaleString()}` : 'Saved model must pass a live test'}</span><button className="appstore-btn ghost" type="button" disabled={busy !== null || !config.modelConfigured || draft.provider !== config.provider || draft.model !== config.model || draft.reasoning !== config.reasoning} onClick={() => void testModel()}>{busy === 'test-model' ? 'Testing…' : 'Test saved model'}</button></div>
                <label className="callbot-config-field"><span className="control-label"><input type="checkbox" checked={acceptDisclosure} disabled={!!config.disclosureAcceptedAt} onChange={(event) => setAcceptDisclosure(event.target.checked)} /> I understand CRM content may be sent to the selected provider through Cortex.</span></label>
              </div>
              <div className="callbot-config-group">
                <div className="callbot-config-group-head"><strong>Advanced ports</strong><span>Loopback only</span></div>
                {field('Web', 'appPort', 'number')}{field('API / OAuth callback', 'apiPort', 'number')}{field('Eve agent', 'agentPort', 'number')}{field('Postgres', 'postgresPort', 'number')}
              </div>
              <div className="callbot-config-group">
                <div className="callbot-config-group-head"><strong>Purge data</strong><span>Permanent</span></div>
                <p className="callbot-config-help">Deactivate preserves source, secrets, and the Cortex-managed database. Purge removes the complete managed CRM root.</p>
                <input value={purgeConfirmation} onChange={(event) => setPurgeConfirmation(event.target.value)} placeholder="PURGE COMP AI CRM DATA" />
                <button className="appstore-btn ghost" type="button" disabled={busy !== null || purgeConfirmation !== 'PURGE COMP AI CRM DATA'} onClick={() => void purge()}>Purge CRM data</button>
              </div>
            </>
          )}
        </div>
        <div className="callbot-config-footer">
          {error && (
            <div className="postiz-config-sticky-error" role="alert" aria-live="assertive">
              <FixableErrorBlock
                message={error}
                context={{ message: error, operation: 'Configure Comp AI CRM' }}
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
            <button className="appstore-btn ghost" type="button" onClick={() => void saveTestAndOpen()} disabled={busy !== null}>{busy === 'open' ? 'Opening…' : busy === 'load' ? 'Loading models…' : 'Save, test & open'}</button>
            <button className="appstore-btn ghost" type="button" onClick={() => void save(true)} disabled={busy !== null}>Save & restart</button>
            <button className="appstore-btn install" type="button" onClick={() => void save(false)} disabled={busy !== null}>{busy === 'save' ? 'Saving…' : 'Save'}</button>
          </div>
        </div>
      </div>
    </AppOverlay>
  );
}
