'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { ArrowLeft, Cpu, Landmark, MessageSquare, Send, Square, Users } from 'lucide-react';
import ClaudeMark from '@/assets/claude-color.svg';
import { CodexMark, GeminiMark, GrokMark, KimiMark, MetaMark } from './BrandMarks';
import { useFilePreviewChips } from './file-preview/useFilePreviewChips';
import { formatText } from './format';
import type { CouncilProviderInfo } from '@/lib/council/config';
import type {
  CouncilAggregateEntry,
  CouncilMetadata,
  CouncilStage2Result,
  CouncilStreamEvent,
} from '@/lib/council/types';
import type { EngineKind } from '@/lib/engines/types';

function providerLabel(provider: EngineKind): string {
  if (provider === 'claude') return 'Claude';
  if (provider === 'codex') return 'Codex';
  if (provider === 'meta') return 'Meta';
  if (provider === 'antigravity') return 'Antigravity';
  if (provider === 'grok') return 'Grok';
  if (provider === 'kimi') return 'Kimi';
  return 'Local';
}

function providerColor(provider: EngineKind): string {
  if (provider === 'claude') return 'var(--cortex-claude)';
  if (provider === 'codex') return 'var(--cortex-teal)';
  if (provider === 'meta') return 'var(--cortex-info)';
  if (provider === 'grok') return 'var(--cortex-purple)';
  if (provider === 'antigravity') return 'var(--cortex-info)';
  if (provider === 'kimi') return 'var(--cortex-warning)';
  return 'var(--cortex-pink)';
}

function providerMark(provider: EngineKind): ReactNode {
  if (provider === 'claude') return <ClaudeMark width={16} height={16} aria-hidden="true" />;
  if (provider === 'codex') return <CodexMark size={16} />;
  if (provider === 'meta') return <MetaMark size={18} />;
  if (provider === 'antigravity') return <GeminiMark size={16} />;
  if (provider === 'grok') return <GrokMark size={16} />;
  if (provider === 'kimi') return <KimiMark size={16} />;
  return <Cpu size={14} strokeWidth={2.2} aria-hidden="true" />;
}

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

interface MemberState {
  id: string;
  provider: EngineKind;
  model: string;
  text: string;
  done: boolean;
  error?: string;
}

type Stage = 'idle' | 'stage1' | 'stage2' | 'stage3' | 'done' | 'error';

async function readNdjson(res: Response, onMessage: (msg: CouncilStreamEvent) => void): Promise<void> {
  const reader = res.body?.getReader();
  if (!reader) return;
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (line.trim()) onMessage(JSON.parse(line) as CouncilStreamEvent);
    }
  }
  if (buffer.trim()) onMessage(JSON.parse(buffer) as CouncilStreamEvent);
}

