'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { AppOverlay } from '../../NativeViewOcclusion';
import FixableErrorBlock from '../../FixableErrorBlock';
import { POSTIZ_FIELD_GROUPS, PostizField } from '@/lib/postiz-config-fields';
import { Check, ChevronDown, Download, ExternalLink, Eye, EyeOff, X } from 'lucide-react';
import { DockerInstallButton, dockerIssue, type DockerIssue } from '../../session-workspace/DockerInstallButton';


type PostizConfigView = {
  port: number;
  mcpUrl: string;
  openUrl: string;
  installed: boolean;
  apiKey: { configured: boolean; storage: 'owner-only-local-file' };
};
type PostizSecretMeta = { set: boolean; suffix: string };
type PostizRedacted = string | PostizSecretMeta;

const POSTIZ_FIELD_GROUPS_BY_SETUP_PRIORITY = POSTIZ_FIELD_GROUPS
  .map((group, index) => ({
    group,
    index,
    priority: (group.capture === true ? 2 : 0) + (group.docsUrl ? 1 : 0),
  }))
  .sort((a, b) => b.priority - a.priority || a.index - b.index)
  .map(({ group }) => group);

export default function PostizConfigModal({
  onClose,
  onOpenInternalBrowser,
  capturedValues,
}: {
  onClose: () => void;
  onOpenInternalBrowser: (url: string) => Promise<void>;
  capturedValues?: Record<string, string>;
}) {
  const t = useTranslations('appstore');
  const [config, setConfig] = useState<PostizConfigView | null>(null);
  // Redacted provider credentials (from postiz.local.env) + editable drafts.
  const [providers, setProviders] = useState<Record<string, PostizRedacted>>({});
  const [pdraft, setPdraft] = useState<Record<string, string>>({});
  const [openSections, setOpenSections] = useState<Set<string>>(
    () => new Set(POSTIZ_FIELD_GROUPS.length ? [POSTIZ_FIELD_GROUPS[0].id] : []),
  );
  const [revealedSecrets, setRevealedSecrets] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<'save' | 'restart' | 'open' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [restarted, setRestarted] = useState(false);
  const [capturingGroup, setCapturingGroup] = useState<string | null>(null);
  const [captureMessage, setCaptureMessage] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [cRes, eRes] = await Promise.all([
        fetch('/api/appstore/postiz-config'),
        fetch('/api/appstore/postiz-env'),
      ]);
      const cData = await cRes.json().catch(() => ({}));
      if (!cRes.ok) throw new Error(cData.error || t('errPostizLoad'));
      setConfig(cData.config);
      const eData = await eRes.json().catch(() => ({}));
      const vals = (eData?.values || {}) as Record<string, PostizRedacted>;
      setProviders(vals);
      // Text fields prefill their current value; secrets start blank (masked).
      const draft: Record<string, string> = {};
      for (const group of POSTIZ_FIELD_GROUPS) {
        for (const field of group.fields) {
          const v = vals[field.key];
          draft[field.key] = field.type === 'text' && typeof v === 'string' ? v : '';
        }
      }
      for (const [key, value] of Object.entries(capturedValues || {})) {
        if (POSTIZ_FIELD_GROUPS.some((group) => group.fields.some((field) => field.key === key))) {
          draft[key] = value;
        }
      }
      setPdraft(draft);
      setRevealedSecrets({});
    } catch (e) {
      setError(e instanceof Error ? e.message : t('errPostizLoad'));
    } finally {
      setLoading(false);
    }
  }, [capturedValues, t]);

  useEffect(() => { void load(); }, [load]);

  const setField = (key: string, value: string) => {
    setPdraft((prev) => ({ ...prev, [key]: value }));
    setSavedAt(null);
    setRestarted(false);
  };

  const toggleSection = (id: string) =>
    setOpenSections((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });

  const toggleReveal = async (key: string) => {
    if (key in revealedSecrets) {
      const revealedVal = revealedSecrets[key];
      setRevealedSecrets((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      setPdraft((d) => (d[key] === revealedVal ? { ...d, [key]: '' } : d));
      return;
    }
    try {
      const res = await fetch(`/api/appstore/postiz-env?reveal=${encodeURIComponent(key)}`);
      if (!res.ok) return;
      const data = await res.json();
      const val = typeof data.value === 'string' ? data.value : '';
      setRevealedSecrets((prev) => ({ ...prev, [key]: val }));
      setPdraft((d) => ({ ...d, [key]: val }));
    } catch {
      /* best effort */
    }
  };

  const doSave = async () => {
    setBusy('save');
    setError(null);
    try {
      const eRes = await fetch('/api/appstore/postiz-env', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ values: pdraft }),
      });
      const eData = await eRes.json().catch(() => ({}));
      if (!eRes.ok) throw new Error(eData.error || t('errPostizSaveCreds'));

      setSavedAt(Date.now());
      setRestarted(false);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : t('errPostizSave'));
    } finally {
      setBusy(null);
    }
  };

  const doRestart = async () => {
    setBusy('restart');
    setError(null);
    try {
      const res = await fetch('/api/appstore/postiz-env', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'restart' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || t('errPostizRestart'));
      setRestarted(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('errPostizRestart'));
    } finally {
      setBusy(null);
    }
  };

  const doOpen = async () => {
    setBusy('open');
    setError(null);
    try {
      const res = await fetch('/api/appstore/postiz-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'start' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || typeof data.openUrl !== 'string') {
        throw new Error(data.error || t('errPostizStart'));
      }
      await onOpenInternalBrowser(data.openUrl);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('errPostizOpen'));
    } finally {
      setBusy(null);
    }
  };

  const captureProviderValues = async (groupId: string) => {
    setCapturingGroup(groupId);
    setError(null);
    setCaptureMessage((prev) => ({ ...prev, [groupId]: '' }));
    try {
      const res = await fetch('/api/internal-browser', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'capture-postiz-provider',
          provider: groupId,
          ...(['facebook', 'instagram'].includes(groupId) ? { appId: pdraft.FACEBOOK_APP_ID || '' } : {}),
          ...(groupId === 'youtube' ? { youtubeRedirectUrl: `${redirectBase}/integrations/social/youtube` } : {}),
          ...(groupId === 'whop' ? { whopRedirectUrl: `${redirectBase}/integrations/social/whop` } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) throw new Error(data.error || t('errPostizCapture'));
      if (data.status === 'open' && typeof data.openUrl === 'string') {
        setCaptureMessage((prev) => ({ ...prev, [groupId]: data.message || t('postizConsoleOpened') }));
        await onOpenInternalBrowser(data.openUrl);
        return;
      }
      const values = data.values && typeof data.values === 'object' ? data.values as Record<string, unknown> : {};
      for (const [key, value] of Object.entries(values)) {
        if (typeof value === 'string') setField(key, value);
      }
      setCaptureMessage((prev) => ({
        ...prev,
        [groupId]: typeof data.message === 'string' ? data.message : t('postizCaptureDone'),
      }));
    } catch (e) {
      setError(e instanceof Error ? e.message : t('errPostizCapture'));
    } finally {
      setCapturingGroup(null);
    }
  };

  const renderField = (field: PostizField) => {
    const value = pdraft[field.key] ?? '';
    const isSecret = field.type === 'secret';
    const meta = isSecret ? (providers[field.key] as PostizSecretMeta | undefined) : undefined;
    const isRevealed = field.key in revealedSecrets;
    return (
      <div className="callbot-config-field" key={field.key}>
        <span className="control-label">{field.labelKey ? t(field.labelKey) : field.label}</span>
        <div className="callbot-config-input-row">
          <input
            type={isSecret && !isRevealed ? 'password' : 'text'}
            className={isSecret && isRevealed ? 'callbot-config-mono' : undefined}
            value={value}
            placeholder={meta?.set ? t('postizSavedEndsIn', { suffix: meta.suffix }) : undefined}
            onChange={(e) => setField(field.key, e.target.value)}
            autoComplete="off"
            spellCheck={false}
          />
          {isSecret && meta?.set && (
            <button
              type="button"
              className="callbot-config-eye"
              onClick={() => toggleReveal(field.key)}
              aria-label={isRevealed ? t('postizHideValue') : t('postizShowValue')}
              title={isRevealed ? t('postizHideValue') : t('postizShowValue')}
            >
              {isRevealed ? <EyeOff size={14} strokeWidth={2.2} /> : <Eye size={14} strokeWidth={2.2} />}
            </button>
          )}
        </div>
        {field.help && <span className="callbot-config-help">{field.help}</span>}
      </div>
    );
  };

  const redirectBase = config?.openUrl || 'http://localhost:4300';

  return (
    <AppOverlay className="webhook-modal-overlay" onClick={onClose} role="presentation">
      <div
        className="webhook-modal callbot-config-modal"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={t('postizConfigureAria')}
      >
        <div className="webhook-modal-head">
          <div>
            <div className="webhook-modal-title">{t('configure')}</div>
            <div className="webhook-modal-subtitle">{t('postizSubtitle')}</div>
          </div>
          <button className="webhook-modal-close" onClick={onClose} type="button" aria-label={t('close')}>
            <X size={15} strokeWidth={2.4} aria-hidden="true" />
          </button>
        </div>

        <div className="callbot-config-body">
          {loading && !config ? (
            <div className="webhook-modal-loading">{t('loading')}</div>
          ) : (
            <>
              {/* Social provider credentials → written to postiz.local.env. */}
              <div className="callbot-config-help">
                {t('postizHelp')} {t('postizHelpRedirect')} <span className="callbot-config-mono">{redirectBase}/integrations/social/&lt;platform&gt;</span>.
              </div>
              {POSTIZ_FIELD_GROUPS_BY_SETUP_PRIORITY.map((group) => {
                const open = openSections.has(group.id);
                return (
                  <div className={`callbot-config-group${open ? ' open' : ''}`} key={group.id}>
                    <div className="postiz-config-group-headrow">
                      <div className="postiz-config-group-summary">
                        <button
                          type="button"
                          className="postiz-config-group-toggle"
                          aria-expanded={open}
                          aria-label={`${open ? t('postizCollapse') : t('postizExpand')} ${group.title}`}
                          onClick={() => toggleSection(group.id)}
                        >
                          <ChevronDown
                            size={14}
                            strokeWidth={2.4}
                            style={{ transform: open ? 'rotate(0deg)' : 'rotate(-90deg)' }}
                          />
                        </button>
                        <span className="callbot-config-group-titletext">
                          <span className="postiz-config-group-titleline">
                            <button
                              type="button"
                              className="postiz-config-group-titlebutton callbot-config-group-title"
                              aria-expanded={open}
                              onClick={() => toggleSection(group.id)}
                            >
                              {group.title}
                            </button>
                          </span>
                          {group.blurb && (
                            <button
                              type="button"
                              className="postiz-config-group-blurbbutton callbot-config-group-blurb"
                              aria-expanded={open}
                              onClick={() => toggleSection(group.id)}
                            >
                              {group.blurbKey ? t(group.blurbKey) : group.blurb}
                            </button>
                          )}
                        </span>
                      </div>
                      {(group.docsUrl || group.capture === true) && (
                        <div className="postiz-config-group-actions">
                          {group.docsUrl && (
                            <a
                              className="postiz-provider-docs-link"
                              href={group.docsUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              title={t('postizGuideTitle', { group: group.title })}
                              aria-label={t('postizGuideAria', { group: group.title })}
                            >
                              <ExternalLink size={12} strokeWidth={2.2} aria-hidden="true" />
                              {t('postizGuide')}
                            </a>
                          )}
                          {group.capture === true && (
                            <button
                              type="button"
                              className="postiz-capture-button"
                              disabled={busy !== null || capturingGroup !== null}
                              onClick={() => void captureProviderValues(group.id)}
                              title={t('postizCaptureTitle', { group: group.title })}
                            >
                              <Download size={13} strokeWidth={2.2} />
                              {capturingGroup === group.id ? t('postizGrabbing') : t('postizGrab')}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                    {open && (
                      <div className="callbot-config-group-fields">
                        {group.fields.length === 0 && (
                          <span className="postiz-capture-message">
                            {t('postizDirectChannel')}
                          </span>
                        )}
                        {group.fields.map(renderField)}
                        {captureMessage[group.id] && (
                          <span className="postiz-capture-message">{captureMessage[group.id]}</span>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}

            </>
          )}
        </div>

        {error || !loading || config ? (
          <div className="callbot-config-footer">
            {error && (
              <div className="postiz-config-sticky-error">
                {dockerIssue(error) ? (
                  <DockerInstallButton
                    issue={dockerIssue(error)!}
                    productName="Postiz"
                    onDockerReady={() => void doRestart()}
                  />
                ) : (
                  <FixableErrorBlock
                    message={error}
                    context={{ message: error, operation: t('postizConfigureAria') }}
                    compact
                  />
                )}
              </div>
            )}
            {!loading || config ? (
              <div className="webhook-modal-actions" style={{ gap: 8 }}>
              <button
                type="button"
                className="appstore-btn ghost"
                disabled={busy !== null}
                onClick={doOpen}
              >
                <ExternalLink size={14} strokeWidth={2.2} />
                {busy === 'open' ? t('starting') : t('postizOpen')}
              </button>
              <button
                type="button"
                className="appstore-btn install"
                disabled={busy !== null}
                onClick={doSave}
              >
                {busy === 'save' ? t('saving') : t('save')}
              </button>
              {savedAt && !restarted && (
                <button
                  type="button"
                  className="appstore-btn ghost"
                  disabled={busy !== null}
                  onClick={doRestart}
                >
                  {busy === 'restart' ? t('restarting') : t('postizRestartApply')}
                </button>
              )}
              {restarted && (
                <span className="appstore-status ok">
                  <Check size={13} strokeWidth={2.6} />
                  {t('restarted')}
                </span>
              )}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </AppOverlay>
  );
}
