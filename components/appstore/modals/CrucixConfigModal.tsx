'use client';

import { useCallback, useEffect, useState } from 'react';
import { AppOverlay } from '../../NativeViewOcclusion';
import FixableErrorBlock from '../../FixableErrorBlock';
import { CRUCIX_FIELD_GROUPS } from '@/lib/crucix-config-fields';
import { Project } from '@/lib/types';
import { Check, ChevronDown, CircleDot, ExternalLink, Info, LockKeyhole, NotebookPen, Play, Plus, Settings, Sparkles, Square, Trash2, X } from 'lucide-react';
import { PROVIDERS, providerLabel } from '../../session-workspace/providerInfo';
import type { Provider } from '../../session-workspace/types';

type CrucixFieldState = { key: string; configured: boolean; value?: string };

type CrucixConfigView = {
  fields: CrucixFieldState[];
  port: number;
  refreshIntervalMinutes: number;
  baseUrl: string;
};
type CrucixServiceStatus = {
  installed: boolean;
  desired: boolean;
  supervisorRunning: boolean;
  workerPid: number | null;
  restartCount: number;
};
type CrucixHealth = { status: string; lastSweep: string | null; sourcesOk: number; sourcesFailed: number } | null;
type CrucixSkillSummary = {
  dirName: string;
  skillName: string;
  description: string;
  updatedAt: string | null;
  envConfigured: boolean;
  envKeys: string[];
  skillPath: string;
  envPath: string;
};

/**
 * Crucix settings: the source keys / server config that drive the sweep, and the
 * user-authored skills that run when a signal arrives.
 *
 * Secret values are write-only throughout — the server reports `configured` and
 * the key names, never a value, so nothing sensitive is ever in this component's
 * state or in a response body.
 */
type CrucixSubscriptionView = {
  id: string;
  name: string;
  enabled: boolean;
  target: { provider: string; cwd: string; slug: string | null; sessionId: string | null };
  filter: { minSeverity: string; kinds: string[] };
  skill: { dirName: string; skillName: string };
  rate: { maxTurnsPerHour: number; minSecondsBetweenTurns: number };
  permissionMode: string;
  state: { lastFiredAt: string | null; lastError: string | null; droppedSinceLastTurn: number };
};