export default function CouncilView() {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('council');
  useFilePreviewChips();
  const [query, setQuery] = useState('');
  const [stage, setStage] = useState<Stage>('idle');
  const [members, setMembers] = useState<MemberState[]>([]);
  const [order, setOrder] = useState<string[]>([]);
  const [activeTab, setActiveTab] = useState<string | null>(null);
  const [stage2, setStage2] = useState<CouncilStage2Result[]>([]);
  const [metadata, setMetadata] = useState<CouncilMetadata | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [chairmanText, setChairmanText] = useState('');
  const [chairman, setChairman] = useState<{ provider: EngineKind; model: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ranQuery, setRanQuery] = useState('');
  const abortRef = useRef<AbortController | null>(null);

  // Pre-run roster picker.
  const [providers, setProviders] = useState<CouncilProviderInfo[] | null>(null);
  const [providersError, setProvidersError] = useState<string | null>(null);
  const [picks, setPicks] = useState<Record<string, { on: boolean; model: string }>>({});
  const [chairmanPick, setChairmanPick] = useState<EngineKind | null>(null);

  const running = stage === 'stage1' || stage === 'stage2' || stage === 'stage3';

  // Load the live provider/model catalog once so the user can choose who sits on
  // the council before running. Providers that aren't connected come back
  // `available: false` and are shown disabled.
  const loadProviders = useCallback(() => {
    let cancelled = false;
    setProviders(null);
    setProvidersError(null);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20_000);
    fetch('/api/council/models', {
      signal: ctrl.signal,
      headers: { 'x-cortex-meta-model-api': '1' },
    })
      .then((r) => r.json())
      .then((data) => {
        if (cancelled) return;
        if (data?.error) throw new Error(data.error);
        const provs: CouncilProviderInfo[] = Array.isArray(data.providers) ? data.providers : [];
        const saved = data.saved ?? { members: [], chairman: null };
        const init: Record<string, { on: boolean; model: string }> = {};
        for (const p of provs) {
          const on = p.available && (saved.members?.length ? saved.members.includes(p.provider) : true);
          init[p.provider] = { on, model: p.activeModel || p.models[0]?.value || '' };
        }
        setProviders(provs);
        setPicks(init);
        const firstOn = provs.find((p) => init[p.provider]?.on)?.provider ?? null;
        const chair = saved.chairman && init[saved.chairman]?.on ? saved.chairman
          : data.defaultProvider && init[data.defaultProvider]?.on ? data.defaultProvider
          : firstOn;
        setChairmanPick(chair);
      })
      .catch((e) => {
        if (cancelled) return;
        setProviders([]);
        setProvidersError(e?.name === 'AbortError' ? 'Loading providers timed out.' : (e?.message || 'Could not load providers.'));
      })
      .finally(() => clearTimeout(timer));
    return () => { cancelled = true; ctrl.abort(); clearTimeout(timer); };
  }, []);

  useEffect(() => loadProviders(), [loadProviders]);

  const selectedProviders = (providers ?? []).filter((p) => p.available && picks[p.provider]?.on);
  const selectedCount = selectedProviders.length;
  // Chairman falls back to the first selected member if the picked one was unchecked.
  const effectiveChair = chairmanPick && picks[chairmanPick]?.on ? chairmanPick : selectedProviders[0]?.provider ?? null;

  const toggleProvider = (provider: EngineKind) =>
    setPicks((prev) => ({ ...prev, [provider]: { ...prev[provider], on: !prev[provider]?.on } }));
  const setModel = (provider: EngineKind, model: string) =>
    setPicks((prev) => ({ ...prev, [provider]: { ...prev[provider], model } }));

  const labelForMember = useCallback(
    (memberId: string): string => {
      const idx = order.indexOf(memberId);
      return idx >= 0 ? `Response ${LETTERS[idx] ?? '?'}` : 'Response ?';
    },
    [order],
  );

  const reset = () => {
    setMembers([]);
    setOrder([]);
    setActiveTab(null);
    setStage2([]);
    setMetadata(null);
    setRevealed(false);
    setChairmanText('');
    setChairman(null);
    setError(null);
  };

  const handleEvent = useCallback((event: CouncilStreamEvent) => {
    switch (event.type) {
      case 'roster':
        setMembers(event.members.map((m) => ({ ...m, text: '', done: false })));
        break;
      case 'stage1_delta':
        setStage('stage1');
        setMembers((prev) => prev.map((m) => (m.id === event.memberId ? { ...m, text: m.text + event.text } : m)));
        break;
      case 'stage1_done':
        setMembers((prev) =>
          prev.map((m) => (m.id === event.result.memberId ? { ...m, text: event.result.response, done: true } : m)));
        setOrder((prev) => (prev.includes(event.result.memberId) ? prev : [...prev, event.result.memberId]));
        setActiveTab((cur) => cur ?? event.result.memberId);
        break;
      case 'stage1_error':
        setMembers((prev) => prev.map((m) => (m.id === event.memberId ? { ...m, done: true, error: event.error } : m)));
        break;
      case 'stage2_delta':
        setStage('stage2');
        break;
      case 'stage2_done':
        setStage2(event.results);
        setMetadata(event.metadata);
        setRevealed(true);
        break;
      case 'stage3_delta':
        setStage('stage3');
        setChairmanText((prev) => prev + event.text);
        break;
      case 'stage3_done':
        setChairmanText(event.result.response);
        setChairman({ provider: event.result.provider, model: event.result.model });
        break;
      case 'done':
        setStage('done');
        break;
      case 'error':
        setError(event.error);
        setStage('error');
        break;
    }
  }, []);

  const run = useCallback(async () => {
    const q = query.trim();
    const members = selectedProviders.map((p) => ({ provider: p.provider, model: picks[p.provider]?.model }));
    // When the picker loaded, require an explicit selection. When it failed to
    // load, fall back to the server's default roster (send no selection).
    const pickerReady = providers !== null && providers.length > 0;
    if (!q || running || (pickerReady && members.length === 0)) return;
    reset();
    setRanQuery(q);
    setStage('stage1');
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const res = await fetch('/api/council', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-cortex-meta-model-api': '1',
        },
        body: JSON.stringify(pickerReady ? { query: q, selection: { members, chairman: effectiveChair } } : { query: q }),
        signal: controller.signal,
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error || `Request failed (${res.status})`);
      }
      await readNdjson(res, handleEvent);
    } catch (e: any) {
      if (e?.name === 'AbortError') {
        setStage((s) => (s === 'done' ? s : 'idle'));
      } else {
        setError(e?.message || 'Council run failed.');
        setStage('error');
      }
    } finally {
      abortRef.current = null;
    }
  }, [query, running, handleEvent, selectedProviders, picks, effectiveChair, providers]);

  const stop = () => abortRef.current?.abort();

  // Hand off to the normal chat: open a fresh session with the chosen provider,
  // seeded with the council question + the answer the user wants to build on, so
  // they can keep the conversation going with full tools and persistence.
  const continueInChat = useCallback((provider: EngineKind, model: string, answer: string) => {
    const q = ranQuery.trim();
    const text = `I asked a council of AI models this question:\n\n"${q}"\n\nHere is the answer I want to continue from (${providerLabel(provider)}):\n\n${answer}\n\nPlease continue helping me with this.`;
    try {
      sessionStorage.setItem('cortex.council.continue', JSON.stringify({ provider, model, text }));
    } catch { /* storage may be unavailable; navigation below still selects the provider */ }
    window.location.href = '/';
  }, [ranQuery]);

  const aggregate = metadata?.aggregateRankings ?? [];
  const activeMember = members.find((m) => m.id === activeTab) ?? null;
  const answered = members.filter((m) => m.done && !m.error).length;
  const anyStreaming = members.some((m) => m.text && !m.done);
  const convening = stage === 'stage1' && !anyStreaming && answered === 0 && members.length > 0;

  // Stage rail state.
  const stageStatus = (s: 1 | 2 | 3): 'pending' | 'active' | 'done' => {
    if (s === 1) return stage === 'stage1' ? 'active' : (answered > 0 || stage2.length > 0 || stage === 'done') ? 'done' : 'pending';
    if (s === 2) return stage === 'stage2' ? 'active' : (stage2.length > 0 || chairmanText || stage === 'done') ? 'done' : 'pending';
    return stage === 'stage3' ? 'active' : (stage === 'done' && chairmanText) ? 'done' : 'pending';
  };

  const maxRank = Math.max(2, aggregate.length);

  return (
    <div className="cv-root">
      <style>{CSS}</style>
      <div className="cv-shell">
        <header className="cv-header">
          <Link href="/" prefetch className="cv-back" title={t("backToSessions")} aria-label={t("backToSessions")}>
            <ArrowLeft size={16} strokeWidth={2.2} />
          </Link>
          <div className="cv-badge"><Landmark size={20} strokeWidth={2.1} /></div>
          <div>
            <h1 className="cv-title">{t("council")}</h1>
            <p className="cv-subtitle">
              Ask every local provider, let them rank each other blind, then a chairman synthesizes one answer.
            </p>
          </div>
        </header>

        <div className="cv-roster">
          <div className="cv-roster-head">
            <Users size={15} strokeWidth={2.2} />
            <span>{t("councilMembers")}</span>
            {providers && <span className="cv-roster-count">{selectedCount} selected</span>}
          </div>

          {providers === null ? (
            <div className="cv-roster-loading">
              <span className="cv-pulse-dot" style={{ background: 'var(--cortex-accent)' }} />
              Detecting connected providers<span className="cv-dots"><i>.</i><i>.</i><i>.</i></span>
            </div>
          ) : providers.length === 0 ? (
            <div className="cv-roster-empty">
              {providersError ?? 'No providers found.'}{' '}
              <button type="button" className="cv-retry" onClick={() => loadProviders()}>{t("retry")}</button>
            </div>
          ) : (
            <>
            <div className="cv-roster-grid">
              {providers.map((p) => {
                const pick = picks[p.provider];
                const on = !!pick?.on && p.available;
                return (
                  <div
                    key={p.provider}
                    className={`cv-prov${!p.available ? ' cv-prov-off' : ''}${on ? ' cv-prov-on' : ''}`}
                    style={on ? { '--pc': providerColor(p.provider) } as any : undefined}
                  >
                    <label className="cv-prov-top">
                      <input
                        type="checkbox"
                        checked={on}
                        disabled={!p.available || running}
                        onChange={() => toggleProvider(p.provider)}
                      />
                      <span className="cv-prov-mark" style={{ color: providerColor(p.provider) }}>{providerMark(p.provider)}</span>
                      <span className="cv-prov-name">{providerLabel(p.provider)}</span>
                      {effectiveChair === p.provider && on && <span className="cv-chair-badge">{t("chair")}</span>}
                      {!p.available && <span className="cv-prov-reason">{p.reason || ui('notAvailable')}</span>}
                    </label>
                    {on && p.models.length > 0 && (
                      <select
                        className="cv-prov-model"
                        aria-label={ui('valueModel', { value: providerLabel(p.provider) })}
                        value={pick.model}
                        disabled={running}
                        onChange={(e) => setModel(p.provider, e.target.value)}
                      >
                        {p.models.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                      </select>
                    )}
                  </div>
                );
              })}
            </div>
            {selectedCount > 0 && (
              <div className="cv-chair-row">
                <span className="cv-chair-label">{t("chairmanSynthesizes")}</span>
                <select
                  className="cv-prov-model cv-chair-select"
                  value={effectiveChair ?? ''}
                  disabled={running}
                  onChange={(e) => setChairmanPick(e.target.value as EngineKind)}
                >
                  {selectedProviders.map((p) => (
                    <option key={p.provider} value={p.provider}>{providerLabel(p.provider)}</option>
                  ))}
                </select>
              </div>
            )}
            </>
          )}
        </div>

        <div className={`cv-composer${running ? ' cv-composer-busy' : ''}`}>
          <textarea
            className="cv-textarea"
            placeholder={t("askCouncilPlaceholder")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); void run(); }
            }}
            disabled={running}
            rows={3}
          />
          {running ? (
            <button type="button" className="cv-btn cv-btn-stop" onClick={stop}>
              <Square size={15} strokeWidth={2.6} fill="currentColor" /> {ui('stop')}
            </button>
          ) : (
            <button
              type="button"
              className="cv-btn"
              onClick={() => void run()}
              disabled={!query.trim() || (providers !== null && providers.length > 0 && selectedCount === 0)}
            >
              <Send size={15} strokeWidth={2.4} /> {ui('convene')}
            </button>
          )}
        </div>

        {(running || stage === 'done') && (
          <div className="cv-rail">
            {([1, 2, 3] as const).map((s, i) => {
              const st = stageStatus(s);
              const names = ['Answers', 'Rankings', 'Synthesis'];
              return (
                <div key={s} className="cv-rail-item">
                  <span className={`cv-rail-dot cv-rail-${st}`}>{st === 'done' ? '✓' : s}</span>
                  <span className={`cv-rail-label${st === 'active' ? ' cv-rail-label-active' : ''}`}>{names[s - 1]}</span>
                  {i < 2 && <span className={`cv-rail-line${st === 'done' ? ' cv-rail-line-done' : ''}`} />}
                </div>
              );
            })}
          </div>
        )}

        {error && <div className="cv-error cv-fade">{error}</div>}

        {members.length > 0 && (
          <section className="cv-section cv-fade">
            <div className="cv-stage-head">
              <span className="cv-stage-num">1</span>
              <h2 className="cv-stage-title">{t("memberAnswers")}</h2>
              {answered > 0 && <span className="cv-count">{answered} responded</span>}
            </div>

            {convening ? (
              <div className="cv-convene">
                <div className="cv-avatars">
                  {members.map((m, i) => (
                    <span
                      key={m.id}
                      className="cv-avatar cv-float"
                      style={{ color: providerColor(m.provider), animationDelay: `${i * 0.15}s` }}
                    >
                      {providerMark(m.provider)}
                    </span>
                  ))}
                </div>
                <div className="cv-convene-text">{t("councilConvening")}<span className="cv-dots"><i>.</i><i>.</i><i>.</i></span></div>
              </div>
            ) : (
              <>
                <div className="cv-tabs">
                  {members.map((m) => {
                    const label = labelForMember(m.id);
                    const name = revealed ? providerLabel(m.provider) : label;
                    const streaming = !!m.text && !m.done;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setActiveTab(m.id)}
                        className={`cv-tab${activeTab === m.id ? ' cv-tab-active' : ''}${m.error ? ' cv-tab-failed' : ''}`}
                        style={activeTab === m.id && !m.error ? { '--pc': providerColor(m.provider) } as any : undefined}
                      >
                        {revealed && <span className="cv-tab-mark" style={{ color: providerColor(m.provider) }}>{providerMark(m.provider)}</span>}
                        {name}
                        {streaming && <span className="cv-typing"><i /><i /><i /></span>}
                        {m.error && <span className="cv-tab-err">{t("failed")}</span>}
                      </button>
                    );
                  })}
                </div>

                {activeMember && (
                  <article className="cv-card cv-fade" style={{ '--pc': providerColor(activeMember.provider) } as any}>
                    <div className="cv-card-meta">
                      {revealed ? (
                        <>
                          <span className="cv-card-mark" style={{ color: providerColor(activeMember.provider) }}>
                            {providerMark(activeMember.provider)}
                          </span>
                          {`${providerLabel(activeMember.provider)} · ${activeMember.model}`}
                        </>
                      ) : (
                        labelForMember(activeMember.id)
                      )}
                    </div>
                    {activeMember.error ? (
                      <div className="cv-error">{activeMember.error}</div>
                    ) : activeMember.text ? (
                      <div className="cv-prose">
                        {formatText(activeMember.text, false, { streaming: !activeMember.done })}
                        {!activeMember.done && <span className="cv-cursor" />}
                      </div>
                    ) : (
                      <ThinkingShimmer provider={activeMember.provider} />
                    )}
                    {revealed && activeMember.done && !activeMember.error && !!activeMember.text && (
                      <button
                        type="button"
                        className="cv-continue"
                        onClick={() => continueInChat(activeMember.provider, activeMember.model, activeMember.text)}
                      >
                        <MessageSquare size={13} strokeWidth={2.3} /> {ui('continueWith')} {providerLabel(activeMember.provider)}
                      </button>
                    )}
                  </article>
                )}
              </>
            )}
          </section>
        )}

        {(stage2.length > 0 || aggregate.length > 0) && (
          <section className="cv-section cv-fade">
            <div className="cv-stage-head">
              <span className="cv-stage-num">2</span>
              <h2 className="cv-stage-title">{t("peerRankings")}</h2>
            </div>

            {aggregate.length > 0 && (
              <div className="cv-board">
                {aggregate.map((entry: CouncilAggregateEntry, i) => {
                  const fill = ((maxRank - entry.averageRank + 1) / maxRank) * 100;
                  return (
                    <div key={entry.memberId} className="cv-board-row cv-fade" style={{ animationDelay: `${i * 0.06}s` }}>
                      <span className={`cv-medal cv-medal-${i + 1 <= 3 ? i + 1 : 'n'}`}>#{i + 1}</span>
                      <span className="cv-board-mark" style={{ color: providerColor(entry.provider) }}>
                        {providerMark(entry.provider)}
                      </span>
                      <span className="cv-board-name">
                        {providerLabel(entry.provider)} <span className="cv-faint">· {entry.model}</span>
                      </span>
                      <span className="cv-board-bar">
                        <span
                          className="cv-board-fill"
                          style={{ width: `${fill}%`, background: providerColor(entry.provider) }}
                        />
                      </span>
                      <span className="cv-board-score">avg {entry.averageRank}</span>
                    </div>
                  );
                })}
              </div>
            )}

            <details className="cv-details">
              <summary className="cv-summary">{ui('reviewerCritiques')}{stage2.length})</summary>
              {stage2.map((r) => (
                <article key={r.memberId} className="cv-card" style={{ '--pc': providerColor(r.provider) } as any}>
                  <div className="cv-card-meta">
                    <span className="cv-card-mark" style={{ color: providerColor(r.provider) }}>{providerMark(r.provider)}</span>
                    {providerLabel(r.provider)} · {r.model}
                  </div>
                  <div className="cv-prose">{formatText(r.ranking)}</div>
                </article>
              ))}
            </details>
          </section>
        )}

        {(chairmanText || stage === 'stage3') && (
          <section className="cv-section cv-fade">
            <div className="cv-stage-head">
              <span className="cv-stage-num">3</span>
              <h2 className="cv-stage-title">{t("chairmanSynthesis")}</h2>
            </div>
            <article className="cv-chair">
              <div className="cv-chair-inner">
                {chairman && (
                  <div className="cv-card-meta">
                    <span className="cv-card-mark" style={{ color: providerColor(chairman.provider) }}>{providerMark(chairman.provider)}</span>
                    {providerLabel(chairman.provider)} · {chairman.model}
                  </div>
                )}
                {chairmanText ? (
                  <div className="cv-prose">
                    {formatText(chairmanText, false, { streaming: stage === 'stage3' })}
                    {stage === 'stage3' && <span className="cv-cursor" />}
                  </div>
                ) : (
                  <ThinkingShimmer provider={chairman?.provider ?? 'claude'} label={ui('synthesizingTheCouncilSVerdict')} />
                )}
                {chairman && !!chairmanText && stage !== 'stage3' && (
                  <button
                    type="button"
                    className="cv-continue cv-continue-primary"
                    onClick={() => continueInChat(chairman.provider, chairman.model, chairmanText)}
                  >
                    <MessageSquare size={14} strokeWidth={2.3} /> {ui('continueThisConversationInChat')}
                  </button>
                )}
              </div>
            </article>
          </section>
        )}
      </div>
    </div>
  );
}

