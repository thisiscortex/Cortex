'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { AppOverlay } from '../../NativeViewOcclusion';
import FixableErrorBlock from '../../FixableErrorBlock';
import { copyTextToClipboard, openExternalUrl } from '@/lib/browser-actions';
import { CALLBOT_FIELD_GROUPS, CallbotField } from '@/lib/callbot-config-fields';
import { Check, ChevronDown, Eye, EyeOff, RefreshCw, X } from 'lucide-react';

type CallbotRedactedValue = string | { set: boolean; suffix: string };
type CallbotConfigPayload = {
  exists: boolean;
  installed: boolean;
  values: Record<string, CallbotRedactedValue>;
  detected?: Record<string, string>;
  devices?: { audio: string[]; video: string[] };
};

function callbotFieldOptions(field: CallbotField, payload: CallbotConfigPayload | null, currentValue?: string): string[] {
  const detected = field.optionsFrom ? payload?.devices?.[field.optionsFrom] || [] : [];
  return [...new Set([...(field.options || []), ...detected, ...(currentValue ? [currentValue] : [])])];
}

type CallbotReadinessAction = {
  label: string;
  kind: 'external' | 'command' | 'section';
  target: string;
};
type CallbotReadinessItem = {
  id: string;
  label: string;
  state: 'ok' | 'missing' | 'unknown';
  detail: string;
  required: boolean;
  action?: CallbotReadinessAction;
  ackable?: boolean;
};
type CallbotReadiness = { items: CallbotReadinessItem[]; ok: boolean };