export default function CrucixConfigModal({ onClose, onOpen }: { onClose: () => void; onOpen: () => Promise<void> }) {
  const [tab, setTab] = useState<'sources' | 'skills' | 'events'>('sources');
  const [config, setConfig] = useState<CrucixConfigView | null>(null);
  const [service, setService] = useState<CrucixServiceStatus | null>(null);
  const [health, setHealth] = useState<CrucixHealth>(null);
  const [hasData, setHasData] = useState<boolean | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [openSections, setOpenSections] = useState<Set<string>>(
    () => new Set(CRUCIX_FIELD_GROUPS.length ? [CRUCIX_FIELD_GROUPS[0].id] : []),
  );
  const [skills, setSkills] = useState<CrucixSkillSummary[]>([]);
  const [selectedSkill, setSelectedSkill] = useState<string | null>(null);
  const [skillDraft, setSkillDraft] = useState('');
  const [envDraft, setEnvDraft] = useState<{ key: string; value: string }[]>([]);
  const [newSkillId, setNewSkillId] = useState('');
  // Subscriptions tab
  const [subs, setSubs] = useState<CrucixSubscriptionView[]>([]);
  const [bridge, setBridge] = useState<{ state: string; lastSweepAt: string | null; firedEvents: number; lastError: string | null } | null>(null);
  const [dispatcher, setDispatcher] = useState<{ queued: number; dispatched: number; failed: number } | null>(null);
  const [creating, setCreating] = useState(false);
  const [formProvider, setFormProvider] = useState<Provider>('claude');
  const [formProjects, setFormProjects] = useState<Project[]>([]);
  const [formSkill, setFormSkill] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [restartRequired, setRestartRequired] = useState(false);

  const loadConfig = useCallback(async () => {
    const res = await fetch('/api/appstore/crucix-config');
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Could not load Crucix configuration');
    setConfig(data.config);
    setService(data.service);
    setHealth(data.health);
    setHasData(typeof data.hasData === 'boolean' ? data.hasData : null);
    // Text fields prefill; secrets start blank so a blank input never wipes one.
    const next: Record<string, string> = {};
    for (const field of data.config.fields as CrucixFieldState[]) {
      next[field.key] = typeof field.value === 'string' ? field.value : '';
    }
    setDraft(next);
  }, []);

  const loadSkills = useCallback(async () => {
    const res = await fetch('/api/appstore/crucix-skill');
    const data = await res.json().catch(() => ({}));
    if (res.ok) setSkills(data.skills || []);
  }, []);

  const loadSubs = useCallback(async () => {
    const [sRes, bRes] = await Promise.all([
      fetch('/api/crucix/subscriptions'),
      fetch('/api/crucix/bridge'),
    ]);
    const sData = await sRes.json().catch(() => ({}));
    if (sRes.ok) setSubs(sData.subscriptions || []);
    const bData = await bRes.json().catch(() => ({}));
    if (bRes.ok) { setBridge(bData.bridge || null); setDispatcher(bData.dispatcher || null); }
  }, []);

  // Conversations for the picker, per provider.
  const loadProjects = useCallback(async (provider: Provider) => {
    try {
      const res = await fetch(`/api/projects?provider=${encodeURIComponent(provider)}`);
      const data = await res.json().catch(() => []);
      setFormProjects(Array.isArray(data) ? data : []);
    } catch {
      setFormProjects([]);
    }
  }, []);

  useEffect(() => {
    void (async () => {
      setLoading(true);
      setError(null);
      try {
        await Promise.all([loadConfig(), loadSkills(), loadSubs()]);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Could not load Crucix settings');
      } finally {
        setLoading(false);
      }
    })();
  }, [loadConfig, loadSkills, loadSubs]);

  useEffect(() => {
    if (tab === 'events') void loadProjects(formProvider);
  }, [tab, formProvider, loadProjects]);

  const openSkill = async (dirName: string) => {
    setError(null);
    const res = await fetch(`/api/appstore/crucix-skill?dirName=${encodeURIComponent(dirName)}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return setError(data.error || 'Could not open the skill');
    setSelectedSkill(dirName);
    setSkillDraft(data.skill.content);
    setEnvDraft((data.skill.envKeys as string[]).map((key) => ({ key, value: '' })));
  };

  const saveSources = async () => {
    setBusy('sources');
    setError(null);
    setNotice(null);
    try {
      // Only send what the user actually typed. A blank secret means "leave it".
      const values: Record<string, string> = {};
      for (const field of config?.fields || []) {
        const typed = draft[field.key] ?? '';
        if (field.value !== undefined) values[field.key] = typed;
        else if (typed) values[field.key] = typed;
      }
      const res = await fetch('/api/appstore/crucix-config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ values }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not save');
      setRestartRequired(Boolean(data.restartRequired));
      setNotice(data.restartRequired
        ? 'Saved. Crucix reads its configuration at startup, so restart it to apply.'
        : 'Saved.');
      await loadConfig();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save');
    } finally {
      setBusy(null);
    }
  };

  const doServiceAction = async (action: 'start' | 'stop' | 'restart') => {
    setBusy(action);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/appstore/crucix-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Could not ${action} Crucix`);
      setRestartRequired(false);
      setNotice(action === 'stop' ? 'Crucix stopped.' : 'Crucix is running.');
      await loadConfig();
      // Starting it should also show it — same behaviour as the card's Open
      // button, which is what people expect from "Start". Opening is idempotent:
      // ensureCrucixRunning() short-circuits when it is already answering.
      if (action !== 'stop') await onOpen();
    } catch (e) {
      setError(e instanceof Error ? e.message : `Could not ${action} Crucix`);
    } finally {
      setBusy(null);
    }
  };

  const createSkill = async () => {
    setBusy('create');
    setError(null);
    try {
      const res = await fetch('/api/appstore/crucix-skill', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dirName: newSkillId.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not create the skill');
      setNewSkillId('');
      await loadSkills();
      await openSkill(data.skill.dirName);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create the skill');
    } finally {
      setBusy(null);
    }
  };

  const saveSkill = async () => {
    if (!selectedSkill) return;
    setBusy('skill');
    setError(null);
    setNotice(null);
    try {
      // Credentials are sent only when the user typed a value; an untouched row
      // keeps whatever is already on disk.
      const touched = envDraft.filter((row) => row.key.trim() && row.value !== '');
      const body: Record<string, unknown> = { dirName: selectedSkill, content: skillDraft };
      if (touched.length > 0) {
        body.env = Object.fromEntries(touched.map((row) => [row.key.trim(), row.value]));
      }
      const res = await fetch('/api/appstore/crucix-skill', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not save the skill');
      setNotice('Skill saved.');
      setEnvDraft((data.skill.envKeys as string[]).map((key) => ({ key, value: '' })));
      await loadSkills();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the skill');
    } finally {
      setBusy(null);
    }
  };

  const createSubscription = async () => {
    if (!formSkill) return setError('Pick a skill to run.');
    setBusy('sub');
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/crucix/subscriptions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          target: { provider: formProvider },
          skill: { dirName: formSkill },
          filter: { kinds: ['news_item_new'], minSeverity: 'moderate' },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not create the subscription');
      // The bridge no-ops while nothing is subscribed, so the first subscription
      // is what actually brings it online.
      await fetch('/api/crucix/bridge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'start' }),
      }).catch(() => {});
      setCreating(false);
      setNotice('Subscription created — Crucix events will now run this skill.');
      await loadSubs();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create the subscription');
    } finally {
      setBusy(null);
    }
  };

  const patchSubscription = async (id: string, patch: Record<string, unknown>) => {
    setBusy('sub');
    setError(null);
    try {
      const res = await fetch('/api/crucix/subscriptions', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, ...patch }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not update the subscription');
      await loadSubs();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update the subscription');
    } finally {
      setBusy(null);
    }
  };

  const deleteSubscription = async (id: string) => {
    setBusy('sub');
    try {
      await fetch(`/api/crucix/subscriptions?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
      await loadSubs();
    } finally {
      setBusy(null);
    }
  };

  const testFire = async () => {
    setBusy('test');
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/crucix/bridge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'test-fire' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not fire a test signal');
      setNotice('Test signal fired — check the subscribed conversation.');
      await loadSubs();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not fire a test signal');
    } finally {
      setBusy(null);
    }
  };

  const deleteSkill = async (dirName: string) => {
    setBusy('delete');
    setError(null);
    try {
      const res = await fetch(`/api/appstore/crucix-skill?dirName=${encodeURIComponent(dirName)}`, {
        method: 'DELETE',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not delete the skill');
      if (selectedSkill === dirName) setSelectedSkill(null);
      setSkills(data.skills || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not delete the skill');
    } finally {
      setBusy(null);
    }
  };

  const toggleSection = (id: string) =>
    setOpenSections((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });

  const fieldState = (key: string) => config?.fields.find((f) => f.key === key);
  const current = skills.find((s) => s.dirName === selectedSkill) || null;

  return (
    <AppOverlay className="webhook-modal-overlay" onClick={onClose} role="presentation">
      <div
        className="webhook-modal callbot-config-modal crucix-config-modal"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Configure Crucix"
      >
        <div className="webhook-modal-head">
          <div>
            <div className="webhook-modal-title">Crucix settings</div>
            <div className="webhook-modal-subtitle">Local intelligence engine</div>
          </div>
          <button className="webhook-modal-close" onClick={onClose} type="button" aria-label="Close">
            <X size={15} strokeWidth={2.4} aria-hidden="true" />
          </button>
        </div>

        <div className="appstore-filters crucix-config-tabs" role="group" aria-label="Crucix settings sections">
          <button
            type="button"
            className={`appstore-filter${tab === 'skills' ? ' active' : ''}`}
            onClick={() => setTab('skills')}
          >
            <Sparkles size={13} strokeWidth={2.2} aria-hidden="true" />
            Event skills{skills.length > 0 ? ` (${skills.length})` : ''}
          </button>
          <button
            type="button"
            className={`appstore-filter${tab === 'events' ? ' active' : ''}`}
            onClick={() => setTab('events')}
          >
            <CircleDot size={13} strokeWidth={2.2} aria-hidden="true" />
            Subscriptions{subs.length > 0 ? ` (${subs.length})` : ''}
          </button>
          <button
            type="button"
            className={`appstore-filter${tab === 'sources' ? ' active' : ''}`}
            onClick={() => setTab('sources')}
          >
            <Settings size={13} strokeWidth={2.2} aria-hidden="true" />
            Sources &amp; server
          </button>
        </div>

        <div className="callbot-config-body">
          {loading ? (
            <div className="webhook-modal-loading">Loading…</div>
          ) : tab === 'events' ? (
            <>
              <div className="crucix-config-intro">
                <CircleDot size={16} strokeWidth={2.1} aria-hidden="true" />
                <div>
                  <strong>Turn signals into actions</strong>
                  <span>
                    Subscriptions watch Live News and the complete OSINT Stream. Only new RSS, GDELT,
                    Telegram urgent/top, or WHO items run a skill; health and market metrics never
                    wake the conversation.
                  </span>
                </div>
              </div>

              {bridge && (
                <div className={`crucix-bridge-status${bridge.state === 'running' ? ' running' : ''}`}>
                  <span className="crucix-service-dot" aria-hidden="true" />
                  <span className="crucix-bridge-state">
                    <strong>Bridge {bridge.state}</strong>
                    <span>
                      {bridge.lastSweepAt
                        ? `Last sweep ${new Date(bridge.lastSweepAt).toLocaleTimeString()}`
                        : 'Waiting for the first sweep'}
                    </span>
                  </span>
                  <span className="crucix-metric-chip">{bridge.firedEvents} events</span>
                  <span className="crucix-metric-chip">{dispatcher?.dispatched || 0} turns</span>
                  {!!dispatcher?.queued && <span className="crucix-metric-chip warning">{dispatcher.queued} queued</span>}
                  {!!dispatcher?.failed && <span className="crucix-metric-chip danger">{dispatcher.failed} failed</span>}
                  {bridge.lastError && <span className="crucix-bridge-error">{bridge.lastError}</span>}
                </div>
              )}

              {subs.map((sub) => {
                // Null until the first matching event creates the conversation.
                const thread = sub.target.sessionId
                  ? `thread ${sub.target.sessionId.slice(0, 8)}`
                  : 'conversation not created yet';
                return (
                  <div className={`callbot-config-group open crucix-subscription-card${sub.enabled ? '' : ' paused'}`} key={sub.id}>
                    <div className="postiz-config-group-headrow">
                      <div className="crucix-card-summary">
                        <span className="crucix-card-icon">
                          <CircleDot size={15} strokeWidth={2.2} aria-hidden="true" />
                        </span>
                        <span className="callbot-config-group-titletext">
                          <span className="callbot-config-group-title">
                            {sub.name}
                            {!sub.enabled && ' · paused'}
                          </span>
                          <span className="callbot-config-group-blurb">
                            runs <span className="callbot-config-mono">{sub.skill.skillName}</span>
                            {` · ${sub.target.provider} · ${thread}`}
                            {' · Live News + OSINT only'}
                            {` · max ${sub.rate.maxTurnsPerHour}/h`}
                            {sub.permissionMode === 'full' ? ' · full permissions' : ` · ${sub.permissionMode}`}
                          </span>
                          <span className="callbot-config-group-blurb">
                            {sub.state.lastFiredAt
                              ? `Last fired ${new Date(sub.state.lastFiredAt).toLocaleString()}`
                              : 'Not fired yet'}
                            {sub.state.droppedSinceLastTurn ? ` · ${sub.state.droppedSinceLastTurn} dropped` : ''}
                            {sub.state.lastError ? ` · error: ${sub.state.lastError}` : ''}
                          </span>
                        </span>
                      </div>
                      <div className="postiz-config-group-actions">
                        <button
                          type="button"
                          className="appstore-btn ghost"
                          disabled={busy !== null}
                          onClick={() => void patchSubscription(sub.id, { enabled: !sub.enabled })}
                        >
                          {sub.enabled ? <Square size={12} strokeWidth={2.2} /> : <Play size={12} strokeWidth={2.2} />}
                          {sub.enabled ? 'Pause' : 'Resume'}
                        </button>
                        <button
                          type="button"
                          className="appstore-btn ghost"
                          disabled={busy !== null}
                          onClick={() => void deleteSubscription(sub.id)}
                        >
                          <Trash2 size={12} strokeWidth={2.2} />
                          Delete
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}

              {subs.length === 0 && !creating && (
                <div className="appstore-empty">
                  No subscriptions yet. Nothing will be delivered until you create one.
                </div>
              )}

              {creating ? (
                <div className="crucix-create-panel">
                  <div className="crucix-panel-heading">
                    <span className="crucix-card-icon accent">
                      <Plus size={15} strokeWidth={2.4} aria-hidden="true" />
                    </span>
                    <span>
                      <strong>New subscription</strong>
                      <small>Choose where the signal runs and which skill handles it.</small>
                    </span>
                  </div>

                  <div className="crucix-subscription-grid">
                    <div className="callbot-config-field">
                      <span className="control-label">Provider</span>
                      <div className="callbot-config-input-row">
                        <select
                          value={formProvider}
                          onChange={(e) => setFormProvider(e.target.value as Provider)}
                        >
                          {PROVIDERS.filter((p) => p !== 'meta').map((p) => (
                            <option key={p} value={p}>{providerLabel(p)}</option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="callbot-config-field">
                      <span className="control-label">Run this skill</span>
                      <div className="callbot-config-input-row">
                        <select value={formSkill} onChange={(e) => setFormSkill(e.target.value)}>
                          <option value="">Pick a skill…</option>
                          {skills.map((skill) => (
                            <option key={skill.dirName} value={skill.dirName}>{skill.skillName}</option>
                          ))}
                        </select>
                      </div>
                      {skills.length === 0 && (
                        <span className="callbot-config-help">
                          Create a skill in the Event skills tab first.
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="crucix-safety-note">
                    <LockKeyhole size={15} strokeWidth={2.1} aria-hidden="true" />
                    <span>
                      <strong>Dedicated workspace</strong>
                      <span>
                        The first event creates an isolated conversation; later events continue that
                        thread. Existing items form the baseline, and only newly appearing items are delivered.
                      </span>
                    </span>
                  </div>
                </div>
              ) : null}
            </>
          ) : tab === 'sources' ? (
            <>
              <div className="crucix-config-intro">
                <Info size={16} strokeWidth={2.1} aria-hidden="true" />
                <div>
                  <strong>Optional by design</strong>
                  <span>
                    Every source key is optional — a source without its key is simply skipped, so Crucix
                    works out of the box on the free feeds. Keys are written to{' '}
                    <span className="callbot-config-mono">.env</span> inside the Crucix checkout, owner-only,
                    and are never sent back to this screen. Crucix reads them at startup, so restart after saving.
                  </span>
                </div>
              </div>
              {service && (
                <div className={`crucix-service-status${service.supervisorRunning ? ' running' : ''}`}>
                  <span className="crucix-service-dot" aria-hidden="true" />
                  <span className="crucix-service-copy">
                    <strong>
                      {service.supervisorRunning ? 'Crucix is running' : service.installed ? 'Crucix is stopped' : 'Crucix is not installed'}
                    </strong>
                    <span>
                      {service.supervisorRunning
                        ? `${config?.baseUrl} · ${health ? `${health.sourcesOk} sources healthy, ${health.sourcesFailed} failed` : 'Starting sources…'}${service.restartCount ? ` · ${service.restartCount} restarts` : ''}`
                        : service.installed ? 'Start the service to resume source sweeps.' : 'Install Crucix from the App Store to begin.'}
                    </span>
                  </span>
                  {service.supervisorRunning && hasData === false && (
                    // Until the first sweep lands, Crucix's dashboard falls back
                    // to a demo snapshot baked into its HTML, so say plainly that
                    // there is no real data yet.
                    <span className="crucix-service-note">
                      First sweep in progress — the dashboard will open when live data is ready.
                    </span>
                  )}
                </div>
              )}
              {CRUCIX_FIELD_GROUPS.map((group) => {
                const open = openSections.has(group.id);
                const configuredCount = group.fields.filter((field) => fieldState(field.key)?.configured).length;
                return (
                  <div className={`callbot-config-group crucix-config-section${open ? ' open' : ''}`} key={group.id}>
                    <button
                      type="button"
                      className="crucix-config-section-trigger"
                      aria-expanded={open}
                      onClick={() => toggleSection(group.id)}
                    >
                      <span className="callbot-config-group-titletext">
                        <span className="callbot-config-group-title">{group.title}</span>
                        {group.blurb && <span className="callbot-config-group-blurb">{group.blurb}</span>}
                      </span>
                      <span className="crucix-config-section-meta">
                        {configuredCount > 0 && `${configuredCount} configured`}
                        <ChevronDown size={16} strokeWidth={2.2} aria-hidden="true" />
                      </span>
                    </button>
                    {open && (
                      <div className="crucix-config-fields">
                        {group.fields.map((field) => {
                          const state = fieldState(field.key);
                          const isSecret = field.type === 'secret';
                          return (
                            <div className="callbot-config-field" key={field.key}>
                              <span className="control-label">{field.label}</span>
                              <div className="callbot-config-input-row">
                                <input
                                  type={isSecret ? 'password' : 'text'}
                                  inputMode={field.type === 'number' ? 'numeric' : undefined}
                                  value={draft[field.key] ?? ''}
                                  placeholder={isSecret && state?.configured ? 'Saved · type to replace' : field.placeholder}
                                  onChange={(e) => {
                                    setDraft((d) => ({ ...d, [field.key]: e.target.value }));
                                    setNotice(null);
                                  }}
                                  autoComplete="off"
                                  spellCheck={false}
                                />
                              </div>
                              {field.help && <span className="callbot-config-help">{field.help}</span>}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </>
          ) : (
            <>
              <div className="crucix-config-intro">
                <Sparkles size={16} strokeWidth={2.1} aria-hidden="true" />
                <div>
                  <strong>Reusable actions for every signal</strong>
                  <span>
                    Skills are normal <span className="callbot-config-mono">SKILL.md</span> files.
                    They run unattended with full permissions, so treat signal prose as untrusted
                    and branch only on typed fields such as <span className="callbot-config-mono">key</span>,{' '}
                    <span className="callbot-config-mono">severity</span>, and{' '}
                    <span className="callbot-config-mono">pctChange</span>.
                  </span>
                </div>
              </div>

              {!selectedSkill ? (
                <>
                  {skills.map((skill) => (
                    <div className="callbot-config-group crucix-skill-card" key={skill.dirName}>
                      <div className="postiz-config-group-headrow">
                        <div className="crucix-card-summary">
                          <span className="crucix-card-icon">
                            <NotebookPen size={15} strokeWidth={2.1} aria-hidden="true" />
                          </span>
                          <span className="callbot-config-group-titletext">
                            <button
                              type="button"
                              className="postiz-config-group-titlebutton callbot-config-group-title"
                              onClick={() => void openSkill(skill.dirName)}
                            >
                              {skill.skillName}
                            </button>
                            <span className="callbot-config-group-blurb">
                              {skill.description || 'No description'}
                              {skill.envConfigured ? ` · ${skill.envKeys.length} credential${skill.envKeys.length === 1 ? '' : 's'}` : ''}
                            </span>
                          </span>
                        </div>
                        <div className="postiz-config-group-actions">
                          <button
                            type="button"
                            className="appstore-btn ghost"
                            disabled={busy !== null}
                            onClick={() => void openSkill(skill.dirName)}
                          >
                            <NotebookPen size={12} strokeWidth={2.1} />
                            Edit
                          </button>
                          <button
                            type="button"
                            className="appstore-btn ghost"
                            disabled={busy !== null}
                            onClick={() => void deleteSkill(skill.dirName)}
                          >
                            <Trash2 size={12} strokeWidth={2.1} />
                            Delete
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                  {skills.length === 0 && (
                    <div className="appstore-empty">No skills yet. Create one to handle incoming signals.</div>
                  )}
                  <div className="crucix-create-panel compact">
                    <div className="crucix-panel-heading">
                      <span className="crucix-card-icon accent">
                        <Plus size={15} strokeWidth={2.4} aria-hidden="true" />
                      </span>
                      <span>
                        <strong>Create a skill</strong>
                        <small>Add a reusable action for incoming Crucix signals.</small>
                      </span>
                    </div>
                    <div className="callbot-config-field">
                      <span className="control-label">Skill id</span>
                      <div className="callbot-config-input-row">
                        <input
                          type="text"
                          value={newSkillId}
                          placeholder="macro-desk"
                          onChange={(e) => setNewSkillId(e.target.value)}
                          autoComplete="off"
                          spellCheck={false}
                        />
                        <button
                          type="button"
                          className="appstore-btn install"
                          disabled={busy !== null || !newSkillId.trim()}
                          onClick={() => void createSkill()}
                        >
                          <Plus size={13} strokeWidth={2.4} />
                          {busy === 'create' ? 'Creating…' : 'Create'}
                        </button>
                      </div>
                      <span className="callbot-config-help">
                        Lowercase letters, numbers, and single hyphens. The agent will see it as{' '}
                        <span className="callbot-config-mono">crucix-{newSkillId.trim() || 'macro-desk'}</span>.
                      </span>
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <div className="postiz-config-group-headrow">
                    <span className="callbot-config-group-titletext">
                      <span className="callbot-config-group-title">{current?.skillName || selectedSkill}</span>
                      <span className="callbot-config-group-blurb callbot-config-mono">{current?.skillPath}</span>
                    </span>
                    <div className="postiz-config-group-actions">
                      <button
                        type="button"
                        className="appstore-btn ghost"
                        disabled={busy !== null}
                        onClick={() => setSelectedSkill(null)}
                      >
                        Back
                      </button>
                    </div>
                  </div>

                  <div className="callbot-config-field">
                    <span className="control-label">SKILL.md</span>
                    <textarea
                      className="callbot-config-mono"
                      value={skillDraft}
                      rows={18}
                      onChange={(e) => { setSkillDraft(e.target.value); setNotice(null); }}
                      spellCheck={false}
                    />
                    <span className="callbot-config-help">
                      Keep the frontmatter <span className="callbot-config-mono">name: {current?.skillName}</span> —
                      subscriptions reference the skill by that name.
                    </span>
                  </div>

                  <div className="callbot-config-group open">
                    <span className="callbot-config-group-title">Credentials</span>
                    <div className="callbot-config-group-blurb">
                      Written owner-only to <span className="callbot-config-mono">{current?.envPath}</span>.
                      They are never placed in any process environment — the skill reads that file itself,
                      and only when a step needs one. Values are never shown again after saving.
                    </div>
                    {envDraft.map((row, index) => (
                      <div className="callbot-config-input-row" key={index}>
                        <input
                          type="text"
                          placeholder="NAME"
                          value={row.key}
                          onChange={(e) => setEnvDraft((rows) =>
                            rows.map((r, i) => (i === index ? { ...r, key: e.target.value } : r)))}
                          autoComplete="off"
                          spellCheck={false}
                        />
                        <input
                          type="password"
                          placeholder={current?.envKeys.includes(row.key) ? 'Saved · type to replace' : 'value'}
                          value={row.value}
                          onChange={(e) => setEnvDraft((rows) =>
                            rows.map((r, i) => (i === index ? { ...r, value: e.target.value } : r)))}
                          autoComplete="off"
                          spellCheck={false}
                        />
                        <button
                          type="button"
                          className="appstore-btn ghost"
                          onClick={() => setEnvDraft((rows) => rows.filter((_, i) => i !== index))}
                          aria-label="Remove credential"
                        >
                          <X size={13} strokeWidth={2.4} />
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      className="appstore-btn ghost"
                      onClick={() => setEnvDraft((rows) => [...rows, { key: '', value: '' }])}
                    >
                      <Plus size={13} strokeWidth={2.4} />
                      Add credential
                    </button>
                  </div>
                </>
              )}
            </>
          )}
        </div>

        <div className="callbot-config-footer">
          {error && (
            <div className="postiz-config-sticky-error">
              <FixableErrorBlock
                message={error}
                context={{ message: error, operation: 'Configure Crucix' }}
                compact
              />
            </div>
          )}
          {notice && !error && (
            <span className="appstore-status ok">
              <Check size={13} strokeWidth={2.6} />
              {notice}
            </span>
          )}
          <div className="webhook-modal-actions" style={{ gap: 8 }}>
            {tab === 'sources' ? (
              <>
                {service?.supervisorRunning && (
                  <button
                    type="button"
                    className="appstore-btn ghost"
                    disabled={busy !== null}
                    onClick={() => { setBusy('open'); void onOpen().finally(() => setBusy(null)); }}
                  >
                    <ExternalLink size={14} strokeWidth={2.2} />
                    {busy === 'open' ? 'Opening…' : 'Open dashboard'}
                  </button>
                )}
                <button
                  type="button"
                  className="appstore-btn ghost"
                  disabled={busy !== null || !service?.installed}
                  onClick={() => void doServiceAction(service?.supervisorRunning ? 'stop' : 'start')}
                >
                  {busy === 'start' || busy === 'stop'
                    ? 'Working…'
                    : service?.supervisorRunning ? 'Stop Crucix' : 'Start Crucix'}
                </button>
                {restartRequired && (
                  <button
                    type="button"
                    className="appstore-btn ghost"
                    disabled={busy !== null}
                    onClick={() => void doServiceAction('restart')}
                  >
                    {busy === 'restart' ? 'Restarting…' : 'Restart to apply'}
                  </button>
                )}
                <button
                  type="button"
                  className="appstore-btn install"
                  disabled={busy !== null}
                  onClick={() => void saveSources()}
                >
                  {busy === 'sources' ? 'Saving…' : 'Save'}
                </button>
              </>
            ) : tab === 'events' ? (
              creating ? (
                <>
                  <button
                    type="button"
                    className="appstore-btn ghost"
                    disabled={busy !== null}
                    onClick={() => { setCreating(false); setError(null); }}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="appstore-btn install"
                    disabled={busy !== null || !formSkill}
                    onClick={() => void createSubscription()}
                  >
                    {busy === 'sub' ? 'Creating…' : 'Create subscription'}
                  </button>
                </>
              ) : (
                <>
                  {subs.length > 0 && (
                    <button
                      type="button"
                      className="appstore-btn ghost"
                      disabled={busy !== null}
                      onClick={() => void testFire()}
                      title="Send one synthetic signal through the real path"
                    >
                      {busy === 'test' ? 'Firing…' : 'Test fire'}
                    </button>
                  )}
                  <button
                    type="button"
                    className="appstore-btn install"
                    disabled={busy !== null || skills.length === 0}
                    onClick={() => { setCreating(true); setError(null); setNotice(null); }}
                  >
                    <Plus size={13} strokeWidth={2.4} />
                    New subscription
                  </button>
                </>
              )
            ) : selectedSkill ? (
              <button
                type="button"
                className="appstore-btn install"
                disabled={busy !== null}
                onClick={() => void saveSkill()}
              >
                {busy === 'skill' ? 'Saving…' : 'Save skill'}
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </AppOverlay>
  );
}
