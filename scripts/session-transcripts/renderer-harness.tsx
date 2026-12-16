import { verifySelectionReply } from './selection-reply-regression';
import { verifyHeaderToolsMenu } from './header-tools-menu-regression';
import { verifySessionSideChatSelection } from './session-side-chat-regression';
import { verifyComposerVoiceStop } from './composer-voice-stop-regression';
import { verifyComposerToolbar } from './composer-toolbar-regression';
import { verifySidebarHygiene } from './sidebar-hygiene-regression';
import { verifySessionReattachLive } from './session-reattach-live-regression';
import { verifyNewSessionViewIsolation } from './new-session-view-isolation-regression';
import { verifyProgramCapabilityGate, verifyUiReads } from './ui-read-regression';
import { verifyConditionalCatalog } from './catalog-conditional-regression';
import { verifyRuntimeLifecycle } from './runtime-lifecycle-regression';
import { verifySharedRuntimeDeadline } from './runtime-polling-regression';
import { verifyDesktopRuntimeReconciliation } from './desktop-runtime-regression';
import { verifyConditionalWorkerConsumers } from './page-etag-regression';
import { popupControlFixture } from './popup-control-fixture';
import React, { Profiler, useCallback, useEffect, useRef, useState, type ProfilerOnRenderCallback } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ChatMessage } from '@/lib/types';
import { ChatShell } from '@/components/chat/ChatShell';
import { ActiveTurnTail } from '@/components/chat/ActiveTurnTail';
import { ChatBody, RealtimeVoiceOverlay, WelcomeHero } from '@/components/chat/ChatBody';
import VoiceWorkChip from '@/components/VoiceWorkChip';
import VoiceTurnBubbles from '@/components/VoiceTurnBubbles';
import WebHistoryConversationError from '@/components/web-conversations/WebHistoryConversationError';
import { emptyRealtimeVoiceUiState, realtimeVoiceUiReducer } from '@/lib/voice/realtime-ui';
import { ChatInput } from '@/components/chat/composer/ChatComposer';
import { LocalPanel } from '@/components/session-workspace/LocalPanel';
import { useSessionCatalog } from '@/components/session-workspace/hooks/useSessionCatalog';
import { useSessionActivity } from '@/components/session-workspace/hooks/useSessionActivity';
import { sessionActivityKey } from '@/lib/session-activity';
import { ForkSessionDialog, type PreparedForkDraft } from '@/components/session-fork/ForkSessionDialog';
import { NativeViewOcclusionProvider } from '@/components/NativeViewOcclusion';
import { ForkLineageButton } from '@/components/session-fork/ForkLineageButton';
import { forkLineageMessages, forkLineagePresentation, forkParentChat } from '@/components/session-fork/lineage';
import { restoreForkTargetLineage, restoreLatestPreparedForkDraft, saveForkTargetLink, savePreparedForkDraft } from '@/components/session-fork/targetLinks';
import { readEarlierForkLineagePage } from '@/components/session-fork/useForkLineagePaging';
import type { ForkLineageUi } from '@/components/session-workspace/types';
import { WorkerTranscriptChatBridge } from '@/components/session-workspace/WorkerTranscriptChatBridge';
import { ChatPopupSession } from '@/components/chat-popup/ChatPopupSession';
import { notificationPopupRegression, notificationUiRegression } from './notification-popup-regression';
import { verifyNotificationSidebarReveal } from './notification-sidebar-reveal-regression';
import type { WorkerTranscriptPollingResponse } from '@/components/session-workspace/hooks/useWorkerTranscriptPolling';
import { clearLiveTurnTail, publishLiveTurnTail } from '@/lib/live-turn-tail';
import { verifyLoadMoreInteraction } from './load-more-regression';
import { verifyProviderModelDiscovery } from './model-discovery-regression';
import { verifyForkFromHereUi } from './fork-from-here-regression';
import { verifySessionReadyGate } from './session-ready-regression';
import { verifyComposerSubmit } from './composer-submit-regression';
import { verifyImagePreviewTransition } from './image-preview-regression';
import { verifyBrainHistory } from './brain-history-regression';
import { verifyReasoningFirstWork } from './work-disclosure-regression';
import { verifyCatalogTimeoutRecovery } from './catalog-timeout-regression';
import { verifyStreamingScrollRelease } from './streaming-scroll-regression';
import { verifySendScrollFollow } from './send-scroll-regression';
import { verifySessionNavigationScroll } from './session-navigation-scroll-regression';
import { verifySessionFind } from './session-find-regression';
import { installImmediateIntersectionObserver } from './deterministic-intersection-observer';

type BridgeSnapshot = Parameters<React.ComponentProps<typeof WorkerTranscriptChatBridge>['onSnapshot']>[0];

declare global {
  interface Window {
    __sessionTranscriptRendererResult?: {
      ok: boolean;
      assertions: string[];
      error?: string;
    };
  }
}

const wait = (milliseconds = 0) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds));
async function waitUntil(predicate: () => boolean, timeoutMs = 2_000): Promise<void> {
  const deadline = performance.now() + timeoutMs;
  while (!predicate() && performance.now() < deadline) await wait(20);
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function page(input: {
  generation: string;
  itemId?: string;
  text?: string;
  position?: number;
  nextCursor?: string | null;
  lifecycle?: 'active' | 'inactive' | 'unavailable';
  fragments?: WorkerTranscriptPollingResponse['fragments'];
  fragmented?: boolean;
  items?: WorkerTranscriptPollingResponse['items'];
}): WorkerTranscriptPollingResponse {
  const lifecycle = input.lifecycle ?? 'inactive';
  const itemId = input.itemId ?? `${input.generation}-item`;
  const items = input.items ?? (input.text === undefined && input.fragmented !== true
    ? []
    : [{
        position: input.position ?? 0,
        itemId,
        message: input.fragmented ? { role: 'assistant' } : { role: 'assistant', text: input.text ?? '' },
        fragmentedFields: input.fragmented ? [{ field: 'text' as const }] : [],
      }]);
  return {
    schemaVersion: 1,
    generation: input.generation,
    items,
    fragments: input.fragments ?? [],
    operations: [],
    pagination: {
      totalItems: Math.max(1, items.length),
      totalEntries: Math.max(1, items.length + (input.fragments?.length ?? 0)),
      nextCursor: input.nextCursor ?? null,
    },
    conversation: {
      cwd: '/renderer-fixture',
      lifecycle: {
        status: lifecycle,
        persistedActiveTurn: lifecycle === 'active',
      },
      title: { status: 'available', value: `Fixture ${input.generation}` },
      representationRevision: `representation-${input.generation}-${lifecycle}`,
    },
  };
}

async function mountedVoiceWorkStepTransition(assertions: string[]): Promise<void> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    const render = (latestStep?: string) => root.render(
      <VoiceWorkChip latestStep={latestStep}>Tool details</VoiceWorkChip>,
    );
    render();
    await wait(30);
    assert(host.textContent?.includes('Working'), 'voice work chip did not render its initial summary');
    render('exec');
    await wait(30);
    assert(host.textContent?.includes('exec'), 'voice work chip crashed when a tool step arrived');
    render();
    await wait(30);
    assert(host.textContent?.includes('Working'), 'voice work chip crashed when the tool step cleared');

    let voiceUi = realtimeVoiceUiReducer(emptyRealtimeVoiceUiState(), { kind: 'call_started', relayMode: true });
    voiceUi = realtimeVoiceUiReducer(voiceUi, { kind: 'normalized', event: {
      type: 'executor_started', seq: 1, callId: 'voice-work-test', startedAt: Date.now(),
    } });
    const renderOverlay = () => root.render(
      <RealtimeVoiceOverlay turns={voiceUi.turns} workGroups={voiceUi.workGroups} brand="codex" />,
    );
    renderOverlay();
    await wait(30);
    assert(host.textContent?.includes('Working'), 'realtime executor did not show initial work state');
    voiceUi = realtimeVoiceUiReducer(voiceUi, { kind: 'normalized', event: {
      type: 'executor_event', seq: 2, event: { type: 'tool', name: 'exec', input: 'read_capability("example")' },
    } });
    renderOverlay();
    await wait(30);
    assert(host.textContent?.includes('exec'), 'realtime tool event crashed the work overlay');
    assertions.push('mounted voice work chip and realtime executor tool event survive Working → exec updates');
  } finally {
    root.unmount();
    host.remove();
  }
}

async function mountedTranslationListChanges(assertions: string[]): Promise<void> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    for (const [source, count] of [['local', 4], ['cowork', 2], ['antigravity', 0]] as const) {
      root.render(<WelcomeHero source={source} onPick={() => {}} />);
      await wait(100);
      const actual = host.querySelectorAll('.welcome-chip').length;
      assert(actual === count, `welcome suggestions failed when ${source} changed their count: ${actual} instead of ${count}`);
    }

    const userTurn = { callId: 1, seq: 1, order: 1, role: 'user' as const, text: 'hello', status: 'final' as const };
    const assistantTurn = { callId: 1, seq: 2, order: 2, role: 'assistant' as const, text: 'world', status: 'final' as const };
    for (const turns of [[], [userTurn], [userTurn, assistantTurn], []]) {
      root.render(<VoiceTurnBubbles turns={turns} />);
      await wait(100);
      const actual = host.querySelectorAll('.voice-turn').length;
      assert(actual === turns.length, `voice turns failed when their count changed: ${actual} instead of ${turns.length}`);
    }
    assertions.push('mounted translated welcome suggestions and voice turns survive changing list counts');
  } finally {
    root.unmount();
    host.remove();
  }
}

async function mountedTranslationErrorCallback(assertions: string[]): Promise<void> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    root.render(<WebHistoryConversationError
      message="Login needed"
      productName="Gemini"
      actionUrl="https://example.com"
      onOpenLogin={async () => { throw null; }}
    />);
    await wait(80);
    const open = host.querySelector<HTMLButtonElement>('.web-history-chat-error button');
    assert(open, 'web history recovery action did not mount');
    open.click();
    await wait(80);
    assert(host.textContent?.includes('Could not open Gemini.'), 'async recovery did not show its translated error');
    assertions.push('mounted web history recovery translates an async action failure without calling a hook in its callback');
  } finally {
    root.unmount();
    host.remove();
  }
}