export default function CallbotConfigModal({ onClose }: { onClose: () => void }) {
  const t = useTranslations('appstore');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [payload, setPayload] = useState<CallbotConfigPayload | null>(null);
  const [draft, setDraft] = useState<Record<string, string | boolean>>({});
  const [dirty, setDirty] = useState<'form' | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [restarting, setRestarting] = useState(false);
  const [restartError, setRestartError] = useState<string | null>(null);
  const [restarted, setRestarted] = useState(false);
  const [readiness, setReadiness] = useState<CallbotReadiness | null>(null);
  const [readinessLoading, setReadinessLoading] = useState(false);
  const [openSections, setOpenSections] = useState<Set<string>>(
    () => new Set(CALLBOT_FIELD_GROUPS.length ? [CALLBOT_FIELD_GROUPS[0].id] : []),
  );

  const [copiedTarget, setCopiedTarget] = useState<string | null>(null);
  const [prefilledKeys, setPrefilledKeys] = useState<Set<string>>(new Set());
  const [revealedSecrets, setRevealedSecrets] = useState<Record<string, string>>({});
  const scrollRef = useRef<HTMLDivElement>(null);

  const toggleReveal = async (key: string) => {
    if (key in revealedSecrets) {
      const revealedVal = revealedSecrets[key];
      setRevealedSecrets((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      setDraft((d) => (d[key] === revealedVal ? { ...d, [key]: '' } : d));
      return;
    }
    try {
      const res = await fetch(`/api/appstore/callbot-config?reveal=${encodeURIComponent(key)}`);
      if (!res.ok) return;
      const data = await res.json();
      const val = typeof data.value === 'string' ? data.value : '';
      setRevealedSecrets((prev) => ({ ...prev, [key]: val }));
      setDraft((d) => ({ ...d, [key]: val }));
    } catch {
    }
  };
  const ACK_STORAGE_KEY = 'callbot-perm-ack';
  const [ackedPerms, setAckedPerms] = useState<Set<string>>(() => {
    try {
      return new Set<string>(JSON.parse(localStorage.getItem(ACK_STORAGE_KEY) || '[]'));
    } catch {
      return new Set<string>();
    }
  });

  const toggleAck = (id: string) =>
    setAckedPerms((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      try { localStorage.setItem(ACK_STORAGE_KEY, JSON.stringify([...next])); } catch { }
      return next;
    });

  const toggleSection = (id: string) =>
    setOpenSections((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });

  const focusSection = (id: string) => {
    setOpenSections((prev) => new Set(prev).add(id));
    setTimeout(() => {
      const container = scrollRef.current;
      const el = document.getElementById(`callbot-section-${id}`);
      if (!container || !el) return;
      const top = el.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop - 12;
      container.scrollTo({ top });
    }, 90);
  };

  const runReadinessAction = (action: CallbotReadinessAction) => {
    if (action.kind === 'external') {
      void openExternalUrl(action.target);
    } else if (action.kind === 'command') {
      void copyTextToClipboard(action.target);
      setCopiedTarget(action.target);
      setTimeout(() => setCopiedTarget((t) => (t === action.target ? null : t)), 1800);
    } else if (action.kind === 'section') {
      focusSection(action.target);
    }
  };

  const loadReadiness = () => {
    setReadinessLoading(true);
    fetch('/api/appstore/callbot-config/readiness')
      .then((res) => res.json())
      .then((data: CallbotReadiness) => setReadiness(data))
      .catch(() => { })
      .finally(() => setReadinessLoading(false));
  };

  const applyPayload = (data: CallbotConfigPayload) => {
    setPayload(data);
    const nextDraft: Record<string, string | boolean> = {};
    const prefilled = new Set<string>();
    for (const group of CALLBOT_FIELD_GROUPS) {
      for (const field of group.fields) {
        const value = data.values[field.key];
        if (field.type === 'boolean') {
          nextDraft[field.key] = value === 'true';
        } else if (field.type === 'secret') {
          nextDraft[field.key] = ''; 
        } else if (field.type === 'select') {
          const options = callbotFieldOptions(field, data, typeof value === 'string' ? value : undefined);
          const defaultOption = field.allowEmpty
            ? ''
            : field.defaultValue && options.includes(field.defaultValue)
            ? field.defaultValue
            : options[0] ?? '';
          nextDraft[field.key] = (typeof value === 'string' && options.includes(value))
            ? value
            : defaultOption;
        } else {
          const saved = typeof value === 'string' ? value : '';
          if (saved.trim() !== '') {
            nextDraft[field.key] = saved;
          } else {
            const fill = (field.detectable && data.detected?.[field.key]) || field.defaultValue || '';
            nextDraft[field.key] = fill;
            if (fill) prefilled.add(field.key);
          }
        }
      }
    }
    setDraft(nextDraft);
    setPrefilledKeys(prefilled);
    setRevealedSecrets({});
    setDirty(null);
  };

  const load = () => {
    setLoading(true);
    setLoadError(null);
    fetch('/api/appstore/callbot-config')
      .then(async (res) => {
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Could not load config');
        return res.json();
      })
      .then((data: CallbotConfigPayload) => applyPayload(data))
      .catch((e) => setLoadError(e instanceof Error ? e.message : 'Could not load config'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
    loadReadiness();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const setField = (key: string, value: string | boolean) => {
    setDraft((d) => ({ ...d, [key]: value }));
    setDirty('form');
    setSavedAt(null);
    if (prefilledKeys.has(key)) {
      setPrefilledKeys((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
  };

  const saveForm = async () => {
    setSaving(true);
    setSaveError(null);
    try {
      const values: Record<string, string | boolean | number> = {};
      for (const group of CALLBOT_FIELD_GROUPS) {
        for (const field of group.fields) {
          const value = draft[field.key];
          if (field.type === 'boolean') {
            values[field.key] = value === true;
          } else if (field.type === 'number') {
            if (typeof value === 'string' && value.trim() !== '') {
              const n = Number(value);
              if (Number.isFinite(n)) values[field.key] = Math.trunc(n);
            }
          } else if (field.type === 'secret') {
            if (typeof value === 'string' && value.trim() !== '') values[field.key] = value;
          } else if (typeof value === 'string') {
            values[field.key] = value;
          }
        }
      }
      const res = await fetch('/api/appstore/callbot-config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ values }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Save failed');
      const data: CallbotConfigPayload = await res.json();
      applyPayload(data);
      setSavedAt(Date.now());
      setRestarted(false);
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const restart = async () => {
    setRestarting(true);
    setRestartError(null);
    try {
      const res = await fetch('/api/appstore/callbot-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'restart' }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Restart failed');
      setRestarted(true);
      loadReadiness(); 
    } catch (e) {
      setRestartError(e instanceof Error ? e.message : 'Restart failed');
    } finally {
      setRestarting(false);
    }
  };

  const renderField = (field: CallbotField) => {
    const value = draft[field.key];
    const help = (
      <span
        className={`callbot-config-help${field.help ? '' : ' callbot-config-help-placeholder'}`}
        aria-hidden={!field.help}
      >
        {field.help || '\u00a0'}
      </span>
    );
    if (field.type === 'boolean') {
      return (
        <label className="callbot-config-checkbox" key={field.key}>
          <input
            type="checkbox"
            checked={value === true}
            onChange={(e) => setField(field.key, e.target.checked)}
          />
          {field.label}
        </label>
      );
    }
    if (field.type === 'select') {
      const options = callbotFieldOptions(field, payload, typeof value === 'string' ? value : undefined);
      return (
        <div className="callbot-config-field" key={field.key}>
          <span className="control-label">{field.label}</span>
          <select
            value={typeof value === 'string' ? value : ''}
            onChange={(e) => setField(field.key, e.target.value)}
          >
            {field.allowEmpty && <option value="">{t('keepCurrentSpeaker')}</option>}
            {options.map((opt) => <option key={opt} value={opt}>{opt}</option>)}
          </select>
          {help}
        </div>
      );
    }
    if (field.type === 'textarea') {
      return (
        <div className="callbot-config-field" key={field.key}>
          <span className="control-label">{field.label}</span>
          <textarea
            rows={3}
            value={typeof value === 'string' ? value : ''}
            onChange={(e) => setField(field.key, e.target.value)}
          />
          {help}
        </div>
      );
    }
    const secretMeta = field.type === 'secret'
      ? (payload?.values[field.key] as { set: boolean; suffix: string } | undefined)
      : undefined;
    const prefilled = prefilledKeys.has(field.key);
    const prefillHint = prefilled
      ? (field.detectable && payload?.detected?.[field.key] ? t('autoDetected') : t('defaultLabel'))
      : null;
    const isSecret = field.type === 'secret';
    const revealed = field.key in revealedSecrets;
    return (
      <div className="callbot-config-field" key={field.key}>
        <span className="control-label">
          {field.label}
          {prefillHint && <span className="callbot-config-prefill"> · {prefillHint}</span>}
        </span>
        <div className="callbot-config-input-row">
          <input
            type={isSecret && !revealed ? 'password' : field.type === 'number' ? 'number' : 'text'}
            className={isSecret && revealed ? 'callbot-config-mono' : undefined}
            value={typeof value === 'string' ? value : ''}
            placeholder={secretMeta?.set ? t('savedEndsIn', { suffix: secretMeta.suffix }) : undefined}
            onChange={(e) => setField(field.key, e.target.value)}
          />
          {isSecret && secretMeta?.set && (
            <button
              type="button"
              className="callbot-config-eye"
              onClick={() => toggleReveal(field.key)}
              aria-label={revealed ? t('hideKey') : t('showKey')}
              title={revealed ? t('hideKey') : t('showKey')}
            >
              {revealed ? <EyeOff size={14} strokeWidth={2.2} /> : <Eye size={14} strokeWidth={2.2} />}
            </button>
          )}
        </div>
        {help}
      </div>
    );
  };

  return (
    <AppOverlay className="webhook-modal-overlay" onClick={onClose} role="presentation">
      <div
        className="webhook-modal callbot-config-modal"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={t('configureCallbot')}
      >
        <div className="webhook-modal-head">
          <div>
            <div className="webhook-modal-title">{t('configure')}</div>
            <div className="webhook-modal-subtitle">{t('callbot')}</div>
          </div>
          <button className="webhook-modal-close" onClick={onClose} type="button" aria-label={t('close')}>
            <X size={15} strokeWidth={2.4} aria-hidden="true" />
          </button>
        </div>

        <div ref={scrollRef} className="callbot-config-body">
        {loading ? (
          <div className="webhook-modal-loading">{t('loading')}</div>
        ) : loadError ? (
          <FixableErrorBlock
            message={loadError}
            context={{ message: loadError, operation: t('loadCallbotConfig') }}
            compact
          />
        ) : (
          <>
            <div className="callbot-readiness">
              <div className="callbot-readiness-head">
                <span className="callbot-config-group-title">{t('readiness')}</span>
                {(() => {
                  if (!readiness) return null;
                  const missingRequired = readiness.items.filter((i) => i.required && i.state === 'missing').length;
                  return (
                    <span className={`callbot-readiness-summary ${missingRequired ? 'warn' : 'ok'}`}>
                      {missingRequired
                        ? t('toFix', { count: missingRequired })
                        : <><Check size={12} strokeWidth={2.8} />{t('ready')}</>}
                    </span>
                  );
                })()}
                <button
                  type="button"
                  className="callbot-config-inline-action"
                  disabled={readinessLoading}
                  onClick={loadReadiness}
                >
                  <RefreshCw size={12} strokeWidth={2.4} />
                  {readinessLoading ? t('checking') : t('recheck')}
                </button>
              </div>
              {readiness ? (
                <ul className="callbot-readiness-list">
                  {readiness.items.map((item) => {
                    const acked = item.ackable && ackedPerms.has(item.id);
                    const effectiveState = acked ? 'ok' : item.state;
                    return (
                      <li className={`callbot-readiness-item ${effectiveState}`} key={item.id}>
                        <span className="callbot-readiness-dot" aria-hidden="true" />
                        <span className="callbot-readiness-label">
                          {item.label}
                          {!item.required && <span className="callbot-readiness-optional"> · {t('optional')}</span>}
                        </span>
                        <span className="callbot-readiness-detail" title={item.detail}>
                          {acked ? t('grantedConfirmed') : item.detail}
                        </span>
                        {item.ackable && (
                          <label className="callbot-readiness-ack" title={t('tickOnceGranted')}>
                            <input
                              type="checkbox"
                              checked={!!acked}
                              onChange={() => toggleAck(item.id)}
                            />
                            {t('granted')}
                          </label>
                        )}
                        {item.action && (
                          <button
                            type="button"
                            className="callbot-readiness-fix"
                            onClick={() => runReadinessAction(item.action!)}
                          >
                            {item.action.kind === 'command' && copiedTarget === item.action.target
                              ? t('copied')
                              : item.action.label}
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <div className="webhook-modal-loading">{t('checking')}</div>
              )}
            </div>

            {CALLBOT_FIELD_GROUPS.map((group) => {
              const open = openSections.has(group.id);
              return (
                <div className={`callbot-config-group${open ? ' open' : ''}`} key={group.id} id={`callbot-section-${group.id}`}>
                  <button
                    type="button"
                    className="callbot-config-group-header"
                    aria-expanded={open}
                    onClick={() => toggleSection(group.id)}
                  >
                    <ChevronDown
                      size={14}
                      strokeWidth={2.4}
                      style={{ transform: open ? 'rotate(0deg)' : 'rotate(-90deg)' }}
                    />
                    <span className="callbot-config-group-titletext">
                      <span className="callbot-config-group-title">{group.title}</span>
                      {group.blurb && <span className="callbot-config-group-blurb">{group.blurb}</span>}
                    </span>
                  </button>
                  {open && (
                    <div className="callbot-config-group-fields">
                      {group.fields.map(renderField)}
                    </div>
                  )}
                </div>
              );
            })}

            {saveError && (
              <FixableErrorBlock
                message={saveError}
                context={{ message: saveError, operation: t('saveCallbotConfig') }}
                compact
              />
            )}

          </>
        )}
        </div>

        {!loading && !loadError && (
          <div className="callbot-config-footer">
            <div className="webhook-modal-actions">
              <button
                type="button"
                className="appstore-btn install"
                disabled={saving || (dirty === null && prefilledKeys.size === 0)}
                onClick={saveForm}
              >
                {saving ? t('saving') : t('save')}
              </button>
              {savedAt && !restarted && (
                <button
                  type="button"
                  className="appstore-btn ghost"
                  disabled={restarting}
                  onClick={restart}
                >
                  {restarting ? t('restarting') : t('restartCallbot')}
                </button>
              )}
              {restarted && <span className="appstore-status ok"><Check size={13} strokeWidth={2.6} />{t('restarted')}</span>}
            </div>
            {restartError && (
              <FixableErrorBlock
                message={restartError}
                context={{ message: restartError, operation: t('restartCallbotTitle') }}
                compact
              />
            )}
          </div>
        )}
      </div>
    </AppOverlay>
  );
}
