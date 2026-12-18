'use client';

import { normalizeComputerBackend } from '@/lib/computer-backend';
import { useComputerBackend } from '@/components/computer-backend/useComputerBackend';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import ChatView from '@/components/ChatView';
import type { ChatMessage } from '@/lib/types';
import { ENGINE_KINDS, type ApprovalUiDecision, type EngineKind } from '@/lib/engines/types';
import {
  chatHudAssistantBrandForProvider,
  chatHudSourceForProvider,
  isChatHudSessionTarget,
  resolveChatHudComputerControlOnOpen,
  type ChatHudTarget,
} from '@/lib/chat-hud';
import { useChatHudHandoff } from './useChatHudHandoff';
import ChatHudComputerUse from './ChatHudComputerUse';
import { useChatHudBandState } from './useChatHudBandState';
import { useChatHudComposerDrag } from './useChatHudComposerDrag';
import { useLiveTurnObserver } from '@/components/secondary-chat/useLiveTurnObserver';
import { useChatHudClickThrough } from './useChatHudClickThrough';
import type { PendingApprovalShape } from '@/lib/session-stream-events';
import type { RealtimeExecutorThreadStarted } from '@/lib/voice/codex-realtime-client';
import { parseAskUserQuestions } from '@/lib/ask-user-question';
import { useHudTypedTurn } from './useHudTypedTurn';
import { mergeTurnTranscript } from '@/components/secondary-chat/mergeTurnTranscript';
import { secondaryTurnError } from '@/components/secondary-chat/turn-state';
import { useChatLockSurfaceFocus } from '@/components/chat-lock/useChatLockSurfaceFocus';

/**
 * The chat-hud renderer's real chat surface
 * (plans/cortex-chat-hud/03-target-architecture.md §6). Mounts the same
 * `ChatView` the workspace uses via `surface="chat-hud"`, so attachments,
 * skills, permission/model/reasoning controls, approvals, Stop, and steering
 * behave identically — this is deliberately not a lookalike composer.
 *
 * Supports both existing cwd-backed sessions and a provider-only unsaved
 * draft. A draft's first turn uses the ordinary `/api/session/new` NDJSON
 * route, then adopts the returned durable slug/sessionId in this same window.
 */
const PROVIDER_LABELS: Record<EngineKind, string> = {
  claude: 'Claude',
  codex: 'Codex',
  meta: 'Meta',
  local: 'Local',
  antigravity: 'Antigravity',
  grok: 'Grok',
  kimi: 'Kimi',
};

