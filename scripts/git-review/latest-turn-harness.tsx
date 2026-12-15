import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { NextIntlClientProvider } from 'next-intl';
import en from '../../messages/en.json';
import { ChatShell } from '../../components/chat/ChatShell';
import ChatChangeReviewPanel from '../../components/git-review/ChatChangeReviewPanel';
import { FileViewerHost } from '../../components/file-viewer/FileViewerHost';
import { NativeViewOcclusionProvider } from '../../components/NativeViewOcclusion';
import { clearLiveTurnTail, publishLiveTurnTail } from '../../lib/live-turn-tail';
import { useAppStore } from '../../lib/stores/app-store';
import type { ChatMessage, MessageChangeSummary } from '../../lib/types';

type Scenario = 'deleted-file' | 'history' | 'changed-zero-changed' | 'active' | 'duplicates' | 'ambiguous' | 'zero-only';

interface RenderOptions {
  scenario?: Scenario;
  loading?: boolean;
  messagesNull?: boolean;
  conversationKey?: string;
  conversationEpoch?: number;
  provider?: 'codex' | 'claude';
  slug?: string;
  sessionId?: string;
  fontScale?: number;
  tail?: boolean;
  sessionWorking?: boolean;
}

declare global {
  interface Window {
    turnChangesHarness: {
      render(options?: RenderOptions): void;
      snapshot(): unknown;
      actions: { review: string[]; undo: string[] };
    };
  }
}

const actions = { review: [] as string[], undo: [] as string[] };
const summary = (baselineId: string): MessageChangeSummary => ({
  baselineId,
  scope: 'turn',
  turnId: `turn-${baselineId}`,
  createdAt: '2026-10-27T10:03:00.000Z',
  repoRoot: '/fixture/repo',
  branch: 'main',
  head: 'abc1234',
  state: 'done',
  summary: { files: 1, additions: 2, deletions: 1 },
  files: [{ path: `${baselineId}.ts`, status: 'M', additions: 2, deletions: 1 }],
});

const deletedSummary: MessageChangeSummary = {
  ...summary('deleted'),
  scope: 'chat',
  summary: { files: 1, additions: 0, deletions: 1 },
  files: [{ path: 'removed.ts', status: 'D', additions: 0, deletions: 1, diff: '@@ -1 +0,0 @@\n-deleted content' }],
};
let deletedReviewFile: string | undefined;

const turn = (prompt: string, answer: string, minute: number): ChatMessage[] => [
  { role: 'user', text: prompt, timestamp: `2026-10-27T10:${String(minute).padStart(2, '0')}:01.000Z` },
  { role: 'assistant', text: answer, timestamp: `2026-10-27T10:${String(minute).padStart(2, '0')}:02.000Z` },
];

function messagesFor(scenario: Scenario): ChatMessage[] {
  if (scenario === 'deleted-file') return [
    { role: 'user', text: 'Remove the file' },
    { role: 'assistant', text: 'Removed the file', changeSummary: deletedSummary },
  ];
  if (scenario === 'history') return turn('change A', 'A done', 0);
  if (scenario === 'changed-zero-changed') return [
    ...turn('change A', 'A done', 0),
    ...turn('inspect only', 'nothing changed', 1),
    ...turn('change C', 'C done', 2),
  ];
  if (scenario === 'active') return [
    ...turn('change A', 'A done', 0),
    { role: 'user', text: 'change D', timestamp: '2026-10-27T10:03:01.000Z' },
  ];
  if (scenario === 'duplicates') return [
    ...turn('same prompt', 'first done', 0),
    ...turn('same prompt', 'second done', 5),
  ];
  if (scenario === 'ambiguous') return [
    { role: 'user', text: 'same prompt' }, { role: 'assistant', text: 'first done' },
    { role: 'user', text: 'same prompt' }, { role: 'assistant', text: 'second done' },
  ];
  return [
    { role: 'user', text: 'inspect only', timestamp: '2026-10-27T10:01:01.000Z' },
    { role: 'assistant', text: '', timestamp: '2026-10-27T10:01:02.000Z', changeSummary: {
      ...summary('zero'), summary: { files: 0, additions: 0, deletions: 0 }, files: [],
    } },
  ];
}