async function mountedBridgeUpdateLoop(assertions: string[]): Promise<void> {
  const style = document.createElement('style');
  style.textContent = '#chat-body{height:220px;overflow-y:auto}.msg{min-height:36px}.bubble{min-height:24px}';
  document.head.append(style);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let snapshots = 0;
  let fetches = 0;
  let revision: 'stable' | 'append' | 'rewrite' = 'stable';
  const stableItems = Array.from({ length: 24 }, (_, index) => ({
    position: index,
    itemId: `stable-${index}`,
    message: {
      role: index % 2 === 0 ? 'user' as const : 'assistant' as const,
      text: `stable row ${index}`,
      ...(index === 11 ? { thinking: 'Visible reasoning stays across polls', toolUses: [{ name: 'Bash', input: { command: 'echo keep-this-tool-open' } }] } : {}),
    },
    fragmentedFields: [],
  }));
  const originalFetch = window.fetch;
  window.fetch = async () => {
    fetches += 1;
    const items = revision === 'stable'
      ? stableItems
      : revision === 'append'
        ? [...stableItems, { position: 24, itemId: 'appended', message: { role: 'user' as const, text: 'valid appended row' }, fragmentedFields: [] }]
        : stableItems.map((item, index) => index === 20 ? { ...item, message: { ...item.message, text: 'rewritten row 20' } } : item);
    return new Response(JSON.stringify(page({ generation: revision, items })), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  function Fixture() {
    const [messages, setMessages] = useState<ChatMessage[] | null>(null);
    const onSnapshot = useCallback((value: BridgeSnapshot) => {
      snapshots += 1;
      setMessages([...value.messages]);
    }, []);
    return <>
      <WorkerTranscriptChatBridge url="/fixture/stable" conversationKey="stable" navigationEpoch={1} sendEpoch={0} onSnapshot={onSnapshot} />
      <ChatShell
        title="Stable poll fixture"
        meta="/renderer-fixture"
        source="local"
        provider="codex"
        messages={messages}
        loading={messages === null}
        error={null}
        inputGate={<div />}
        conversationKey="stable"
        keepTurnsExpanded
      />
    </>;
  }
  try {
    root.render(<Fixture />);
    await wait(180);
    const row = host.querySelector<HTMLElement>('[data-message-index="11"]');
    const disclosure = row?.querySelector<HTMLButtonElement>('.tool-header');
    const body = host.querySelector<HTMLElement>('#chat-body');
    assert(row && disclosure && body, 'stable poll fixture did not mount its anchored disclosure row');
    disclosure.click();
    body.scrollTop = 120;
    body.dispatchEvent(new Event('scroll', { bubbles: true }));
    const scrollTop = body.scrollTop;
    const historyKey = row.dataset.historyKey;
    await wait(2_100);
    const stableRow = host.querySelector<HTMLElement>('[data-message-index="11"]');
    assert(fetches >= 3, `stable bridge exercised only ${fetches} polls`);
    assert(snapshots === 1, `stable bridge republished ${snapshots} identical snapshots`);
    assert(stableRow === row && stableRow?.dataset.historyKey === historyKey, 'identical polls remounted the anchored transcript row');
    assert(stableRow.querySelector<HTMLButtonElement>('.tool-header')?.getAttribute('aria-expanded') === 'true', 'identical polls closed the disclosure');
    assert(Math.abs(body.scrollTop - scrollTop) <= 1, 'identical polls moved the middle transcript scroll position');

    revision = 'append';
    window.dispatchEvent(new Event('focus'));
    await wait(160);
    assert(host.textContent?.includes('valid appended row'), 'valid append did not publish through the mounted bridge');
    assert(host.querySelector<HTMLElement>('[data-message-index="11"]') === row, 'valid append remounted an existing transcript row');

    revision = 'rewrite';
    window.dispatchEvent(new Event('focus'));
    await wait(160);
    assert(host.textContent?.includes('rewritten row 20'), 'generation rewrite did not update the mounted transcript');
    assert(host.querySelector<HTMLElement>('[data-message-index="11"]') === row, 'generation rewrite remounted an unaffected transcript row');
    assert(row.querySelector<HTMLButtonElement>('.tool-header')?.getAttribute('aria-expanded') === 'true', 'append/rewrite closed the existing disclosure');
    assertions.push('mounted bridge spans repeated polls without publish, row remount, disclosure loss, or scroll drift; append and rewrite remain live');
  } finally {
    root.unmount();
    window.fetch = originalFetch;
    host.remove();
    style.remove();
  }
}

async function mountedBridgeLifecyclePagingAndNavigation(assertions: string[]): Promise<void> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const responses: WorkerTranscriptPollingResponse[] = [
    page({ generation: 'paging', itemId: 'late', text: 'late', position: 1, nextCursor: 'older' }),
    page({ generation: 'paging', itemId: 'early', text: 'early', position: 0, nextCursor: null }),
  ];
  const urls: string[] = [];
  const snapshotHolder: { current: BridgeSnapshot | null } = { current: null };
  const originalFetch = window.fetch;
  window.fetch = async (input) => {
    urls.push(String(input));
    const response = responses.shift();
    if (!response) throw new Error('Unexpected renderer fixture fetch.');
    return new Response(JSON.stringify(response), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const onSnapshot = (value: BridgeSnapshot) => { snapshotHolder.current = value; };
  try {
    root.render(<WorkerTranscriptChatBridge url="/fixture/paging?limit=1" conversationKey="paging" navigationEpoch={1} sendEpoch={0} onSnapshot={onSnapshot} />);
    await wait(80);
    assert(snapshotHolder.current?.hasEarlier === true, 'mounted bridge did not expose the opaque earlier cursor');
    assert(await snapshotHolder.current.loadEarlier(), 'mounted Load Earlier returned false');
    await wait(40);
    assert(urls[1] === '/fixture/paging?limit=1&cursor=older', `mounted Load Earlier used the wrong URL: ${urls[1]}`);
    assert(snapshotHolder.current?.messages.map((message) => message.text).join(',') === 'early,late', 'mounted Load Earlier did not preserve chronological history');
    assertions.push('mounted Load Earlier uses the opaque cursor and preserves chronology');
  } finally {
    root.unmount();
    window.fetch = originalFetch;
    host.remove();
  }

  const navigationHost = document.createElement('div');
  document.body.append(navigationHost);
  const navigationRoot = createRoot(navigationHost);
  const pending = new Map<string, { signal: AbortSignal; resolve: (value: Response) => void }>();
  const observed: Array<{ messages: string; lifecycle: string }> = [];
  window.fetch = (input, init) => new Promise<Response>((resolve) => {
    pending.set(String(input), { signal: init?.signal as AbortSignal, resolve });
  });
  const record = (value: BridgeSnapshot) => {
    observed.push({
      messages: value.messages.map((message) => message.text).join(','),
      lifecycle: value.conversation.lifecycle.status,
    });
  };
  try {
    navigationRoot.render(<WorkerTranscriptChatBridge url="/fixture/a" conversationKey="a" navigationEpoch={1} sendEpoch={0} onSnapshot={record} />);
    await wait(20);
    navigationRoot.render(<WorkerTranscriptChatBridge url="/fixture/b" conversationKey="b" navigationEpoch={2} sendEpoch={1} onSnapshot={record} />);
    await wait(20);
    assert(pending.get('/fixture/a')?.signal.aborted === true, 'navigation/send epoch did not abort the old mounted fetch');
    pending.get('/fixture/a')?.resolve(new Response(JSON.stringify(page({ generation: 'a', text: 'stale-a' })), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    pending.get('/fixture/b')?.resolve(new Response(JSON.stringify(page({ generation: 'b', text: 'fresh-b', lifecycle: 'unavailable' })), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    await wait(60);
    assert(observed.length === 1 && observed[0]?.messages === 'fresh-b' && observed[0]?.lifecycle === 'unavailable', `stale navigation/lifecycle snapshot escaped: ${JSON.stringify(observed)}`);
    assertions.push('navigation/send epoch aborts stale fetches and mounted unavailable readback publishes only the new session');
  } finally {
    navigationRoot.unmount();
    window.fetch = originalFetch;
    navigationHost.remove();
  }
}

async function mountedInitialFragmentContinuation(assertions: string[]): Promise<void> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const responses = [
    page({
      generation: 'partial',
      itemId: 'partial-item',
      fragmented: true,
      nextCursor: 'partial-earlier',
      fragments: [{ position: 1, itemId: 'partial-item', field: 'text', fragmentId: 'suffix', offsetBytes: 3, totalBytes: 6, text: 'def' }],
    }),
    page({
      generation: 'partial',
      nextCursor: null,
      items: [],
      fragments: [{ position: 2, itemId: 'partial-item', field: 'text', fragmentId: 'prefix', offsetBytes: 0, totalBytes: 6, text: 'abc' }],
    }),
  ];
  const urls: string[] = [];
  const published: { current: readonly ChatMessage[] | null } = { current: null };
  const originalFetch = window.fetch;
  window.fetch = async (input) => {
    urls.push(String(input));
    const response = responses.shift();
    if (!response) throw new Error('Initial fragment continuation fetched more than its bounded window.');
    return new Response(JSON.stringify(response), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  try {
    root.render(<WorkerTranscriptChatBridge
      url="/fixture/partial"
      conversationKey="partial"
      navigationEpoch={1}
      sendEpoch={0}
      onSnapshot={(value) => { published.current = value.messages; }}
    />);
    await wait(120);
    assert(urls.join('|') === '/fixture/partial|/fixture/partial?cursor=partial-earlier', `initial partial generation did not auto-continue: ${urls.join('|')}`);
    assert(published.current?.length === 1 && published.current[0]?.text === 'abcdef', 'initial partial provider readback replaced the optimistic/last-good surface before completion');
    assertions.push('initial partial provider readback auto-continues and publishes only its complete generation');
  } finally {
    root.unmount();
    window.fetch = originalFetch;
    host.remove();
  }
}

function ScrollFixture(props: { onReady: (value: { body: HTMLElement }) => void; onLoadAttempt?: () => void }) {
  const [messages, setMessages] = useState<ChatMessage[]>(() => Array.from({ length: 12 }, (_, index) => ({ role: index % 2 ? 'assistant' : 'user', text: `existing-${index}` })));
  const [hasEarlier, setHasEarlier] = useState(true);
  const loadedRef = useRef(false);
  useEffect(() => {
    const body = document.querySelector<HTMLElement>('#chat-body');
    if (body) props.onReady({ body });
  });
  return <ChatShell
    title="Scroll fixture"
    meta="/renderer-fixture"
    source="local"
    provider="codex"
    messages={messages}
    hasEarlierMessages={hasEarlier}
    onLoadEarlierMessages={async () => {
      props.onLoadAttempt?.();
      if (loadedRef.current) return false;
      loadedRef.current = true;
      setMessages((current) => [
        ...Array.from({ length: 5 }, (_, index) => ({ role: index % 2 ? 'assistant' as const : 'user' as const, text: `earlier-${index}` })),
        ...current,
      ]);
      setHasEarlier(false);
      return true;
    }}
    loading={false}
    error={null}
    inputGate={<div />}
    conversationKey="scroll-fixture"
  />;
}

async function mountedScrollAnchor(assertions: string[]): Promise<void> {
  const style = document.createElement('style');
  style.textContent = '#chat-body{height:220px;overflow-y:auto}.msg{display:block;height:44px;min-height:44px}.bubble{height:40px}.load-earlier-messages{height:40px;display:block}';
  document.head.append(style);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const ready: { current: { body: HTMLElement } | null } = { current: null };
  let loadAttempts = 0;
  try {
    root.render(<ScrollFixture onReady={(value) => { ready.current = value; }} onLoadAttempt={() => { loadAttempts += 1; }} />);
    await wait(100);
    assert(ready.current, 'mounted chat scroll fixture did not render');
    ready.current.body.scrollTop = 120;
    const beforeTop = ready.current.body.scrollTop;
    const beforeHeight = ready.current.body.scrollHeight;
    ready.current.body.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -100 }));
    ready.current.body.dispatchEvent(new Event('scroll', { bubbles: true }));
    await wait(80);
    assert(host.textContent?.includes('earlier-0'), 'scrolling to older history did not load it automatically');
    assert(!host.querySelector('.load-earlier-messages'), 'manual pagination must not return');
    const prependedRow = ready.current.body.querySelector<HTMLElement>('.msg');
    assert(prependedRow, 'prepended variable-height row did not render');
    prependedRow.style.height = '144px';
    prependedRow.style.minHeight = '144px';
    await wait(100);
    const expected = beforeTop + (ready.current.body.scrollHeight - beforeHeight);
    assert(Math.abs(ready.current.body.scrollTop - expected) <= 2, `prepend scroll anchor drifted ${Math.abs(ready.current.body.scrollTop - expected)}px`);
    ready.current.body.scrollTop = Math.max(0, ready.current.body.scrollTop - 2);
    ready.current.body.dispatchEvent(new Event('scroll', { bubbles: true }));
    await wait(50);
    assert(loadAttempts === 1, `scroll-anchor compensation started ${loadAttempts} history batches from one gesture`);
    assertions.push('mounted ChatShell prepend scroll anchor stays within 2 CSS px');
    assertions.push('one upward gesture starts only one bounded history batch');
  } finally {
    root.unmount();
    host.remove();
    style.remove();
  }
}

async function mountedTranscriptWindow(assertions: string[]): Promise<void> {
  const style = document.createElement('style');
  style.textContent = '#chat-body{height:420px;overflow-y:auto}.msg{min-height:28px}.bubble{min-height:20px}';
  document.head.append(style);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const exported: number[] = [];
  const messages: ChatMessage[] = Array.from({ length: 1_000 }, (_, index) => ({
    role: index % 2 === 0 ? 'user' as const : 'assistant' as const,
    text: `message-${index}-unique`,
    timestamp: `2026-09-16T00:${String(Math.floor(index / 60) % 60).padStart(2, '0')}:${String(index % 60).padStart(2, '0')}.000Z`,
  }));
  try {
    root.render(<ChatShell
      title="Transcript window fixture"
      meta="/renderer-fixture"
      source="local"
      provider="codex"
      messages={messages}
      readOnlyMessageCount={20}
      loading={false}
      error={null}
      inputGate={<div />}
      conversationKey="transcript-window-fixture"
      onExportTurn={(turnIndex) => { exported.push(turnIndex); }}
    />);
    await wait(180);
    assert(host.querySelectorAll('.msg').length === 1000, 'loaded messages must not be hidden behind renderer pages');
    assert(!host.querySelector('[role="search"], .load-earlier-messages'), 'removed history controls must not mount');
    const body = host.querySelector<HTMLElement>('#chat-body');
    assert(body, 'continuous history did not mount');
    body.scrollTop = 800;
    body.dispatchEvent(new Event('scroll', { bubbles: true }));
    const found = host.querySelector<HTMLElement>('[data-message-index="500"]');
    assert(found && found.textContent?.includes('message-500-unique'), 'middle history must remain available by scrolling');
    const exportButton = found.querySelector<HTMLButtonElement>('[aria-label="Export this turn"]');
    assert(exportButton, 'offscreen user turn did not retain its export action');
    exportButton.click();
    assert(exported.length === 1 && exported[0] === 250, 'windowed export used a DOM-local ordinal instead of the source turn ordinal');
    const bubble = found.querySelector<HTMLElement>('.bubble');
    assert(bubble, 'found row has no selectable bubble');
    const range = document.createRange();
    range.selectNodeContents(bubble);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    assert(selection?.toString().includes('message-500-unique'), 'windowed offscreen result could not be selected for copy');
    selection?.removeAllRanges();

    const inherited = host.querySelector<HTMLElement>('[data-message-index="0"]');
    assert(inherited && inherited.textContent?.includes('message-0-unique'), 'oldest loaded row must remain available');
    assert(!inherited.querySelector('[aria-label="Export this turn"]'), 'read-only inherited history exposed a child export action');
    const beforeAppendTop = body.scrollTop;
    root.render(<ChatShell title="Transcript window fixture" meta="/renderer-fixture"
      source="local" provider="codex" messages={[...messages, { role: 'assistant', text: 'newest-without-click' }]}
      readOnlyMessageCount={20} loading={false} error={null} inputGate={<div />}
      conversationKey="transcript-window-fixture" onExportTurn={(turnIndex) => { exported.push(turnIndex); }} />);
    await wait(100);
    assert(host.textContent?.includes('newest-without-click'), 'new message required a click to load');
    assert(Math.abs(body.scrollTop - beforeAppendTop) <= 2, 'new message moved the reader away from older history');
    assert(host.querySelector('[data-message-index="500"]') === found, 'append remounted existing history');
    assertions.push('mounted loaded history scrolls continuously without pagination/search controls, preserves copy/export and inherited restrictions, and appends without a click or scroll jump');
  } finally {
    root.unmount();
    host.remove();
    style.remove();
  }
}

async function mountedChatVisualMatrix(assertions: string[]): Promise<void> {
  const globalStyles = document.createElement('link');
  globalStyles.rel = 'stylesheet';
  globalStyles.href = 'globals.css';
  const loaded = new Promise<void>((resolve, reject) => {
    globalStyles.addEventListener('load', () => resolve(), { once: true });
    globalStyles.addEventListener('error', () => reject(new Error('Could not load production global styles.')), { once: true });
  });
  document.head.append(globalStyles);
  await loaded;
  const host = document.createElement('div');
  host.style.width = '100vw';
  host.style.height = '100vh';
  host.style.display = 'flex';
  document.body.append(host);
  const root = createRoot(host);
  const messages: ChatMessage[] = Array.from({ length: 80 }, (_, index) => ({
    role: index % 2 === 0 ? 'user' : 'assistant',
    text: `visual-matrix-${index} ${index === 79 ? 'FINAL_VISUAL_CANARY' : 'responsive transcript content'}`,
  }));
  const scenarios = [
    { theme: 'dark', scale: '1', width: 900, height: 700 },
    { theme: 'light', scale: '1.08', width: 600, height: 640 },
    { theme: 'dark', scale: '1.30', width: 360, height: 620 },
  ] as const;
  try {
    root.render(<ChatShell
      title="Visual matrix"
      meta="Synthetic fixture"
      source="local"
      provider="codex"
      messages={messages}
      loading={false}
      error={null}
      inputGate={<div />}
      conversationKey="visual-matrix"
    />);
    await wait(120);
    const backgrounds = new Set<string>();
    for (const scenario of scenarios) {
      document.documentElement.classList.toggle('theme-light', scenario.theme === 'light');
      document.documentElement.style.setProperty('--font-scale', scenario.scale);
      window.resizeTo(scenario.width, scenario.height);
      await wait(120);
      const main = host.querySelector<HTMLElement>('#main');
      const body = host.querySelector<HTMLElement>('#chat-body');
      const canary = [...host.querySelectorAll<HTMLElement>('.bubble')]
        .find((node) => node.textContent?.includes('FINAL_VISUAL_CANARY'));
      assert(main && body && canary, `visual matrix did not render at ${scenario.width}px`);
      const mainStyle = getComputedStyle(main);
      const canaryStyle = getComputedStyle(canary);
      backgrounds.add(mainStyle.backgroundColor);
      assert(main.getBoundingClientRect().right <= document.documentElement.clientWidth + 1,
        `chat surface overflowed ${scenario.width}px at scale ${scenario.scale}`);
      assert(body.scrollWidth <= body.clientWidth + 2,
        `transcript overflowed ${scenario.width}px at scale ${scenario.scale}`);
      assert(canaryStyle.color !== 'rgba(0, 0, 0, 0)' && canary.getBoundingClientRect().height > 0,
        `transcript text became invisible for ${scenario.theme}/${scenario.scale}`);
    }
    assert(backgrounds.size === 2, 'chat surface did not apply both light and dark theme backgrounds');
    assertions.push('visible ChatShell preserves transcript text and avoids horizontal overflow across light/dark, three font scales, and 900/600/360px windows');
  } finally {
    document.documentElement.classList.remove('theme-light');
    document.documentElement.style.removeProperty('--font-scale');
    root.unmount();
    host.remove();
    globalStyles.remove();
    await wait(0);
  }
}

async function mountedProfilerIsolation(assertions: string[]): Promise<void> {
  const conversationKey = 'renderer-profiler-tail';
  clearLiveTurnTail(conversationKey);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const backgroundKey = 'renderer-profiler-background';
  clearLiveTurnTail(backgroundKey);
  const commits: Record<'sidebar' | 'completed' | 'tail' | 'background' | 'composer', number> = {
    sidebar: 0,
    completed: 0,
    tail: 0,
    background: 0,
    composer: 0,
  };
  const onRender: ProfilerOnRenderCallback = (id, phase) => {
    if (phase === 'update') commits[id as keyof typeof commits] += 1;
  };
  const completedMessages: ChatMessage[] = [
    { role: 'user', text: 'completed user' },
    { role: 'assistant', text: 'completed assistant', phase: 'final_answer' },
  ];
  const onSend = async () => {};
  try {
    root.render(<>
      <Profiler id="sidebar" onRender={onRender}><aside data-profiler-sidebar>Static sidebar</aside></Profiler>
      <Profiler id="completed" onRender={onRender}>
        <ChatBody messages={completedMessages} loading={false} error={null} source="local" brand="openai" />
      </Profiler>
      <Profiler id="tail" onRender={onRender}>
        <ActiveTurnTail
          conversationKey={conversationKey}
          source="local"
          brand="openai"
          baseUserCount={1}
          onTailUpdate={() => {}}
        />
      </Profiler>
      <Profiler id="background" onRender={onRender}>
        <ActiveTurnTail
          conversationKey={backgroundKey}
          source="local"
          brand="openai"
          baseUserCount={0}
          onTailUpdate={() => {}}
        />
      </Profiler>
      <Profiler id="composer" onRender={onRender}>
        <ChatInput onSend={onSend} conversationKey={conversationKey} provider="codex" />
      </Profiler>
    </>);
    await wait(100);
    const textarea = host.querySelector('textarea');
    assert(textarea instanceof HTMLTextAreaElement, 'production composer textarea did not mount');
    const valueSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    assert(valueSetter, 'textarea value setter is unavailable');
    valueSetter.call(textarea, 'draft survives deltas');
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(40);
    assert(textarea.value === 'draft survives deltas', 'composer fixture did not accept typed draft text');
    commits.sidebar = 0;
    commits.completed = 0;
    commits.tail = 0;
    commits.background = 0;
    commits.composer = 0;

    for (let index = 1; index <= 1_000; index += 1) {
      publishLiveTurnTail(conversationKey, [{ role: 'assistant', text: `delta-${index}` }]);
    }
    await waitUntil(() => commits.tail > 0);
    await wait(100);
    assert(commits.tail === 1, `active tail committed ${commits.tail} times for 1,000 adjacent deltas`);
    assert(commits.background === 0, `background tail committed ${commits.background} times from another conversation's deltas`);
    assert(commits.sidebar === 0, `sidebar committed ${commits.sidebar} times from text deltas`);
    assert(commits.completed === 0, `completed transcript committed ${commits.completed} times from text deltas`);
    assert(commits.composer === 0, `composer committed ${commits.composer} times from text deltas`);
    assert(textarea.value === 'draft survives deltas', 'text deltas changed the mounted composer draft');
    assert(host.textContent?.includes('delta-1000'), 'active tail did not reveal the coalesced final delta');
    assertions.push('mounted React Profiler isolates 1,000 deltas to one tail commit with zero background/sidebar/completed/composer commits');
  } finally {
    clearLiveTurnTail(conversationKey);
    clearLiveTurnTail(backgroundKey);
    root.unmount();
    host.remove();
  }
}

async function mountedSidebarWindow(assertions: string[]): Promise<void> {
  const restoreIntersectionObserver = installImmediateIntersectionObserver();
  try {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let openedKey: string | null = null;
  const project = {
    slug: 'ten-thousand',
    label: 'Ten thousand sessions',
    sessions: Array.from({ length: 10_000 }, (_, index) => ({
      sessionId: `session-${index}`,
      title: `Session ${index}`,
      mtime: index,
    })),
  };
  const renderSidebar = (workingSessionKeys: ReadonlySet<string> = new Set()) => root.render(
    <div id="sidebar-body" style={{ height: 320, overflowY: 'auto' }}>
      <LocalPanel
        projects={[project]}
        emptyText="empty"
        activeKey={null}
        openChat={(key) => { openedKey = key; }}
        provider="codex"
        onNewSession={async () => {}}
        onSessionDeleted={() => {}}
        onProjectDirectoryDeleted={() => {}}
        workingSessionKeys={workingSessionKeys}
      />
    </div>,
  );
  try {
    renderSidebar();
    await waitUntil(() => host.querySelectorAll('.session-item').length > 0);
    const sidebar = host.querySelector<HTMLElement>('#sidebar-body');
    assert(sidebar, 'virtual sidebar root did not mount');
    let mountedRows = host.querySelectorAll('.session-item').length;
    assert(mountedRows > 0 && mountedRows <= 100, `10,000-row sidebar mounted ${mountedRows} session rows`);
    sidebar.scrollTop = sidebar.scrollHeight;
    sidebar.dispatchEvent(new Event('scroll', { bubbles: true }));
    await waitUntil(() => !!host.querySelector('[data-session-index="9999"]'));
    mountedRows = host.querySelectorAll('.session-item').length;
    assert(mountedRows > 0 && mountedRows <= 100, `scrolled 10,000-row sidebar mounted ${mountedRows} session rows`);
    const last = host.querySelector<HTMLElement>('[data-session-index="9999"]');
    assert(last && last.textContent?.includes('Session 9999'), 'last virtual session row was not reachable');
    last.click();
    assert(openedKey === 'codex:local:ten-thousand:session-9999', `last virtual session opened the wrong key: ${openedKey}`);
    renderSidebar(new Set(['codex\0session-9999']));
    await wait(40);
    const workingLast = host.querySelector<HTMLElement>('[data-session-index="9999"]');
    assert(workingLast === last, 'activity transition remounted the virtualized session row');
    assert(workingLast.querySelector('[data-session-working="true"]')?.textContent === 'Working', 'active row did not render visible Working state');
    renderSidebar(new Set(['grok\0session-9999']));
    await wait(40);
    assert(!last.querySelector('[data-session-working="true"]'), 'same raw id from another provider marked the wrong row');
    renderSidebar(new Set());
    await wait(40);
    assert(!last.querySelector('[data-session-working="true"]'), 'released row retained Working state');
    const label = host.querySelector<HTMLElement>('.project-label');
    assert(label, 'virtual project label did not mount');
    label.click();
    await wait(40);
    assert(host.querySelectorAll('.session-item').length === 0, 'collapsed virtual project retained mounted session rows');
    label.click();
    await wait(100);
    assert(host.querySelectorAll('.session-item').length <= 100, 'expanded virtual project exceeded its row budget');
    assertions.push('mounted 10,000-session sidebar keeps row virtualization and click identity while Working toggles in place');
  } finally {
    root.unmount();
    host.remove();
  }
  } finally {
    restoreIntersectionObserver();
  }
}

async function mountedSessionActivity(assertions: string[]): Promise<void> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const originalFetch = window.fetch;
  let calls = 0;
  let active: Array<{ provider: 'codex'; sessionId: string; startedAt: number }> = [];
  let releaseFirst!: () => void;
  const firstResponse = new Promise<void>((resolve) => { releaseFirst = resolve; });
  window.fetch = async (input) => {
    if (String(input) !== '/api/session/activity') throw new Error(`unexpected activity fetch ${String(input)}`);
    calls += 1;
    const snapshot = active;
    if (calls === 1) await firstResponse;
    return new Response(JSON.stringify({ active: snapshot, observedAt: Date.now() }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  function Fixture() {
    const { workingSessionKeys: keys } = useSessionActivity();
    return <div
      data-working-count={keys.size}
      data-working-target={keys.has(sessionActivityKey('codex', 'activity-session')) ? 'true' : 'false'}
    />;
  }
  try {
    root.render(<Fixture />);
    await wait(20);
    active = [{ provider: 'codex', sessionId: 'activity-session', startedAt: Date.now() }];
    window.dispatchEvent(new Event('focus'));
    window.dispatchEvent(new Event('focus'));
    releaseFirst();
    await wait(80);
    const view = host.querySelector<HTMLElement>('[data-working-count]');
    assert(view?.dataset.workingCount === '1' && view.dataset.workingTarget === 'true', 'activity hook did not publish the newest whole-sidebar snapshot');
    assert(calls === 2, `activity hook overlapped or duplicated focus refreshes (${calls} requests)`);
    active = [];
    window.dispatchEvent(new Event('focus'));
    await wait(60);
    const clearedView = host.querySelector<HTMLElement>('[data-working-count]');
    assert(clearedView?.dataset.workingCount === '0' && clearedView.dataset.workingTarget === 'false', 'activity hook did not clear a released durable session');
    assertions.push('mounted session activity uses one guarded sidebar snapshot and applies the newest focus refresh');
  } finally {
    root.unmount();
    window.fetch = originalFetch;
    host.remove();
  }
}

async function mountedSessionCatalog(assertions: string[]): Promise<void> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const originalFetch = window.fetch;
  const requests: string[] = [];
  let failRefresh = false;
  let releaseSecondPage!: () => void;
  const secondPageGate = new Promise<void>((resolve) => { releaseSecondPage = resolve; });
  window.fetch = async (input) => {
    const url = String(input);
    requests.push(url);
    if (new URL(url, 'http://cortex.local').pathname === '/api/session-catalog/resolve') {
      return Response.json({ projectionVersion: 1, provider: 'codex', homeIdentity: 'home', generation: 'g-mounted', coverage: { complete: true },
        rows: [{ provider: 'codex', homeIdentity: 'home', slug: 'p', projectLabel: 'Project', sessionId: 's-old', title: 'Selected old session', updatedAt: 0 }] });
    }
    if (failRefresh) return new Response(JSON.stringify({ error: 'fixture refresh failed' }), { status: 503, headers: { 'Content-Type': 'application/json' } });
    const parsed = new URL(url, 'http://cortex.local');
    if (parsed.searchParams.get('view') === 'project') await secondPageGate;
    const rows = parsed.searchParams.get('view') === 'project'
      ? [{ provider: 'codex', homeIdentity: 'home', slug: 'p', projectLabel: 'Project', sessionId: 's-0', title: 'Session 0', updatedAt: 1 }]
      : [
          { provider: 'codex', homeIdentity: 'home', slug: 'p', projectLabel: 'Project', sessionId: 's-2', title: 'Session 2', updatedAt: 3 },
          { provider: 'codex', homeIdentity: 'home', slug: 'p', projectLabel: 'Project', sessionId: 's-1', title: 'Session 1', updatedAt: 2 },
        ];
    const body = parsed.searchParams.get('view') === 'project'
      ? { projectionVersion: 1, provider: 'codex', homeIdentity: 'home', generation: 'g-mounted', slug: 'p', sessions: rows, indexedSessionCount: 3, nextCursor: null }
      : { projectionVersion: 1, provider: 'codex', homeIdentity: 'home', generation: 'g-mounted', coverage: { complete: true },
          projects: [{ slug: 'p', projectLabel: 'Project', sessions: rows, indexedSessionCount: 3, nextCursor: 'next', pinned: false, pinRank: null, projectWritable: true }] };
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  let setRequired!: ReturnType<typeof useSessionCatalog>['setRequiredSessionRefs'];
  function Fixture() {
    const catalog = useSessionCatalog('codex', 0);
    setRequired = catalog.setRequiredSessionRefs;
    const count = catalog.projects?.reduce((total, project) => total + project.sessions.length, 0) ?? -1;
    return <div data-catalog-count={count} data-catalog-error={catalog.error || ''}>
      <span>{catalog.projects?.[0]?.sessions.map((session) => session.sessionId).join(',')}</span>
      <button onClick={() => catalog.loadMore('p')}>Load more sessions</button>
    </div>;
  }
  try {
    root.render(<Fixture />);
    await wait(80);
    const view = host.querySelector<HTMLElement>('[data-catalog-count]');
    assert(view?.dataset.catalogCount === '2' && view.textContent?.includes('s-2,s-1'), 'catalog did not publish project heads');
    const catalogRequests = () => requests.filter((request) => new URL(request, 'http://cortex.local').pathname === '/api/session-catalog');
    assert(catalogRequests().length === 1 && new URL(catalogRequests()[0], 'http://cortex.local').searchParams.get('view') === 'projects', 'initial catalog mount eagerly requested project pages');
    setRequired([{ sessionId: 's-old' }]); await wait(50);
    assert(host.textContent?.includes('s-old') && host.querySelector<HTMLElement>('[data-catalog-count]')?.dataset.catalogCount === '3', 'selected/working resolver overlay did not render outside the durable head');
    setRequired([]); await wait(40);
    assert(!host.textContent?.includes('s-old') && host.querySelector<HTMLElement>('[data-catalog-count]')?.dataset.catalogCount === '2', 'stale required overlay did not clear');
    host.querySelector<HTMLButtonElement>('button')!.click();
    host.querySelector<HTMLButtonElement>('button')!.click();
    await wait(30);
    assert(Number(catalogRequests().length) === 2, `rapid Load more created ${catalogRequests().length - 1} project requests`);
    releaseSecondPage();
    await wait(80);
    const completeView = host.querySelector<HTMLElement>('[data-catalog-count]');
    assert(completeView?.dataset.catalogCount === '3', `mounted catalog did not append one project page: ${completeView?.dataset.catalogCount}`);
    assert(completeView.textContent?.includes('s-2,s-1,s-0'), `mounted catalog lost stable order: ${completeView.textContent}`);
    assert(Number(catalogRequests().length) === 2, `mounted catalog made ${catalogRequests().length} requests for two pages`);
    failRefresh = true;
    window.dispatchEvent(new Event('focus'));
    await wait(80);
    assert(completeView.dataset.catalogCount === '3' && completeView.textContent?.includes('s-2,s-1,s-0'), 'failed refresh discarded the mounted last-good catalog');
    assert(completeView.dataset.catalogError === 'fixture refresh failed', 'failed refresh did not surface its error');
    assertions.push('mounted catalog makes one head request, keeps required overlays separate, single-flights Load more, and preserves expanded last-good projects');
  } finally {
    root.unmount();
    window.fetch = originalFetch;
    host.remove();
  }
}

async function mountedCatalogPinMove(assertions: string[]): Promise<void> {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host), originalFetch = window.fetch, originalAlert = window.alert;
  const bodies: unknown[] = [];
  let failNext = false;
  const row = (slug: string) => ({ provider: 'local', homeIdentity: 'move-home', slug, projectLabel: slug.toUpperCase(), sessionId: `${slug}-1`, title: `${slug}-1`, updatedAt: 10 });
  const project = (slug: string, pinRank: number | null) => ({ slug, projectLabel: slug.toUpperCase(), sessions: [row(slug)], indexedSessionCount: 1, nextCursor: null, pinned: pinRank !== null, pinRank, projectWritable: true });
  window.alert = () => {};
  window.fetch = async (input, init) => {
    const url = new URL(String(input), 'http://cortex.local');
    if (url.pathname === '/api/project-pins') {
      bodies.push(JSON.parse(String(init?.body)));
      if (failNext) return Response.json({ error: 'pin failed' }, { status: 503 });
      return Response.json({ slug: 'c', pinned: true, pinnedAt: 1 });
    }
    if (url.pathname === '/api/session-catalog/resolve') return Response.json({ rows: [] });
    return Response.json({ projectionVersion: 1, provider: 'local', homeIdentity: 'move-home', generation: 'move-generation', coverage: { complete: true },
      projects: [project('a', 0), project('b', 1), project('c', 2), project('free', null)] });
  };
  let move!: ReturnType<typeof useSessionCatalog>['moveProjectPin'];
  function Fixture() {
    const catalog = useSessionCatalog('local', 0); move = catalog.moveProjectPin;
    return <div data-order={catalog.projects?.map((item) => item.slug).join(',') || ''} />;
  }
  const order = () => host.querySelector<HTMLElement>('[data-order]')?.dataset.order;
  try {
    root.render(<Fixture />); await wait(70);
    assert(order() === 'a,b,c,free', 'pinned order did not mount');
    move('c', 'a'); await wait(40);
    assert(order() === 'c,a,b,free', 'moving a pin did not reorder only the pinned group');
    assert(JSON.stringify(bodies.at(-1)) === '{"provider":"local","slug":"c","before":"a"}', 'moving a pin sent the wrong request');
    move('free', 'a'); await wait(20);
    assert(bodies.length === 1 && order() === 'c,a,b,free', 'an unpinned project must not move');
    failNext = true;
    move('a', null); await wait(120);
    assert(order() === 'a,b,c,free', 'a failed move did not reconcile the authoritative order');
    assertions.push('moving a pinned project reorders optimistically, sends one move, ignores unpinned projects and reconciles a failure');
  } finally {
    root.unmount(); host.remove(); window.fetch = originalFetch; window.alert = originalAlert;
  }
}

async function mountedCatalogPinTransaction(assertions: string[]): Promise<void> {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host), originalFetch = window.fetch, originalAlert = window.alert;
  let releasePin!: () => void;
  const pinGate = new Promise<void>((resolve) => { releasePin = resolve; });
  const row = (slug: string, id: string, updatedAt: number) => ({
    provider: 'local', homeIdentity: 'pin-home', slug, projectLabel: slug.toUpperCase(), sessionId: id, title: id, updatedAt,
  });
  window.alert = () => {};
  window.fetch = async (input) => {
    const url = new URL(String(input), 'http://cortex.local');
    if (url.pathname === '/api/project-pins') { await pinGate; return Response.json({ error: 'pin failed' }, { status: 503 }); }
    if (url.pathname === '/api/session-catalog/resolve') return Response.json({ rows: [] });
    return Response.json({
      projectionVersion: 1, provider: 'local', homeIdentity: 'pin-home', generation: 'pin-generation', coverage: { complete: true },
      projects: [
        { slug: 'a', projectLabel: 'A', sessions: [row('a', 'a-1', 10)], indexedSessionCount: 1, nextCursor: null, pinned: true, pinRank: 0, projectWritable: true },
        { slug: 'b', projectLabel: 'B', sessions: [row('b', 'b-1', 20)], indexedSessionCount: 1, nextCursor: null, pinned: false, pinRank: null, projectWritable: true },
      ],
    });
  };
  let toggle!: ReturnType<typeof useSessionCatalog>['toggleProjectPin'];
  let rename!: ReturnType<typeof useSessionCatalog>['renameSession'];
  function Fixture() {
    const catalog = useSessionCatalog('local', 0); toggle = catalog.toggleProjectPin; rename = catalog.renameSession;
    return <div data-order={catalog.projects?.map((project) => project.slug).join(',') || ''}
      data-pinning={String(catalog.projectPages.get('a')?.pinning === true)}>
      {catalog.projects?.map((project) => <span key={project.slug}>{project.slug}:{project.sessions[0]?.title}</span>)}
    </div>;
  }
  try {
    root.render(<Fixture />); await wait(70);
    assert(host.querySelector<HTMLElement>('[data-order]')?.dataset.order === 'a,b', 'authoritative pinned order did not mount');
    toggle('a', false); await wait(20);
    assert(host.querySelector<HTMLElement>('[data-order]')?.dataset.order === 'b,a', 'optimistic unpin did not immediately restore activity order');
    rename('b', 'b-1', 'B renamed during pin', 'b-1');
    releasePin(); await wait(100);
    const view = host.querySelector<HTMLElement>('[data-order]');
    assert(view?.dataset.order === 'a,b' && view.dataset.pinning === 'false', 'failed pin did not reconcile authoritative order/state');
    assert(host.textContent?.includes('B renamed during pin'), 'pin reconciliation overwrote a concurrent page mutation');
    assertions.push('project pin failure reconciles authoritative ranks without losing concurrent page state; optimistic unpin restores activity order');
  } finally {
    root.unmount(); host.remove(); window.fetch = originalFetch; window.alert = originalAlert;
  }
}

async function mountedCatalogGenerationRace(assertions: string[]): Promise<void> {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host), originalFetch = window.fetch;
  let releaseOld!: () => void, releaseNew!: () => void, releaseForceHead!: () => void;
  const oldGate = new Promise<void>((resolve) => { releaseOld = resolve; });
  const newGate = new Promise<void>((resolve) => { releaseNew = resolve; });
  const forceHeadGate = new Promise<void>((resolve) => { releaseForceHead = resolve; });
  let headCalls = 0, n5Calls = 0, n10Calls = 0;
  const row = (slug: string, id: string, updatedAt: number, generation: string) => ({
    provider: 'antigravity', homeIdentity: 'race-home', slug, projectLabel: slug.toUpperCase(), sessionId: id, title: id, updatedAt,
    revision: generation,
  });
  const heads = (generation: string) => Response.json({
    projectionVersion: 1, provider: 'antigravity', homeIdentity: 'race-home', generation, coverage: { complete: true },
    projects: [
      { slug: 'a', projectLabel: 'A', sessions: Array.from({ length: 5 }, (_, index) => row('a', `a-${index + 1}`, 100 - index, generation)),
        indexedSessionCount: 15, nextCursor: generation === 'g1' ? 'old' : 'n5', pinned: false, pinRank: null, projectWritable: false },
      { slug: 'b', projectLabel: 'B', sessions: [row('b', 'b-1', 50, generation)], indexedSessionCount: 1, nextCursor: null,
        pinned: false, pinRank: null, projectWritable: false },
    ],
  });
  const projectPage = (cursor: string, generation: string, ids: string[], nextCursor: string | null, status = 200) => Response.json(status === 200 ? {
    projectionVersion: 1, provider: 'antigravity', homeIdentity: 'race-home', generation, slug: 'a',
    sessions: ids.map((id, index) => row('a', id, 90 - index, generation)), indexedSessionCount: 15, nextCursor,
  } : { error: 'fixture page failed' }, { status });
  window.fetch = async (input) => {
    const url = new URL(String(input), 'http://cortex.local');
    if (url.pathname === '/api/session-catalog/resolve') return Response.json({ rows: [] });
    if (url.searchParams.get('view') === 'projects') {
      headCalls += 1;
      if (headCalls === 3) await forceHeadGate;
      return heads(headCalls === 1 ? 'g1' : 'g2');
    }
    const cursor = url.searchParams.get('cursor');
    if (cursor === 'old') { await oldGate; return projectPage('old', 'g1', ['stale-old'], null); }
    if (cursor === 'n5') {
      n5Calls += 1;
      if (n5Calls === 1) await newGate;
      return projectPage('n5', 'g2', ['a-6', 'a-7', 'a-8', 'a-9', 'a-10'], 'n10');
    }
    if (cursor === 'n10') {
      n10Calls += 1;
      if (n10Calls === 1) return Response.json({ error: 'cursor expired' }, { status: 409 });
      if (n10Calls === 2) return projectPage('n10', 'g2', [], null, 503);
      return projectPage('n10', 'g2', ['a-11', 'a-12', 'a-13', 'a-14', 'a-15'], null);
    }
    throw new Error(`unexpected catalog request ${url}`);
  };
  let load!: ReturnType<typeof useSessionCatalog>['loadMore'];
  let retry!: ReturnType<typeof useSessionCatalog>['retryProject'];
  let rename!: ReturnType<typeof useSessionCatalog>['renameSession'];
  function Fixture() {
    const catalog = useSessionCatalog('antigravity', 0); load = catalog.loadMore; retry = catalog.retryProject; rename = catalog.renameSession;
    const a = catalog.projects?.find((project) => project.slug === 'a');
    const b = catalog.projects?.find((project) => project.slug === 'b');
    const page = catalog.projectPages.get('a');
    return <div data-a-count={a?.sessions.length ?? -1} data-a-status={page?.status || ''} data-depth={page?.desiredDepth ?? -1}>
      <span>{a?.sessions.map((session) => session.sessionId).join(',')}</span><span>{b?.sessions[0]?.title}</span>
    </div>;
  }
  try {
    root.render(<Fixture />); await wait(70);
    load('a'); await wait(20);
    window.dispatchEvent(new Event('focus')); await wait(50);
    rename('b', 'b-1', 'B concurrent', 'b-1'); releaseNew(); await wait(80);
    releaseOld(); await wait(40);
    let view = host.querySelector<HTMLElement>('[data-a-count]');
    assert(view?.dataset.aCount === '10' && !host.textContent?.includes('stale-old'), 'new generation did not invalidate/replace the old page flight');
    assert(host.textContent?.includes('B concurrent'), 'target rebase overwrote another project mutation');

    load('a'); await wait(40);
    rename('b', 'b-1', 'B during force rebase', 'b-1'); releaseForceHead(); await wait(100);
    view = host.querySelector<HTMLElement>('[data-a-count]');
    assert(view?.dataset.aStatus === 'error' && view.dataset.depth === '15', 'deep rebase failure did not retain desired depth/error state');
    assert(host.textContent?.includes('B during force rebase'), 'force rebase failure overwrote concurrent state');
    retry('a'); await wait(120);
    view = host.querySelector<HTMLElement>('[data-a-count]');
    assert(view?.dataset.aCount === '15' && view.dataset.aStatus === 'idle', 'retry did not walk the deep rebase back to desired depth');
    assert(host.textContent?.includes('B during force rebase'), 'successful force rebase replaced unrelated current state');
    assertions.push('generation change invalidates late pages; tokenized target rebase preserves concurrent state and deep retry restores desired depth');
  } finally { root.unmount(); host.remove(); window.fetch = originalFetch; }
}

async function mountedCatalogDeleteRaces(assertions: string[]): Promise<void> {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host), originalFetch = window.fetch;
  let releasePage!: () => void, releaseRequired!: () => void;
  const pageGate = new Promise<void>((resolve) => { releasePage = resolve; });
  const requiredGate = new Promise<void>((resolve) => { releaseRequired = resolve; });
  let pageStarted = false, requiredStarted = false;
  const row = (id: string, updatedAt: number) => ({
    provider: 'grok', homeIdentity: 'delete-race-home', slug: 'p', projectLabel: 'Project', sessionId: id, title: id, updatedAt,
  });
  window.fetch = async (input) => {
    const url = new URL(String(input), 'http://cortex.local');
    if (url.pathname === '/api/session-catalog/resolve') {
      requiredStarted = true;
      await requiredGate;
      return Response.json({ rows: [row('delete-required', 80)] });
    }
    if (url.searchParams.get('view') === 'project') {
      pageStarted = true;
      await pageGate;
      return Response.json({
        projectionVersion: 1, provider: 'grok', homeIdentity: 'delete-race-home', generation: 'delete-g1', slug: 'p',
        sessions: [row('delete-page', 70)], indexedSessionCount: 6, nextCursor: null,
      });
    }
    return Response.json({
      projectionVersion: 1, provider: 'grok', homeIdentity: 'delete-race-home', generation: 'delete-g1', coverage: { complete: true },
      projects: [{ slug: 'p', projectLabel: 'Project', sessions: [row('keep-head', 100)], indexedSessionCount: 6,
        nextCursor: 'delete-next', pinned: false, pinRank: null, projectWritable: false }],
    });
  };
  let load!: ReturnType<typeof useSessionCatalog>['loadMore'];
  let remove!: ReturnType<typeof useSessionCatalog>['removeSession'];
  let setRequired!: ReturnType<typeof useSessionCatalog>['setRequiredSessionRefs'];
  function Fixture() {
    const catalog = useSessionCatalog('grok', 0); load = catalog.loadMore; remove = catalog.removeSession; setRequired = catalog.setRequiredSessionRefs;
    const project = catalog.projects?.find((entry) => entry.slug === 'p');
    return <div data-count={catalog.projectPages.get('p')?.indexedSessionCount ?? -1}
      data-ids={project?.sessions.map((session) => session.sessionId).join(',') || ''} />;
  }
  try {
    root.render(<Fixture />); await wait(70);
    load('p');
    setRequired([{ slug: 'p', sessionId: 'delete-required' }]);
    await wait(30);
    assert(pageStarted && requiredStarted, 'delete-race fixture did not start stale page and required resolver requests');
    remove('p', 'delete-page');
    remove('p', 'delete-required');
    remove('p', 'delete-required');
    await wait(30);
    let view = host.querySelector<HTMLElement>('[data-ids]');
    assert(view?.dataset.ids === 'keep-head' && view.dataset.count === '4',
      `optimistic/idempotent delete changed unrelated rows or count: ${view?.dataset.ids}/${view?.dataset.count}`);
    releasePage(); releaseRequired(); await wait(100);
    view = host.querySelector<HTMLElement>('[data-ids]');
    assert(view?.dataset.ids === 'keep-head', `pre-delete page/required response restored deleted rows: ${view?.dataset.ids}`);
    assertions.push('session delete fences stale project-page and required-session resolver responses while preserving unrelated rows');
  } finally { root.unmount(); host.remove(); window.fetch = originalFetch; }
}

async function mountedCatalogDeleteGenerationTail(assertions: string[]): Promise<void> {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host), originalFetch = window.fetch;
  let releaseRebase!: () => void;
  const rebaseGate = new Promise<void>((resolve) => { releaseRebase = resolve; });
  let headCalls = 0, rebaseStarted = false;
  const row = (id: string, updatedAt: number) => ({
    provider: 'kimi', homeIdentity: 'delete-tail-home', slug: 'p', projectLabel: 'Project', sessionId: id, title: id, updatedAt,
  });
  const headRows = Array.from({ length: 5 }, (_, index) => row(`keep-${index + 1}`, 100 - index));
  window.fetch = async (input) => {
    const url = new URL(String(input), 'http://cortex.local');
    if (url.pathname === '/api/session-catalog/resolve') return Response.json({ rows: [] });
    if (url.searchParams.get('view') === 'projects') {
      headCalls += 1;
      const generation = headCalls === 1 ? 'tail-g1' : 'tail-g2';
      return Response.json({
        projectionVersion: 1, provider: 'kimi', homeIdentity: 'delete-tail-home', generation, coverage: { complete: true },
        projects: [{ slug: 'p', projectLabel: 'Project', sessions: headRows, indexedSessionCount: headCalls === 1 ? 7 : 6,
          nextCursor: headCalls === 1 ? 'tail-old' : 'tail-new', pinned: false, pinRank: null, projectWritable: false }],
      });
    }
    const cursor = url.searchParams.get('cursor');
    if (cursor === 'tail-old') return Response.json({
      projectionVersion: 1, provider: 'kimi', homeIdentity: 'delete-tail-home', generation: 'tail-g1', slug: 'p',
      sessions: [row('delete-tail', 80), row('keep-tail', 79)], indexedSessionCount: 7, nextCursor: null,
    });
    if (cursor === 'tail-new') {
      rebaseStarted = true;
      await rebaseGate;
      return Response.json({
        projectionVersion: 1, provider: 'kimi', homeIdentity: 'delete-tail-home', generation: 'tail-g2', slug: 'p',
        sessions: [row('keep-tail', 79)], indexedSessionCount: 6, nextCursor: null,
      });
    }
    throw new Error(`unexpected delete-tail catalog request ${url}`);
  };
  let load!: ReturnType<typeof useSessionCatalog>['loadMore'];
  function Fixture() {
    const catalog = useSessionCatalog('kimi', 0); load = catalog.loadMore;
    const project = catalog.projects?.find((entry) => entry.slug === 'p');
    const projectPage = catalog.projectPages.get('p');
    return <div data-count={project?.sessions.length ?? -1} data-depth={projectPage?.desiredDepth ?? -1}
      data-ids={project?.sessions.map((session) => session.sessionId).join(',') || ''} />;
  }
  try {
    root.render(<Fixture />); await wait(70);
    load('p'); await wait(70);
    let view = host.querySelector<HTMLElement>('[data-ids]');
    assert(view?.dataset.ids?.includes('delete-tail') && view.dataset.count === '7', 'delete-tail fixture did not expand the old generation');
    window.dispatchEvent(new Event('focus')); await wait(60);
    view = host.querySelector<HTMLElement>('[data-ids]');
    assert(headCalls >= 2 && rebaseStarted, 'delete-tail fixture did not start the new-generation rebase');
    assert(!view?.dataset.ids?.includes('delete-tail') && view?.dataset.count === '5' && view.dataset.depth === '10',
      `new generation retained deleted expanded tail before rebase: ${view?.dataset.ids}`);
    releaseRebase(); await wait(100);
    view = host.querySelector<HTMLElement>('[data-ids]');
    assert(view?.dataset.count === '6' && view.dataset.ids?.includes('keep-tail') && !view.dataset.ids.includes('delete-tail'),
      `authoritative rebase did not restore requested depth without deleted tail: ${view?.dataset.ids}`);
    assertions.push('catalog generation change drops expanded stale tail immediately and refills requested depth from authoritative rows');
  } finally { root.unmount(); host.remove(); window.fetch = originalFetch; }
}

async function mountedForkDialog(assertions: string[]): Promise<void> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const originalFetch = window.fetch;
  const requests: Array<{ url: string; body: unknown }> = [];
  const prepared: { current: PreparedForkDraft | null } = { current: null };
  let closed = 0;
  let prepareFailures = 1;
  const historyPage = { forkId: 'fork-mounted-001', direction: 'backward', start: 0, end: 2, nextCursor: null,
    messages: [{ role: 'user', text: 'old prompt' }, { role: 'assistant', text: 'old answer' }] };
  localStorage.clear();
  window.fetch = async (input, init) => {
    const url = String(input);
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
    requests.push({ url, body });
    if (url === '/api/session-forks') {
      if (prepareFailures-- > 0) {
        await wait(30);
        return new Response(JSON.stringify({ error: 'fixture prepare failed' }), { status: 503, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({
        forkId: 'fork-mounted-001', cwd: '/tmp/fork-mounted', messageCount: 2,
        omissions: { version: 1, policy: 'visible_text_only', imageAssets: 2, toolUses: 1, reasoningMessages: 1, usageMessages: 1, schedules: 0, changeSummaries: 0, presentationMetadataMessages: 1 },
      }), { status: 201, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.endsWith('/first-send-capability')) {
      return new Response(JSON.stringify({ capability: 'capability-mounted' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    assert(url.includes('/history?'), `unexpected fork fixture request: ${url}`);
    return Response.json(historyPage);
  };
  try {
    root.render(<NativeViewOcclusionProvider><ForkSessionDialog
      source={{ provider: 'codex', slug: 'source-slug', sessionId: 'source-id', title: 'Source title' }}
      onClose={() => { closed += 1; }}
      onPrepared={(value) => { prepared.current = value; }}
    /></NativeViewOcclusionProvider>);
    await wait(40);
    const close = host.querySelector<HTMLButtonElement>('button[aria-label="Close fork dialog"]');
    assert(close && document.activeElement === close, 'fork dialog did not focus its close action');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    assert(closed === 1, 'fork dialog Escape action did not close exactly once');
    const dialog = host.querySelector<HTMLElement>('[role="dialog"]');
    assert(dialog, 'fork dialog surface did not mount');
    const backgrounds = new Set<string>();
    for (const [surface, text, fontSize] of [['#101418', '#f5f7fa', '12px'], ['#f7f8fa', '#101418', '16px'], ['#20242a', '#ffffff', '20px']] as const) {
      document.documentElement.style.setProperty('--cortex-surface', surface);
      document.documentElement.style.setProperty('--cortex-surface-2', surface);
      document.documentElement.style.setProperty('--cortex-text', text);
      document.documentElement.style.setProperty('--cortex-text-muted', text);
      document.documentElement.style.setProperty('--cortex-accent', '#43d17d');
      document.documentElement.style.setProperty('--cortex-danger', '#ff5566');
      document.documentElement.style.setProperty('--cortex-line', '255,255,255');
      document.documentElement.style.fontSize = fontSize;
      await wait(0);
      const computed = getComputedStyle(dialog);
      backgrounds.add(computed.backgroundColor);
      assert(computed.color !== 'rgba(0, 0, 0, 0)' && Number.parseFloat(computed.fontSize) > 0, 'fork dialog lost theme/font styles');
    }
    assert(backgrounds.size === 3, 'fork dialog did not respond to the theme token matrix');
    window.resizeTo(360, 720);
    await wait(40);
    assert(dialog.getBoundingClientRect().width <= window.innerWidth, 'fork dialog overflowed a narrow Electron viewport');
    const select = host.querySelector('select');
    assert(select instanceof HTMLSelectElement, 'fork provider picker did not mount');
    const selectSetter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
    assert(selectSetter, 'select value setter is unavailable');
    selectSetter.call(select, 'claude');
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await wait(0);
    const submit = [...host.querySelectorAll('button')].find((button) => button.textContent === 'Create fork draft');
    assert(submit instanceof HTMLButtonElement, 'fork submit button did not mount');
    submit.click();
    await wait(0);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    assert(closed === 1, 'busy fork dialog must ignore Escape');
    await wait(60);
    const error = host.querySelector<HTMLElement>('[role="alert"]');
    assert(error?.textContent === 'fixture prepare failed' && !submit.disabled, 'fork prepare failure did not restore a retryable dialog');
    submit.click();
    await wait(100);
    assert(prepared.current?.provider === 'claude' && prepared.current.forkId === 'fork-mounted-001', 'mounted fork dialog did not return the selected target');
    assert(prepared.current.omissions?.imageAssets === 2 && prepared.current.omissions.toolUses === 1, 'mounted fork dialog lost server-owned fidelity counts');
    assert(prepared.current.inheritedMessages.length === 2 && prepared.current.inheritedMessages[1]?.text === 'old answer', 'mounted fork dialog did not retain inherited history');
    const prepareRequests = requests.filter(request => request.url === '/api/session-forks');
    assert(prepareRequests.length === 2 && prepareRequests.every(request => (request.body as { targetProvider?: string })?.targetProvider === 'claude'), 'fork prepare/retry used the wrong target provider');
    const historyRequest = requests.find(request => request.url.includes('/history?'));
    assert(historyRequest?.url.includes('direction=backward') && historyRequest.url.includes('cursor=2')
      && historyRequest.url.includes('limit=100'), 'fork history request did not use its bounded latest window');
    const preparedDraft = prepared.current;
    savePreparedForkDraft(preparedDraft);
    const persistedDraftHint = localStorage.getItem('cortex.session-fork-prepared.v1') || '';
    assert(!persistedDraftHint.includes(preparedDraft.capability)
      && !persistedDraftHint.includes('/tmp/fork-mounted')
      && !persistedDraftHint.includes('old prompt'), 'prepared-draft hint persisted capability, cwd, or inherited content');
    const recoveryFetcher: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith('/first-send-capability')) return new Response(JSON.stringify({ capability: 'fresh-relaunch-capability' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      if (url.includes('/history?')) return Response.json(historyPage);
      return new Response(JSON.stringify({
        state: 'ready_draft', cwd: '/tmp/fork-mounted', messageCount: 2,
        source: { provider: 'codex', slug: 'source-slug', sessionId: 'source-id' },
        omissions: preparedDraft.omissions,
        target: null,
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    const recoveredReady = await restoreLatestPreparedForkDraft(recoveryFetcher);
    assert(recoveredReady?.state === 'ready_draft' && recoveredReady.draft.capability === 'fresh-relaunch-capability', 'ready draft did not mint a fresh relaunch capability');
    let uncertaintyCalls = 0;
    const uncertain = await restoreLatestPreparedForkDraft(async () => {
      uncertaintyCalls += 1;
      return new Response(JSON.stringify({
        state: 'reconciliation_required', cwd: '/tmp/fork-mounted', messageCount: 2,
        source: { provider: 'codex', slug: 'source-slug', sessionId: 'source-id' }, target: null,
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    assert(uncertain?.state === 'reconciliation_required' && uncertaintyCalls === 1, 'uncertain relaunch must not read history or mint another capability');
    const recoveredAdopted = await restoreLatestPreparedForkDraft(async (input) => String(input).includes('/history?')
      ? Response.json(historyPage)
      : new Response(JSON.stringify({
          state: 'adopted', cwd: '/tmp/fork-mounted', messageCount: 2,
          source: { provider: 'codex', slug: 'source-slug', sessionId: 'source-id' },
          target: { provider: 'claude', sessionId: 'adopted-child', slug: 'child-slug', cwd: '/tmp/fork-mounted' },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    assert(recoveredAdopted?.state === 'adopted' && recoveredAdopted.target.sessionId === 'adopted-child', 'adopted relaunch did not restore the canonical target');
    const staleHint = JSON.parse(localStorage.getItem('cortex.session-fork-prepared.v1') || '{}');
    for (const value of Object.values(staleHint) as Array<{ updatedAt: number }>) value.updatedAt = Date.now() - 25 * 60 * 60 * 1000;
    localStorage.setItem('cortex.session-fork-prepared.v1', JSON.stringify(staleHint));
    const recoveredStale = await restoreLatestPreparedForkDraft(async () => { throw new Error('a stale draft hint must not be revalidated'); });
    assert(recoveredStale === null && localStorage.getItem('cortex.session-fork-prepared.v1') === '{}', 'a draft hint older than a day was reopened or kept');
    assert(!localStorage.getItem('cortex.session-fork-prepared.v1')?.includes(preparedDraft.forkId), 'adopted recovery retained its prepared-draft hint');
    assertions.push('mounted fork dialog preserves focus/busy Escape, retry, and theme/font/narrow styles while preparing a cross-provider draft');
  } finally {
    window.resizeTo(800, 600);
    document.documentElement.removeAttribute('style');
    root.unmount();
    window.fetch = originalFetch;
    host.remove();
  }
}

async function mountedForkLineage(assertions: string[]): Promise<void> {
  const inherited = [{ role: 'user' as const, text: 'parent prompt' }, { role: 'assistant' as const, text: 'parent answer' }];
  const child = [{ role: 'user' as const, text: 'child prompt' }, { role: 'assistant' as const, text: 'child answer' }];
  const lineage = {
    forkId: 'fork-lineage-mounted',
    source: { provider: 'codex' as const, slug: 'parent-slug', sessionId: 'parent-id', title: 'Parent title' },
    inheritedMessages: inherited,
    inheritedMessageCount: 2,
    earlierCursor: null,
    omissions: { version: 1 as const, policy: 'visible_text_only' as const, imageAssets: 2, toolUses: 1, reasoningMessages: 1, usageMessages: 1, schedules: 0, changeSummaries: 0, presentationMetadataMessages: 1 },
  };
  localStorage.clear();
  const draft: PreparedForkDraft = {
    forkId: lineage.forkId,
    forkRequestId: 'fork-lineage-request',
    capability: 'not-persisted-by-target-link',
    provider: 'claude',
    cwd: '/tmp/fork-lineage',
    inheritedMessages: inherited,
    inheritedMessageCount: inherited.length,
    earlierCursor: null,
    sourceTitle: lineage.source.title,
    source: lineage.source,
  };
  saveForkTargetLink(draft, { provider: 'claude', sessionId: 'child-id', slug: 'child-slug', cwd: '/tmp/fork-lineage' });
  const restored = await restoreForkTargetLineage({
    provider: 'claude',
    sessionId: 'child-id',
    fetcher: async (input) => String(input).includes('/history?')
      ? new Response(JSON.stringify({ forkId: lineage.forkId, direction: 'backward', start: 0, end: inherited.length, messages: inherited, nextCursor: null }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      : new Response(JSON.stringify({
          state: 'adopted',
          messageCount: inherited.length,
          omissions: lineage.omissions,
          source: { provider: 'codex', slug: 'parent-slug', sessionId: 'parent-id' },
          target: { provider: 'claude', sessionId: 'child-id', slug: 'child-slug', cwd: '/tmp/fork-lineage' },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
  });
  assert(restored?.source.provider === 'codex' && restored.inheritedMessages.length === 2 && restored.earlierCursor === null, 'durable target link did not restore server-owned lineage');
  assert(restored.omissions?.imageAssets === 2, 'durable target restoration lost server-owned fidelity counts');
  const secondDraft: PreparedForkDraft = {
    ...draft,
    forkId: 'fork-lineage-mounted-second',
    forkRequestId: 'fork-lineage-request-second',
    provider: 'grok',
    sourceTitle: 'Child title',
    source: { provider: 'claude', slug: 'child-slug', sessionId: 'child-id', title: 'Child title' },
  };
  saveForkTargetLink(secondDraft, { provider: 'grok', sessionId: 'grandchild-id', slug: 'grandchild-slug', cwd: '/tmp/fork-lineage' });
  const secondRestored = await restoreForkTargetLineage({
    provider: 'grok',
    sessionId: 'grandchild-id',
    fetcher: async (input) => String(input).includes('/history?')
      ? new Response(JSON.stringify({ forkId: secondDraft.forkId, direction: 'backward', start: 0, end: inherited.length, messages: inherited, nextCursor: null }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      : new Response(JSON.stringify({
          state: 'adopted',
          messageCount: inherited.length,
          source: { provider: 'claude', slug: 'child-slug', sessionId: 'child-id' },
          target: { provider: 'grok', sessionId: 'grandchild-id', slug: 'grandchild-slug', cwd: '/tmp/fork-lineage' },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
  });
  assert(secondRestored?.source.sessionId === 'child-id' && restored.source.sessionId === 'parent-id', 'fork-of-fork target links did not preserve two-level parent traversal');
  const longHistory = Array.from({ length: 205 }, (_, index) => ({ role: index % 2 ? 'assistant' as const : 'user' as const, text: `inherited-${index}` }));
  let pagedLineage: ForkLineageUi = { ...lineage, inheritedMessages: longHistory.slice(105), inheritedMessageCount: longHistory.length, earlierCursor: 105 };
  const retainedTail = pagedLineage.inheritedMessages[0];
  const historyFetcher: typeof fetch = async (input) => {
    const url = new URL(String(input), 'http://cortex.local');
    assert(url.searchParams.get('direction') === 'backward', 'inherited history must page backward from the server cursor');
    const cursor = Number(url.searchParams.get('cursor'));
    const limit = Number(url.searchParams.get('limit'));
    const start = Math.max(0, cursor - limit);
    const messages = longHistory.slice(start, cursor);
    return new Response(JSON.stringify({ forkId: lineage.forkId, direction: 'backward', start, end: cursor, messages, nextCursor: start > 0 ? start : null }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  pagedLineage = (await readEarlierForkLineagePage(pagedLineage, historyFetcher))!;
  pagedLineage = (await readEarlierForkLineagePage(pagedLineage, historyFetcher))!;
  assert(pagedLineage.inheritedMessages.length === 205 && pagedLineage.inheritedMessages[0]?.text === 'inherited-0' && pagedLineage.earlierCursor === null,
    'bounded inherited paging did not recover history older than 100 rows');
  assert(pagedLineage.inheritedMessages[105] === retainedTail, 'prepend must preserve the identity of already-rendered inherited messages');
  assert(JSON.stringify(forkLineageMessages(lineage, child)) === JSON.stringify([...inherited, ...child]), 'fork lineage prefix was not merged exactly once');
  assert(forkLineageMessages(undefined, child) === child, 'ordinary chats must retain message identity');
  // A fork's inherited prefix waits until the child's own older pages are loaded,
  // otherwise unloaded child days hide between the parent's messages and today's.
  for (const partial of [{ workerEarlierPending: true }, { page: { pageStart: 100 } }]) {
    const held = forkLineagePresentation({ forkLineage: lineage, ...partial });
    assert(held.visible === undefined && held.heldBackCount === inherited.length, 'inherited history rendered above a partial child window');
    assert(forkLineageMessages(held.visible, child) === child, 'a partial child window must render only child messages');
  }
  for (const complete of [{}, { workerEarlierPending: false }, { workerEarlierPending: false, page: { pageStart: 100 } }, { page: { pageStart: 0 } }]) {
    const shown = forkLineagePresentation({ forkLineage: lineage, ...complete });
    assert(shown.visible === lineage && shown.heldBackCount === 0, 'inherited history must render once the child history is complete');
  }
  assert(forkLineagePresentation({ workerEarlierPending: true }).heldBackCount === 0, 'ordinary chats hold nothing back');
  const parent = forkParentChat(lineage);
  assert(parent.key === 'codex:local:parent-slug:parent-id' && parent.base.sendUrl?.includes('provider=codex'), 'fork parent descriptor lost exact provider identity');
  const readOnlyParent = forkParentChat({
    ...lineage,
    source: { provider: 'antigravity', slug: 'imported', sessionId: 'import:parent-id', title: 'Imported parent' },
  });
  assert(readOnlyParent.base.sendUrl === undefined, 'read-only imported parent must not gain a send route');
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let opened = 0;
  try {
    root.render(<ForkLineageButton lineage={lineage} onOpenParent={() => { opened += 1; }} />);
    await wait(30);
    const button = host.querySelector('button');
    assert(button instanceof HTMLButtonElement && button.getAttribute('aria-label') === 'Open parent conversation: Parent title', 'fork lineage button label is incorrect');
    assert(button.title.includes('Not inherited: 2 image asset(s), 1 tool call(s)'), 'fork lineage action did not disclose portable omissions');
    button.click();
    assert(opened === 1, 'fork lineage parent action did not fire exactly once');
    assertions.push('mounted fork lineage restores two-level parent links and pages all inherited history with one exact prefix');
  } finally {
    root.unmount();
    host.remove();
  }
}

async function mountedChatPopupLifecycle(assertions: string[]): Promise<void> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const originalFetch = window.fetch;
  const originalNative = window.claudeSessions;
  let focusAttention: ((kind: 'approval' | 'question') => void) | undefined;
  window.claudeSessions = { ...originalNative, taskNotifications: {
    onFocusAttention: callback => { focusAttention = callback; return () => { focusAttention = undefined; }; },
  } };
  let peerActive = false;
  let pageReads = 0;
  let interruptTurnId: string | null = null;
  let approvalPosts = 0;
  let nonWorkerReads = 0;
  let peerController: ReadableStreamDefaultController<Uint8Array> | null = null;
  let streamFrom: string[] = [];
  let replayGapOnce = true;
  const encoder = new TextEncoder();
  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://cortex.local');
    const controls = popupControlFixture(url);
    if (controls) return controls;
    if (url.pathname.endsWith('/page')) {
      pageReads += 1;
      return new Response(JSON.stringify(page({ generation: `popup-${pageReads}`, text: pageReads > 1 ? 'reconciled durable transcript' : 'popup initial transcript' })), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.pathname === '/api/session/popup-project/popup-session') {
      nonWorkerReads += 1;
      return new Response(JSON.stringify({ messages: [{ role: 'assistant', text: `non-worker durable ${nonWorkerReads}` }], title: 'Non-worker popup' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.pathname === '/api/session/live-turn') {
      if (init?.headers && new Headers(init.headers).get('Accept') === 'application/x-ndjson') {
        const from = url.searchParams.get('from') || '';
        streamFrom.push(from);
        if (replayGapOnce) {
          replayGapOnce = false;
          return new Response(JSON.stringify({ error: 'replay_gap' }), { status: 409, headers: { 'Content-Type': 'application/json' } });
        }
        return new Response(new ReadableStream<Uint8Array>({
          start(controller) {
            peerController = controller;
            controller.enqueue(encoder.encode('{"seq":1,"event":{"type":"turn","turnId":"peer-turn"}}\n'));
            controller.enqueue(encoder.encode('{"seq":2,"event":{"type":"approval","id":"peer-approval","kind":"tool","title":"review"}}\n'));
          },
          cancel() { peerController = null; },
        }), { status: 200, headers: { 'Content-Type': 'application/x-ndjson' } });
      }
      return new Response(JSON.stringify({ active: peerActive, turnId: peerActive ? 'peer-turn' : undefined }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.pathname.endsWith('/approval')) {
      approvalPosts += 1;
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.pathname.endsWith('/interrupt')) {
      interruptTurnId = JSON.parse(String(init?.body || '{}')).turnId || null;
      peerController?.enqueue(encoder.encode('{"seq":3,"event":{"type":"stopped"}}\n'));
      peerController?.enqueue(encoder.encode('{"seq":4,"event":{"type":"turn_finished","state":"stopped"}}\n'));
      peerActive = false;
      peerController?.close();
      peerController = null;
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    throw new Error(`Unexpected popup fetch ${url.pathname}`);
  }) as typeof fetch;
  try {
    root.render(<ChatPopupSession target={{ provider: 'codex', slug: 'popup-project', sessionId: 'popup-session' }} />);
    await wait(180);
    assert(host.textContent?.includes('popup initial transcript'), `popup did not mount its worker-backed initial transcript: ${JSON.stringify({ pageReads, text: host.textContent?.slice(0, 1200) })}`);
    const main = host.querySelector<HTMLElement>('#main');
    assert(main && getComputedStyle(main).height !== 'auto', 'popup #main root is not height constrained');
    peerActive = true;
    focusAttention?.('approval');
    await wait(2_200);
    assert(streamFrom[0] === 'oldest', 'popup did not begin a peer turn from the retained oldest event');
    await wait(80);
    const approval = Array.from(host.querySelectorAll('button')).find((button) => button.textContent?.includes('Allow once')) as HTMLButtonElement | undefined;
    assert(approval, 'popup did not render peer approval state');
    assert(document.activeElement?.closest('.approval-message'), 'notification click did not focus the asynchronously rendered approval');
    approval.click();
    await wait(40);
    assert(approvalPosts === 1 && !host.textContent?.includes('Always allow this action'), 'popup did not clear resolved approval state');
    const stop = host.querySelector<HTMLButtonElement>('[aria-label="Stop generating"]');
    assert(stop, 'popup did not expose Stop while observing a peer turn');
    stop.click();
    await wait(150);
    assert(interruptTurnId === 'peer-turn', 'popup Stop used a stale completed direct turn instead of the observed turn');
    assert(pageReads >= 2 && host.textContent?.includes('reconciled durable transcript'), 'peer terminal did not reconcile durable transcript truth');
    assert(streamFrom.includes('latest'), 'replay-gap recovery did not attach from the latest live edge');
    root.unmount();
    host.remove();
    const nonWorkerHost = document.createElement('div');
    document.body.append(nonWorkerHost);
    const nonWorkerRoot = createRoot(nonWorkerHost);
    peerActive = true;
    streamFrom = [];
    try {
      nonWorkerRoot.render(<ChatPopupSession target={{ provider: 'claude', slug: 'popup-project', sessionId: 'popup-session' }} />);
      await wait(1_500);
      const terminalController = peerController as ReadableStreamDefaultController<Uint8Array> | null;
      assert(terminalController, 'non-worker popup did not subscribe to the peer stream');
      terminalController.enqueue(encoder.encode('{"seq":3,"event":{"type":"done","reply":"done"}}\n'));
      terminalController.enqueue(encoder.encode('{"seq":4,"event":{"type":"turn_finished","state":"done"}}\n'));
      peerActive = false;
      terminalController.close();
      peerController = null;
      await wait(1_000);
      assert(nonWorkerReads >= 2, `non-worker popup did not refetch durable transcript after peer terminal (${nonWorkerReads} reads)`);
    } finally {
      nonWorkerRoot.unmount();
      nonWorkerHost.remove();
    }
    assertions.push('mounted ChatPopupSession discovers idle peer work, recovers replay gaps at latest, clears approval, stops the observed turn, reconciles terminal transcript, and constrains #main layout');
  } finally {
    root.unmount();
    window.fetch = originalFetch;
    window.claudeSessions = originalNative;
    host.remove();
  }
}

async function run(): Promise<void> {
  const assertions: string[] = [];
  try {
    if (new URLSearchParams(window.location.search).has('brainHistoryOnly')) {
      await verifyBrainHistory(assertions);
      window.__sessionTranscriptRendererResult = { ok: true, assertions };
      return;
    }
    if (new URLSearchParams(window.location.search).has('headerToolsOnly')) {
      await verifyHeaderToolsMenu(assertions);
      window.__sessionTranscriptRendererResult = { ok: true, assertions };
      return;
    }
    if (new URLSearchParams(window.location.search).has('sessionSideChatOnly')) {
      await verifySessionSideChatSelection(assertions);
      window.__sessionTranscriptRendererResult = { ok: true, assertions };
      return;
    }
    if (new URLSearchParams(window.location.search).has('selectionReplyOnly')) {
      await verifySelectionReply(assertions);
      window.__sessionTranscriptRendererResult = { ok: true, assertions };
      return;
    }
    if (new URLSearchParams(window.location.search).has('composerVoiceStopOnly')) {
      await verifyComposerVoiceStop();
      window.__sessionTranscriptRendererResult = { ok: true, assertions: ['voice Stop and host/spoken end-call restore dictation; executor completion, errors and stale events retain call ownership'] };
      return;
    }
    if (new URLSearchParams(window.location.search).has('composerToolbarOnly')) {
      await verifyComposerToolbar();
      window.__sessionTranscriptRendererResult = { ok: true, assertions: ['composer toolbar order, grouped options, callbacks, draft preservation and manual voice Stop; 18 theme/font/width layouts'] };
      return;
    }
    if (new URLSearchParams(window.location.search).has('catalogUiOnly')) {
      await verifyCatalogTimeoutRecovery();
      assertions.push('catalog per-page deadlines, cold-start allowance, retry recovery, provider isolation and cleanup');
      await mountedSessionCatalog(assertions);
      await mountedCatalogPinTransaction(assertions);
      await mountedCatalogPinMove(assertions);
      await mountedCatalogGenerationRace(assertions);
      await mountedCatalogDeleteRaces(assertions);
      await mountedCatalogDeleteGenerationTail(assertions);
      window.__sessionTranscriptRendererResult = { ok: true, assertions };
      return;
    }
    if (new URLSearchParams(window.location.search).has('workUiOnly')) {
      await verifyReasoningFirstWork(assertions);
      window.__sessionTranscriptRendererResult = { ok: true, assertions };
      return;
    }
    if (new URLSearchParams(window.location.search).has('reattachLiveOnly')) {
      await verifySessionReattachLive(assertions);
      window.__sessionTranscriptRendererResult = { ok: true, assertions };
      return;
    }
    if (new URLSearchParams(window.location.search).has('newSessionIsolationOnly')) {
      await verifyNewSessionViewIsolation(assertions);
      window.__sessionTranscriptRendererResult = { ok: true, assertions };
      return;
    }
    if (new URLSearchParams(window.location.search).has('chatPopupOnly')) {
      await verifyImagePreviewTransition();
      await verifyComposerSubmit();
    await verifyComposerToolbar({ fullMatrix: false });
      await mountedChatPopupLifecycle([]);
      await notificationPopupRegression();
      window.__sessionTranscriptRendererResult = { ok: true, assertions: ['local image stays visible across remote transcript replacement', 'popup lifecycle, tools, attachments, cross-window approvals and project Open with passed'] };
      return;
    }
    if (new URLSearchParams(window.location.search).has('notificationUiOnly')) {
      await notificationUiRegression();
      await verifyNotificationSidebarReveal();
      assertions.push('mounted notification settings preserves one-write volume gestures including outside release and renders safe localized toast labels');
      window.__sessionTranscriptRendererResult = { ok: true, assertions };
      return;
    }
    if (new URLSearchParams(window.location.search).has('sidebarHygieneOnly')) {
      await verifySidebarHygiene(assertions);
      window.__sessionTranscriptRendererResult = { ok: true, assertions };
      return;
    }
    if (new URLSearchParams(window.location.search).has('uiReadsOnly')) {
      await verifyUiReads(assertions);
      await verifyProgramCapabilityGate(assertions);
      window.__sessionTranscriptRendererResult = { ok: true, assertions };
      return;
    }
    if (new URLSearchParams(window.location.search).has('catalogConditionalOnly')) {
      await verifyConditionalCatalog(assertions);
      window.__sessionTranscriptRendererResult = { ok: true, assertions };
      return;
    }
    if (new URLSearchParams(window.location.search).has('runtimePollingOnly')) {
      await verifySharedRuntimeDeadline(assertions);
      await verifyDesktopRuntimeReconciliation(assertions);
      await verifyRuntimeLifecycle(assertions);
      window.__sessionTranscriptRendererResult = { ok: true, assertions };
      return;
    }
    if (new URLSearchParams(window.location.search).has('pageEtagOnly')) {
      await verifyConditionalWorkerConsumers(assertions);
      window.__sessionTranscriptRendererResult = { ok: true, assertions };
      return;
    }
    if (new URLSearchParams(window.location.search).has('loadMoreOnly')) {
      await mountedScrollAnchor(assertions);
      await verifyLoadMoreInteraction();
      assertions.push('older history crosses raw pages to an earlier user-turn boundary in one gesture');
      window.__sessionTranscriptRendererResult = { ok: true, assertions };
      return;
    }
    if (new URLSearchParams(window.location.search).has('sendScrollOnly')) {
      await verifySendScrollFollow(assertions);
      window.__sessionTranscriptRendererResult = { ok: true, assertions };
      return;
    }
    if (new URLSearchParams(window.location.search).has('navigationScrollOnly')) {
      await verifySessionNavigationScroll(assertions);
      window.__sessionTranscriptRendererResult = { ok: true, assertions };
      return;
    }
    if (new URLSearchParams(window.location.search).has('forkLineageOnly')) {
      await mountedForkLineage(assertions);
      window.__sessionTranscriptRendererResult = { ok: true, assertions };
      return;
    }
    await verifyImagePreviewTransition();
    assertions.push('local image stays visible across remote transcript replacement');
    await verifyNewSessionViewIsolation(assertions);
    await verifyLoadMoreInteraction();
    await verifyProviderModelDiscovery();
    await verifyForkFromHereUi();
    await verifySessionReadyGate();
    await verifyReasoningFirstWork(assertions);
    await verifyComposerSubmit();
    await verifyComposerToolbar({ fullMatrix: false });
    await verifyConditionalWorkerConsumers(assertions);
    await mountedBridgeUpdateLoop(assertions);
    await mountedVoiceWorkStepTransition(assertions);
    await mountedTranslationListChanges(assertions);
    await mountedTranslationErrorCallback(assertions);
    await mountedBridgeLifecyclePagingAndNavigation(assertions);
    await mountedInitialFragmentContinuation(assertions);
    await mountedScrollAnchor(assertions);
    await verifyStreamingScrollRelease(assertions);
    await verifySessionNavigationScroll(assertions);
    await verifySessionFind(assertions);
    await verifySelectionReply(assertions);
    await mountedTranscriptWindow(assertions);
    await mountedChatVisualMatrix(assertions);
    await mountedProfilerIsolation(assertions);
    await verifySendScrollFollow(assertions);
    await mountedSidebarWindow(assertions);
    await mountedSessionActivity(assertions);
    await mountedSessionCatalog(assertions);
    await mountedCatalogPinTransaction(assertions);
    await mountedCatalogPinMove(assertions);
    await mountedCatalogGenerationRace(assertions);
    await mountedCatalogDeleteRaces(assertions);
    await mountedCatalogDeleteGenerationTail(assertions);
    await mountedForkDialog(assertions);
    await mountedForkLineage(assertions);
    await mountedChatPopupLifecycle(assertions);
    await notificationPopupRegression();
    assertions.push('native-consent onboarding and Settings recovery; short peer terminal/auth; canonical/live dedup; popup composer fits all font scales');
    window.__sessionTranscriptRendererResult = { ok: true, assertions };
  } catch (error) {
    window.__sessionTranscriptRendererResult = {
      ok: false,
      assertions,
      error: error instanceof Error ? `${error.message}\n${error.stack || ''}` : String(error),
    };
  }
}

void run();