export default function ChatHudShell({ initialTarget }: { initialTarget: ChatHudTarget | null }) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('chatHud');

  const { target, close, retarget } = useChatHudHandoff(initialTarget);
  const durableTarget = isChatHudSessionTarget(target) ? target : null;
  useChatLockSurfaceFocus(durableTarget, close);
  const [responding, setResponding] = useState(false);
  const liveTurn = useLiveTurnObserver(durableTarget, responding);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  // The band's other routes into `engaged` are all incidental to doing
  // something else, and a live voice call has none of them: the composer's
  // textarea is swapped out for the voice stage so it can never take focus,
  // and between turns nothing is responding. This is the one deliberate
  // "show me the conversation" control, and it works in every mode.
  const [transcriptPinned, setTranscriptPinned] = useState(false);
  const shellRef = useRef<HTMLDivElement>(null);
  const switchPanelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!switcherOpen) return undefined;
    const handlePointerDown = (event: PointerEvent) => {
      if (switchPanelRef.current?.contains(event.target as Node)) return;
      setSwitcherOpen(false);
    };
    document.addEventListener('pointerdown', handlePointerDown, true);
    return () => document.removeEventListener('pointerdown', handlePointerDown, true);
  }, [switcherOpen]);

  // app/layout.tsx's pre-paint script sets this before hydration to avoid an
  // opaque flash, but a hydration-mismatch recovery elsewhere in the app can
  // discard that early DOM mutation along with the rest of the pre-hydration
  // tree. Re-assert it from React itself so every CSS rule scoped to
  // `html[data-cortex-window="chat-hud"]` (transparent background, the
  // transcript band cap, hiding ChatView's own header) keeps working even
  // when that recovery fires. Confirmed missing via real Electron testing —
  // without this, the composer renders below the fixed-height window with
  // no scroll region and is completely unreachable.
  useEffect(() => {
    document.documentElement.setAttribute('data-cortex-window', 'chat-hud');
    return () => {
      document.documentElement.removeAttribute('data-cortex-window');
    };
  }, []);
  // The HUD is a desktop-control surface. Clear the side-panel browser's
  // retained selection/page context as soon as it opens so a new HUD prompt
  // cannot be interpreted as a continuation of an unrelated browser task.
  useEffect(() => {
    void fetch('/api/internal-browser', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'clear-context' }),
    }).catch(() => {});
  }, []);
  useChatHudClickThrough(shellRef);
  useChatHudComposerDrag(shellRef);

  const [messages, setMessages] = useState<ChatMessage[] | null>(initialTarget?.draft ? [] : null);
  const [title, setTitle] = useState('');
  const [cwd, setCwd] = useState<string | null>(null);
  const [loading, setLoading] = useState(!initialTarget?.draft);
  const [error, setError] = useState<string | null>(null);
  const [metaReady, setMetaReady] = useState(false);
  // Opening the HUD is the product-level opt-in for Computer on its target.
  // Drafts carry this default into their first turn; durable sessions persist
  // it through the ordinary settings PATCH below. The icon can still turn it
  // off explicitly after entry.
  const [computerControlEnabled, setComputerControlEnabled] = useState<boolean>(
    () => resolveChatHudComputerControlOnOpen(undefined).enabled,
  );
  const adoptingDraftRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/meta-model-api/status', { cache: 'no-store', headers: { 'x-cortex-meta-model-api': '1' } })
      .then((response) => response.json())
      .then((status) => {
        if (!cancelled) setMetaReady(status?.enabled === true && status?.configured === true);
      })
      .catch(() => {
        if (!cancelled) setMetaReady(false);
      });
    return () => { cancelled = true; };
  }, []);

  const sessionUrl = durableTarget
    ? `/api/session/${encodeURIComponent(durableTarget.slug)}/${encodeURIComponent(durableTarget.sessionId)}`
    : null;
  // Per-session backend; a draft keeps the default until it becomes durable.
  const computerBackendState = useComputerBackend(durableTarget, sessionUrl, setError);

  // Load the existing transcript once a target is known — the same GET route
  // the workspace reads, so the HUD's initial view is exactly what main shows.
  useEffect(() => {
    if (target?.draft) {
      setMessages([]);
      setTitle(target.provider === 'meta' ? 'New Meta chat' : `New ${PROVIDER_LABELS[target.provider]} session`);
      setCwd(null);
      setLoading(false);
      setError(null);
      setComputerControlEnabled(resolveChatHudComputerControlOnOpen(undefined).enabled);
      return undefined;
    }
    if (!sessionUrl || !durableTarget) return undefined;
    let cancelled = false;
    const adoptingDraft = adoptingDraftRef.current;
    adoptingDraftRef.current = false;
    if (!adoptingDraft) setLoading(true);
    setError(null);
    fetch(`${sessionUrl}?provider=${encodeURIComponent(durableTarget.provider)}`)
      .then(async (res) => {
        if (!res.ok) throw new Error('Could not load this session.');
        const data = await res.json();
        if (cancelled) return;
        setMessages(Array.isArray(data.messages) ? data.messages : []);
        setTitle(typeof data.title === 'string' ? data.title : durableTarget.slug);
        setCwd(typeof data.cwd === 'string' ? data.cwd : null);
        const computerControl = resolveChatHudComputerControlOnOpen(data.settings?.computerControl);
        setComputerControlEnabled(computerControl.enabled);
        computerBackendState.adopt(normalizeComputerBackend(data.settings?.computerBackend));
        if (computerControl.needsPersist) {
          const update = await fetch(sessionUrl, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ settings: { computerControl: true }, provider: durableTarget.provider }),
          });
          if (!update.ok) {
            setComputerControlEnabled(false);
            throw new Error('Could not enable the Computer capability for this HUD session.');
          }
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Could not load this session.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [sessionUrl, target?.provider, target?.draft, durableTarget?.slug]);

  // A draft has no settings row to PATCH yet, so its toggle is pure local
  // state until the first send carries it into `/api/session/new`. A durable
  // target's toggle always goes through the same PATCH route the main window
  // uses -- optimistic, with a reload of the persisted value if it fails.
  const handleToggleComputerControl = useCallback(
    (next: boolean) => {
      setComputerControlEnabled(next);
      if (!durableTarget || !sessionUrl) return;
      fetch(sessionUrl, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings: { computerControl: next }, provider: durableTarget.provider }),
      })
        .then((res) => {
          if (!res.ok) throw new Error('Could not update the Computer capability');
        })
        .catch(() => {
          setComputerControlEnabled(!next);
          setError('Could not update the Computer capability for this session.');
        });
    },
    [durableTarget, sessionUrl],
  );

  const { handleSendMessage, directState } = useHudTypedTurn({
    target, sessionUrl, computerControlEnabled, observing: liveTurn.observing,
    setResponding, setMessages, setError, adoptingDraftRef, retarget,
  });

  // Voice approvals take precedence over this window's typed owner or its
  // peer observer. Each channel retains its own control endpoint.
  const [realtimeVoiceApproval, setRealtimeVoiceApproval] = useState<PendingApprovalShape | null>(null);
  const pendingApproval = realtimeVoiceApproval ?? (responding ? directState?.pendingApproval : liveTurn.observing ? liveTurn.state?.pendingApproval : null) ?? null;

  const receiveRealtimeVoiceApproval = useCallback(
    (approval: Omit<PendingApprovalShape, 'url'> | null) => {
      if (!approval) {
        setRealtimeVoiceApproval(null);
        return;
      }
      // Same rule handleSendMessage uses: a draft has no durable session
      // route yet, so its first turn (and anything it raises) goes through
      // the draft-creation endpoint instead.
      setRealtimeVoiceApproval({ ...approval, url: target?.draft ? '/api/session/new' : (sessionUrl ?? '/api/session/new') });
    },
    [target?.draft, sessionUrl],
  );

  // Mirrors SessionsApp.tsx's own `decideApproval` — the observer only ever
  // watches the live turn (useLiveTurnObserver's own doc comment: "never
  // calls Stop, steer, or approval endpoints itself"), so nothing previously
  // posted the user's decision anywhere. The band already reacted to a
  // pending approval (`awaitingInput` below) and the assistant's own voice
  // narration could ask the user to look at "that card," but no card was
  // ever wired into ChatView — approve/deny had no way to reach the server.
  const decideApproval = useCallback(
    async (decision: ApprovalUiDecision, answers?: Record<string, string[]>) => {
      const approval = pendingApproval;
      if (!approval) return false;
      const approvalUrl = approval.url.replace(/([?#].*)?$/, '/approval$1');
      try {
        const res = await fetch(approvalUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: approval.id, decision, ...(answers ? { answers } : {}) }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data.ok !== true) throw new Error(data.error || 'Approval could not be resolved');
        if (realtimeVoiceApproval?.id === approval.id) setRealtimeVoiceApproval(null);
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not resolve approval');
        return false;
      }
    },
    [pendingApproval, realtimeVoiceApproval?.id],
  );

  // ChatView gates voice-session adoption on its `conversationKey` having the
  // workspace's own `draft:<provider>:<source>:<id>` shape, and nothing here
  // ever supplied one — so `isDraftAdoption` was always false and the minted
  // executor session was never handed back. The id is stable per draft: a new
  // key would read as navigating away and drop the in-flight call.
  const draftKeyIdRef = useRef<string | null>(null);
  const conversationKey = useMemo(() => {
    if (!target) return null;
    const source = chatHudSourceForProvider(target.provider);
    if (durableTarget) return `${durableTarget.provider}:${source}:${durableTarget.slug}:${durableTarget.sessionId}`;
    if (!draftKeyIdRef.current) draftKeyIdRef.current = String(Date.now());
    return `draft:${target.provider}:${source}:${draftKeyIdRef.current}`;
  }, [target?.provider, target?.draft, durableTarget?.slug, durableTarget?.sessionId]);

  // The voice relay mints its own durable executor session on a draft's first
  // spoken turn. Without adopting it here the HUD stayed a draft, so the next
  // start re-sent the same `draft-voice-<uuid>`, which the server always treats
  // as fresh — every stop/start minted another new session instead of resuming.
  // Mirrors SessionsApp's `adoptRealtimeVoiceThread`: only adopt once the
  // session route can actually read it back, since the announcement can land
  // before the provider's own write is visible.
  const adoptRealtimeVoiceThread = useCallback(
    async (started: RealtimeExecutorThreadStarted): Promise<boolean> => {
      if (!target?.draft || !started.threadId || !started.slug) return false;
      const url = `/api/session/${encodeURIComponent(started.slug)}/${encodeURIComponent(started.threadId)}?provider=${encodeURIComponent(started.provider)}`;
      for (const delayMs of [0, 100, 250, 500]) {
        if (delayMs) await new Promise((resolve) => window.setTimeout(resolve, delayMs));
        const readable = await fetch(url, { cache: 'no-store' })
          .then(async (res) => {
            if (!res.ok) return false;
            const data = await res.json().catch(() => null);
            return !!data && typeof data === 'object' && !data.error;
          })
          .catch(() => false);
        if (!readable) continue;
        adoptingDraftRef.current = true;
        retarget({ provider: started.provider, slug: started.slug, sessionId: started.threadId });
        return true;
      }
      return false;
    },
    [retarget, target?.draft],
  );

  // Only meaningful when the decision came from a *spoken* reply during a
  // realtime voice call (ChatView's own VAD capture), not a card click —
  // same thin id-guarded delegation SessionsApp.tsx uses.
  const decideVoiceApproval = useCallback(
    (id: string, decision: Extract<ApprovalUiDecision, 'allow' | 'deny' | 'approve_all'>) => {
      if (pendingApproval?.id !== id) return false;
      return decideApproval(decision);
    },
    [pendingApproval?.id, decideApproval],
  );

  // Entering mid-turn always yields a usable live view
  // (plans/cortex-chat-hud/README.md "Success criteria"): append the
  // observer's in-progress assistant bubble(s) after the loaded transcript
  // rather than waiting for the turn's `done` before showing anything.
  const displayState = responding ? directState : liveTurn.observing ? liveTurn.state : null;
  const displayMessages = messages && displayState && !liveTurn.replayGap ? mergeTurnTranscript(messages, displayState) : messages;
  useEffect(() => {
    if (!liveTurn.terminalEpoch || !durableTarget || !sessionUrl || responding) return;
    const controller = new AbortController();
    void fetch(sessionUrl + '?provider=' + durableTarget.provider, { cache: 'no-store', signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .then(data => { if (!controller.signal.aborted && Array.isArray(data?.messages)) setMessages(data.messages); })
      .catch(() => {});
    return () => controller.abort();
  }, [liveTurn.terminalEpoch, sessionUrl, durableTarget?.provider, responding]);
  const pendingQuestion = !responding && !liveTurn.observing && !!displayMessages?.some((message) => (
    message.role === 'assistant' && message.toolUses?.some((tool) => tool.name === 'AskUserQuestion' && parseAskUserQuestions(tool.input))
  ));
  useEffect(() => {
    const bridge = (window as unknown as { chatHud?: { setAttention?: (kind: 'approval' | 'question' | null) => Promise<boolean> } }).chatHud;
    const pendingKind = pendingApproval?.kind === 'question' ? 'question' : pendingApproval ? 'approval' : pendingQuestion ? 'question' : null;
    void bridge?.setAttention?.(pendingKind).catch(() => {});
    return () => { void bridge?.setAttention?.(null).catch(() => {}); };
  }, [pendingApproval?.id, pendingQuestion]);

  // A signature of message *content*, not of the fetch/store write that
  // produced it — see useChatHudBandState. Length plus the tail of the last
  // message tracks both new rows and a streaming row growing in place, while
  // a refetch that returns identical content leaves the band alone.
  const lastMessage = displayMessages?.[displayMessages.length - 1];
  const bandSignature = `${displayMessages?.length ?? 0}:${(lastMessage?.text ?? '').slice(-64)}`;
  const bandState = useChatHudBandState({
    signature: bandSignature,
    awaitingInput: !!pendingApproval,
    // Keep the latest user message plus ChatView's thinking/streaming state
    // visible for the entire wait. Without this the 1100ms recent hold expires
    // during a slow reply and collapses exactly the feedback the user needs.
    waitingForReply: responding || liveTurn.observing,
    pinned: transcriptPinned,
  });

  if (!target) {
    return (
      <div data-chat-hud-shell="true" data-chat-hud-band="engaged" ref={shellRef}>
        <p style={{ padding: 16 }}>{t('thisSessionCannotBe')}</p>
      </div>
    );
  }

  return (
    <div data-chat-hud-shell="true" data-chat-hud-band={bandState} data-chat-hud-pinned={transcriptPinned ? 'true' : undefined} ref={shellRef}>
      {/*
        Rendered as a sibling of ChatView, not via `headerActions` — that prop
        lands inside ChatView's own `#chat-header`, which the scoped HUD CSS
        hides outright (plans/cortex-chat-hud/03-target-architecture.md §6
        "hide #chat-header"). A Close button placed inside a hidden header is
        unreachable, confirmed by real testing in the packaged Electron shell.

        The chrome row is a flow sibling above the band rather than absolutely
        positioned: the spotlight shell is bottom-anchored and transparent, so
        an absolutely-placed control would float alone in the empty
        click-through region well away from the visible cluster.
      */}
      <div className="chat-hud-chrome">
        {/*
          A cluster, not two independent items: `.chat-hud-chrome` is
          `space-between`, so every direct child becomes its own anchored
          column and these two capability toggles ended up stranded at
          opposite ends of the window. Grouping them keeps space-between
          distributing the *sections* — toggles, provider, close.
        */}
        <div className="chat-hud-chrome-group">
          <ChatHudComputerUse
            enabled={computerControlEnabled}
            onToggle={handleToggleComputerControl}
            deskDive={durableTarget ? {
              provider: durableTarget.provider,
              sessionId: durableTarget.sessionId,
              backend: computerBackendState.backend,
              onBackendChange: computerBackendState.change,
            } : undefined}
          />
          <button
            type="button"
            className="chat-hud-transcript"
            onClick={() => setTranscriptPinned((prev) => !prev)}
            aria-label={transcriptPinned ? ui('hideMessages') : ui('showMessages')}
            aria-pressed={transcriptPinned}
            title={transcriptPinned ? ui('hideMessages') : ui('showMessages')}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true" className="chat-hud-transcript-glyph">
              <path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h7" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </button>
        </div>
        <div className="chat-hud-switch-wrap" ref={switchPanelRef}>
          <button
            type="button"
            className="chat-hud-switch"
            onClick={() => setSwitcherOpen((prev) => !prev)}
            aria-label={t('switchProvider')}
            aria-expanded={switcherOpen}
          >
            {PROVIDER_LABELS[target.provider]}
          </button>
          {switcherOpen ? (
            <div className="chat-hud-switch-panel" role="menu">
              {/*
                A provider picker, not a session browser: picking a different
                engine always opens a fresh draft in it, the same as starting
                the HUD from scratch against that provider. There is no
                per-session list to maintain here — recent-session resume
                stays the main window's job.
              */}
              {ENGINE_KINDS.map((provider) => {
                const isCurrent = provider === target.provider;
                const metaUnavailable = provider === 'meta' && !metaReady && !isCurrent;
                return (
                  <button
                    type="button"
                    key={provider}
                    className="chat-hud-switch-item"
                    data-provider={provider}
                    aria-current={isCurrent}
                    disabled={metaUnavailable}
                    title={metaUnavailable ? ui('connectMetaInTheMainWindowFirst') : undefined}
                    onClick={() => {
                      setSwitcherOpen(false);
                      if (isCurrent || metaUnavailable) return;
                      retarget({ provider, draft: true });
                    }}
                  >
                    <span className="chat-hud-switch-item-dot" aria-hidden="true" />
                    <span className="chat-hud-switch-item-label">
                      {PROVIDER_LABELS[provider]}{metaUnavailable ? ui('connectInMainWindow') : ''}
                    </span>
                    {isCurrent && (
                      <svg className="chat-hud-switch-item-check" viewBox="0 0 16 16" aria-hidden="true">
                        <path d="M3 8.5 6.2 12 13 4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    )}
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
        <button type="button" className="chat-hud-close" onClick={close} aria-label={t('closeChatHud')}>
          ×
        </button>
      </div>
      <ChatView
        surface="chat-hud"
        title={title || (target.draft ? ui('newValueChat', { value: PROVIDER_LABELS[target.provider] }) : target.slug)}
        meta={target.provider}
        source={chatHudSourceForProvider(target.provider)}
        assistantBrand={chatHudAssistantBrandForProvider(target.provider)}
        provider={target.provider}
        messages={displayMessages}
        loading={loading}
        error={error || secondaryTurnError(liveTurn.state)}
        responding={responding || liveTurn.observing}
        composerDisabled={liveTurn.observing}
        onSendMessage={handleSendMessage}
        pendingApproval={pendingApproval}
        onApprovalDecision={decideApproval}
        onRealtimeVoiceApproval={receiveRealtimeVoiceApproval}
        onVoiceApprovalDecision={decideVoiceApproval}
        // Without these, live voice never knew which session was already
        // open — `existingSessionId` (lib logic inside ChatView) always read
        // empty, so every call minted its own throwaway synthetic
        // `draft-voice-<uuid>` conversation instead of continuing this one.
        // Stopping and restarting made the mismatch obvious (a second fresh
        // synthetic id), but the very first call already had it: voice was
        // never actually talking to the session the HUD has open.
        voiceProvider={target.provider}
        voiceSlug={durableTarget?.slug}
        voiceSessionId={durableTarget?.sessionId}
        conversationKey={conversationKey}
        onRealtimeVoiceThreadStarted={adoptRealtimeVoiceThread}
        // Only load-bearing for a fresh voice draft -- a durable call's
        // computerControl is re-derived from server-side settings regardless
        // of what this prop sends, same rule as the typed-turn body above.
        voiceComputerControl={computerControlEnabled}
        voiceCwd={cwd ?? undefined}
      />
    </div>
  );
}