function ThinkingShimmer({ provider, label }: { provider: EngineKind; label?: string }) {
  const ui = useTranslations('interfaceLabels');
  return (
    <div className="cv-think">
      <div className="cv-think-head" style={{ color: providerColor(provider) }}>
        <span className="cv-pulse-dot" style={{ background: providerColor(provider) }} />
        {label ?? ui('reasoning')}<span className="cv-dots"><i>.</i><i>.</i><i>.</i></span>
      </div>
      <div className="cv-shimmer" style={{ width: '92%' }} />
      <div className="cv-shimmer" style={{ width: '78%' }} />
      <div className="cv-shimmer" style={{ width: '85%' }} />
    </div>
  );
}

const CSS = `
.cv-root { height: 100%; width: 100%; overflow-y: auto; background:
  radial-gradient(120% 60% at 50% -10%, color-mix(in srgb, var(--cortex-accent) 12%, transparent) 0%, transparent 60%),
  var(--cortex-bg); color: var(--cortex-text); }
.cv-shell { max-width: 880px; margin: 0 auto; padding: 28px 20px 120px; }

.cv-header { display: flex; align-items: center; gap: 14px; margin-bottom: 22px; }
.cv-back { display: inline-flex; align-items: center; justify-content: center; width: 34px; height: 34px;
  border-radius: 10px; color: var(--cortex-text-muted); border: 1px solid rgba(var(--cortex-line), 0.15);
  text-decoration: none; flex-shrink: 0; transition: all .15s; }
.cv-back:hover { color: var(--cortex-text); border-color: var(--cortex-accent); }
.cv-badge { display: inline-flex; align-items: center; justify-content: center; width: 42px; height: 42px;
  border-radius: 12px; background: var(--cortex-accent-grad); color: #04150d; flex-shrink: 0;
  box-shadow: 0 6px 20px -8px var(--cortex-accent); }
.cv-title { font-size: 22px; font-weight: 800; margin: 0; letter-spacing: -.02em; }
.cv-subtitle { font-size: 13px; color: var(--cortex-text-muted); margin: 3px 0 0; }

.cv-roster { border: 1px solid rgba(var(--cortex-line), 0.15); border-radius: 16px; padding: 14px 16px; margin-bottom: 12px;
  background: color-mix(in srgb, var(--cortex-surface) 60%, transparent); }
.cv-roster-head { display: flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 700;
  color: var(--cortex-text-muted); margin-bottom: 12px; }
.cv-roster-count { margin-left: auto; font-size: 12px; font-weight: 600; color: var(--cortex-accent); }
.cv-roster-loading { display: flex; align-items: center; gap: 9px; font-size: 13px; color: var(--cortex-text-muted); padding: 6px 2px; }
.cv-roster-empty { font-size: 13px; color: var(--cortex-text-muted); padding: 6px 2px; }
.cv-retry { border: 1px solid rgba(var(--cortex-line), 0.15); background: var(--cortex-surface); color: var(--cortex-text);
  border-radius: 8px; padding: 4px 12px; font-size: 12.5px; font-weight: 600; cursor: pointer; margin-left: 4px; }
.cv-retry:hover { border-color: var(--cortex-accent); }
.cv-roster-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 8px; }
.cv-prov { border: 1px solid rgba(var(--cortex-line), 0.15); border-radius: 11px; padding: 9px 11px; background: var(--cortex-surface);
  transition: border-color .15s, background .15s; }
.cv-prov-on { border-color: var(--pc, var(--cortex-accent)); background: color-mix(in srgb, var(--pc, var(--cortex-accent)) 9%, var(--cortex-surface)); }
.cv-prov-off { opacity: .5; }
.cv-prov-top { display: flex; align-items: center; gap: 8px; cursor: pointer; font-size: 13.5px; font-weight: 600; }
.cv-prov-off .cv-prov-top { cursor: not-allowed; }
.cv-prov-top input { accent-color: var(--pc, var(--cortex-accent)); width: 15px; height: 15px; cursor: inherit; }
.cv-prov-mark { display: inline-flex; }
.cv-prov-name { color: var(--cortex-text); }
.cv-prov-reason { margin-left: auto; font-size: 10.5px; font-weight: 600; text-transform: uppercase;
  letter-spacing: .04em; color: var(--cortex-text-faint); }
.cv-chair-badge { margin-left: auto; font-size: 10px; font-weight: 800; text-transform: uppercase; letter-spacing: .05em;
  color: #04150d; background: var(--cortex-accent-grad); padding: 2px 7px; border-radius: 999px; }
.cv-prov-model { margin-top: 8px; width: 100%; padding: 6px 8px; border-radius: 8px; border: 1px solid rgba(var(--cortex-line), 0.15);
  background: var(--cortex-bg); color: var(--cortex-text); font-size: 12.5px; font-family: inherit; cursor: pointer; }
.cv-prov-model:disabled { opacity: .6; cursor: not-allowed; }
.cv-chair-row { display: flex; align-items: center; gap: 10px; margin-top: 12px; padding-top: 12px;
  border-top: 1px solid rgba(var(--cortex-line), 0.15); }
.cv-chair-label { font-size: 12.5px; font-weight: 600; color: var(--cortex-text-muted); }
.cv-chair-select { margin-top: 0; width: auto; min-width: 150px; }

.cv-composer { display: flex; gap: 10px; align-items: flex-end; padding: 8px; border-radius: 16px;
  border: 1px solid rgba(var(--cortex-line), 0.15); background: var(--cortex-surface); transition: border-color .2s, box-shadow .2s; }
.cv-composer:focus-within { border-color: var(--cortex-accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--cortex-accent) 18%, transparent); }
.cv-composer-busy { border-color: color-mix(in srgb, var(--cortex-accent) 45%, rgba(var(--cortex-line), 0.15)); animation: cvBreathe 2.4s ease-in-out infinite; }
.cv-textarea { flex: 1; resize: vertical; padding: 8px 10px; border: none; background: transparent;
  color: var(--cortex-text); font-size: 14px; font-family: inherit; line-height: 1.55; outline: none; }
.cv-btn { display: inline-flex; align-items: center; gap: 7px; padding: 11px 18px; border-radius: 11px;
  border: none; background: var(--cortex-accent-grad); color: #04150d; font-size: 14px; font-weight: 700;
  cursor: pointer; flex-shrink: 0; transition: transform .1s, filter .15s; box-shadow: 0 6px 18px -8px var(--cortex-accent); }
.cv-btn:hover:not(:disabled) { filter: brightness(1.06); transform: translateY(-1px); }
.cv-btn:disabled { opacity: .45; cursor: not-allowed; }
.cv-btn-stop { background: var(--cortex-danger); color: #fff; box-shadow: none; }

.cv-rail { display: flex; align-items: center; gap: 6px; margin: 20px 2px 4px; }
.cv-rail-item { display: flex; align-items: center; gap: 8px; }
.cv-rail-dot { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px;
  border-radius: 50%; font-size: 12px; font-weight: 800; flex-shrink: 0; border: 1.5px solid rgba(var(--cortex-line), 0.15);
  color: var(--cortex-text-faint); background: var(--cortex-surface); transition: all .3s; }
.cv-rail-active { border-color: var(--cortex-accent); color: var(--cortex-accent);
  box-shadow: 0 0 0 4px color-mix(in srgb, var(--cortex-accent) 16%, transparent); animation: cvPulse 1.4s ease-in-out infinite; }
.cv-rail-done { border-color: var(--cortex-accent); background: var(--cortex-accent-grad); color: #04150d; }
.cv-rail-label { font-size: 12.5px; font-weight: 600; color: var(--cortex-text-muted); }
.cv-rail-label-active { color: var(--cortex-text); }
.cv-rail-line { width: 34px; height: 2px; border-radius: 2px; background: rgba(var(--cortex-line), 0.15); margin: 0 2px; transition: background .3s; }
.cv-rail-line-done { background: var(--cortex-accent); }

.cv-section { margin-top: 28px; }
.cv-stage-head { display: flex; align-items: center; gap: 10px; margin-bottom: 14px; }
.cv-stage-num { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px;
  border-radius: 8px; font-size: 13px; font-weight: 800; background: color-mix(in srgb, var(--cortex-accent) 16%, transparent);
  color: var(--cortex-accent); }
.cv-stage-title { font-size: 16px; font-weight: 700; margin: 0; letter-spacing: -.01em; }
.cv-count { font-size: 12px; font-weight: 600; color: var(--cortex-text-muted); margin-left: auto; }

.cv-tabs { display: flex; flex-wrap: wrap; gap: 7px; margin-bottom: 14px; }
.cv-tab { display: inline-flex; align-items: center; gap: 7px; padding: 7px 13px; border-radius: 10px;
  border: 1px solid rgba(var(--cortex-line), 0.15); background: var(--cortex-surface); color: var(--cortex-text-muted);
  font-size: 13px; font-weight: 600; cursor: pointer; transition: all .15s; }
.cv-tab:hover { color: var(--cortex-text); }
.cv-tab-active { border-color: var(--pc, var(--cortex-accent)); color: var(--cortex-text);
  background: color-mix(in srgb, var(--pc, var(--cortex-accent)) 12%, var(--cortex-surface)); }
.cv-tab-mark { display: inline-flex; }
.cv-tab-failed { opacity: .55; }
.cv-tab-err { color: var(--cortex-danger); font-size: 10.5px; font-weight: 700; text-transform: uppercase; letter-spacing: .04em; }

.cv-card { position: relative; border: 1px solid rgba(var(--cortex-line), 0.15); border-radius: 14px; padding: 18px 18px 18px 20px;
  background: var(--cortex-surface); margin-bottom: 10px; overflow: hidden; }
.cv-card::before { content: ''; position: absolute; left: 0; top: 0; bottom: 0; width: 3px;
  background: var(--pc, var(--cortex-accent)); opacity: .8; }
.cv-card-meta { display: flex; align-items: center; gap: 7px; font-size: 12.5px; font-weight: 700;
  color: var(--cortex-text-muted); margin-bottom: 10px; }
.cv-card-mark { display: inline-flex; }
.cv-prose { font-size: 14px; line-height: 1.65; word-break: break-word; }
.cv-prose p { margin: 0 0 10px; }
.cv-faint { color: var(--cortex-text-faint); font-weight: 500; }

.cv-cursor { display: inline-block; width: 8px; height: 1.05em; vertical-align: text-bottom; margin-left: 2px;
  background: var(--cortex-accent); border-radius: 1px; animation: cvBlink 1s step-end infinite; }

.cv-convene { display: flex; flex-direction: column; align-items: center; gap: 16px; padding: 34px 0 26px;
  border: 1px dashed rgba(var(--cortex-line), 0.15); border-radius: 14px; }
.cv-avatars { display: flex; gap: 10px; }
.cv-avatar { display: inline-flex; align-items: center; justify-content: center; width: 40px; height: 40px;
  border-radius: 12px; border: 1px solid rgba(var(--cortex-line), 0.15); background: var(--cortex-surface); }
.cv-convene-text { font-size: 13.5px; font-weight: 600; color: var(--cortex-text-muted); }

.cv-think { padding: 4px 0; }
.cv-think-head { display: flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 700; margin-bottom: 12px; }
.cv-pulse-dot { width: 8px; height: 8px; border-radius: 50%; animation: cvPulse 1.2s ease-in-out infinite; }
.cv-shimmer { height: 11px; border-radius: 6px; margin-bottom: 9px;
  background: linear-gradient(90deg, rgba(var(--cortex-line), 0.15) 25%, color-mix(in srgb, var(--cortex-text-muted) 22%, rgba(var(--cortex-line), 0.15)) 50%, rgba(var(--cortex-line), 0.15) 75%);
  background-size: 200% 100%; animation: cvShimmer 1.5s linear infinite; }

.cv-typing { display: inline-flex; gap: 3px; align-items: center; }
.cv-typing i { width: 4px; height: 4px; border-radius: 50%; background: currentColor; opacity: .5; animation: cvBounce 1s infinite; }
.cv-typing i:nth-child(2) { animation-delay: .15s; }
.cv-typing i:nth-child(3) { animation-delay: .3s; }
.cv-dots i { animation: cvBlink 1.2s infinite; }
.cv-dots i:nth-child(2) { animation-delay: .2s; }
.cv-dots i:nth-child(3) { animation-delay: .4s; }

.cv-board { border: 1px solid rgba(var(--cortex-line), 0.15); border-radius: 14px; overflow: hidden; margin-bottom: 12px; }
.cv-board-row { display: flex; align-items: center; gap: 12px; padding: 12px 16px; background: var(--cortex-surface); }
.cv-board-row + .cv-board-row { border-top: 1px solid rgba(var(--cortex-line), 0.15); }
.cv-medal { font-weight: 800; font-size: 13px; width: 30px; color: var(--cortex-text-faint); }
.cv-medal-1 { color: #f5c518; } .cv-medal-2 { color: #c4cbd4; } .cv-medal-3 { color: #cd7f32; }
.cv-board-mark { display: inline-flex; }
.cv-board-name { font-size: 14px; font-weight: 700; white-space: nowrap; }
.cv-board-bar { flex: 1; height: 7px; border-radius: 4px; background: rgba(var(--cortex-line), 0.15); overflow: hidden; min-width: 40px; }
.cv-board-fill { display: block; height: 100%; border-radius: 4px; animation: cvGrow .6s ease-out; }
.cv-board-score { font-size: 12.5px; color: var(--cortex-text-muted); font-variant-numeric: tabular-nums; }

.cv-details { margin-top: 6px; }
.cv-summary { cursor: pointer; font-size: 13px; font-weight: 600; color: var(--cortex-text-muted); margin-bottom: 10px; }
.cv-summary:hover { color: var(--cortex-text); }

.cv-chair { position: relative; border-radius: 16px; padding: 1.5px; margin-top: 2px;
  background: linear-gradient(120deg, var(--cortex-accent), color-mix(in srgb, var(--cortex-purple) 70%, var(--cortex-accent)), var(--cortex-accent));
  background-size: 200% 200%; animation: cvGlow 4s ease infinite; box-shadow: 0 10px 40px -18px var(--cortex-accent); }
.cv-chair-inner { border-radius: 15px; padding: 20px; background: var(--cortex-surface); }

.cv-error { border: 1px solid var(--cortex-danger); background: color-mix(in srgb, var(--cortex-danger) 12%, transparent);
  color: var(--cortex-danger-strong); border-radius: 11px; padding: 11px 15px; font-size: 13px; }

.cv-continue { display: inline-flex; align-items: center; gap: 7px; margin-top: 14px; padding: 8px 14px;
  border-radius: 10px; border: 1px solid rgba(var(--cortex-line), 0.15); background: var(--cortex-surface);
  color: var(--cortex-text); font-size: 13px; font-weight: 600; cursor: pointer; transition: all .15s; }
.cv-continue:hover { border-color: var(--cortex-accent); color: var(--cortex-accent); }
.cv-continue-primary { background: var(--cortex-accent-grad); color: #04150d; border: none;
  box-shadow: 0 6px 18px -8px var(--cortex-accent); }
.cv-continue-primary:hover { color: #04150d; filter: brightness(1.06); }

.cv-fade { animation: cvFadeUp .35s ease both; }

@keyframes cvBlink { 0%, 50% { opacity: 1; } 50.01%, 100% { opacity: 0; } }
@keyframes cvPulse { 0%, 100% { transform: scale(1); opacity: 1; } 50% { transform: scale(1.35); opacity: .55; } }
@keyframes cvBounce { 0%, 100% { transform: translateY(0); opacity: .4; } 50% { transform: translateY(-3px); opacity: 1; } }
@keyframes cvShimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }
@keyframes cvFadeUp { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
@keyframes cvGrow { from { width: 0 !important; } }
@keyframes cvGlow { 0%, 100% { background-position: 0% 50%; } 50% { background-position: 100% 50%; } }
@keyframes cvFloat { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-6px); } }
@keyframes cvBreathe { 0%, 100% { box-shadow: 0 0 0 0 transparent; } 50% { box-shadow: 0 0 0 3px color-mix(in srgb, var(--cortex-accent) 14%, transparent); } }
.cv-float { animation: cvFloat 2s ease-in-out infinite; }
`;