let root: Root | null = null;
let current: Required<RenderOptions> = {
  scenario: 'history', loading: true, messagesNull: true,
  conversationKey: 'codex:local:project:session', conversationEpoch: 1,
  provider: 'codex', slug: 'project', sessionId: 'session', fontScale: 1,
  tail: false, sessionWorking: false,
};

function render(options: RenderOptions = {}) {
  const oldKey = current.conversationKey;
  current = { ...current, ...options };
  clearLiveTurnTail(oldKey);
  clearLiveTurnTail(current.conversationKey);
  if (current.tail) {
    publishLiveTurnTail(current.conversationKey, [{
      role: 'assistant', text: 'D working', timestamp: '2026-10-27T10:03:02.000Z', changeSummary: summary('d'),
    }]);
  }
  document.documentElement.style.setProperty('--font-scale', String(current.fontScale));
  if (!root) root = createRoot(document.getElementById('root')!);
  root.render(
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
      <NativeViewOcclusionProvider>
        <main style={{ width: '100%', height: 760, minWidth: 0 }}>
          <ChatShell
            title="Turn changes fixture"
            meta="/fixture/repo"
            source="local"
            provider={current.provider}
            messages={current.messagesNull ? null : messagesFor(current.scenario)}
            loading={current.loading}
            error={null}
            responding={current.scenario === 'active'}
            sessionWorking={current.sessionWorking}
            conversationKey={current.conversationKey}
            conversationEpoch={current.conversationEpoch}
            sessionMetadataReady
            gitReviewAvailable={current.scenario !== 'deleted-file'}
            voiceSlug={current.slug}
            voiceSessionId={current.sessionId}
            voiceCwd="/fixture/repo"
            inputGate={<div />}
            reviewPanel={current.scenario === 'deleted-file' && deletedReviewFile
              ? <ChatChangeReviewPanel summary={deletedSummary} initialFile={deletedReviewFile} />
              : undefined}
            onReviewChanges={(id, file) => {
              actions.review.push(file ? `${id}:${file}` : id);
              if (current.scenario === 'deleted-file') {
                deletedReviewFile = file;
                render();
              }
            }}
            onUndoChanges={async (id) => {
              actions.undo.push(id);
              const response = await fetch('/fixture-undo', { method: 'POST' });
              const body = await response.json().catch(() => null);
              if (!response.ok) throw new Error(body?.error || 'Fixture undo failed');
            }}
          />
          <FileViewerHost />
        </main>
      </NativeViewOcclusionProvider>
    </NextIntlClientProvider>,
  );
}

function snapshot() {
  const cards = [...document.querySelectorAll<HTMLElement>('[data-turn-change-card-contract]')];
  const assistantRows = [...document.querySelectorAll<HTMLElement>('.msg.assistant')];
  const container = document.getElementById('chat-body');
  return {
    standaloneCount: document.querySelectorAll('[data-last-turn-changes-contract]').length,
    allBaselineIds: cards.map((card) => card.dataset.changeBaselineId || ''),
    tailBaselineIds: cards.filter((card) => card.closest('.active-turn-tail')).map((card) => card.dataset.changeBaselineId || ''),
    turns: assistantRows.map((row) => ({
      text: row.querySelector<HTMLElement>('.bubble')?.textContent || '',
      cards: [...row.querySelectorAll<HTMLElement>('[data-turn-change-card-contract]')]
        .map((card) => card.dataset.changeBaselineId || ''),
    })),
    titles: cards.map((card) => card.querySelector<HTMLElement>('.message-change-title')?.textContent || ''),
    undone: cards.filter((card) => card.classList.contains('undone')).map((card) => card.dataset.changeBaselineId || ''),
    undoDisabled: cards.map((card) => ({
      id: card.dataset.changeBaselineId || '',
      disabled: card.querySelector<HTMLButtonElement>('[data-change-action="undo"]')?.disabled ?? true,
    })),
    assistantRowCount: assistantRows.length,
    activeTailCount: document.querySelectorAll('.active-turn-tail').length,
    clientWidth: container?.clientWidth || 0,
    scrollWidth: container?.scrollWidth || 0,
    fontScale: document.documentElement.style.getPropertyValue('--font-scale'),
    fileViewerTarget: useAppStore.getState().fileViewerTarget,
    fileMenuOpen: !!useAppStore.getState().fileViewerContext,
  };
}

window.turnChangesHarness = { render, snapshot, actions };
render();
