import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import SplitDiff from '../../components/git-review/SplitDiff';
import type { DiffLine } from '../../components/git-review/helpers';

declare global {
  interface Window {
    gitReviewSplitHarness: {
      render: (width: number, fontScale?: number) => void;
      snapshot: () => SplitSnapshot;
      expectedTexts: string[];
      longToken: string;
    };
  }
}

interface SplitSnapshot {
  panelWidth: number;
  reviewClientWidth: number;
  reviewScrollWidth: number;
  splitClientWidth: number;
  splitScrollWidth: number;
  header: string[];
  metaChildCounts: number[];
  missingTexts: string[];
  longTokenExact: boolean;
  closeButtonWithinPanel: boolean;
  pairedRows: Array<{
    before: string;
    after: string;
    beforeHeight: number;
    afterHeight: number;
    sameTop: boolean;
  }>;
}

const longToken = `+const endpoint = "https://example.invalid/${'segment/'.repeat(245)}done";`;
const expectedTexts = [
  'diff --git a/src/example.ts b/src/example.ts',
  '@@ -10,5 +10,4 @@ export function example() {',
  '-\tconst removedAlpha = true;  ',
  '-\tconst removedBeta = true;',
  '-\tconst removedGamma = true;',
  '+\tconst replacement = true;',
  longToken,
  ' return replacement;',
];
const lines: DiffLine[] = [
  { kind: 'meta', text: expectedTexts[0] },
  { kind: 'hunk', text: expectedTexts[1] },
  { kind: 'del', text: expectedTexts[2], oldNo: 10 },
  { kind: 'del', text: expectedTexts[3], oldNo: 11 },
  { kind: 'del', text: expectedTexts[4], oldNo: 12 },
  { kind: 'add', text: expectedTexts[5], newNo: 10 },
  { kind: 'add', text: longToken, newNo: 11 },
  { kind: 'context', text: expectedTexts[7], oldNo: 13, newNo: 12 },
];

let root: Root | null = null;

function render(width: number, fontScale = 1) {
  if (!root) root = createRoot(document.getElementById('root')!);
  root.render(
    <section
      className="change-review-panel"
      style={{ width, height: 560, fontSize: `${fontScale}em` }}
      data-testid="review-panel"
    >
      <div className="change-review-topbar">
        <div className="change-review-meta"><span>fixture/repo</span></div>
        <div className="change-review-view-toggle"><button type="button" className="active">Split</button></div>
        <button type="button" className="change-review-close" aria-label="Close changes" data-testid="review-close">×</button>
      </div>
      <div className="change-review-body">
        <aside className="change-file-list" aria-label="Changed files">
          <div className="change-summary">2 files changed</div>
          <button type="button" className="change-file-item active">
            <span className="change-file-status status-m">M</span>
            <span className="change-file-path">src/example.ts</span>
            <span className="change-file-stat">+2 -3</span>
          </button>
        </aside>
        <div className="diff-review">
          <SplitDiff lines={lines} />
        </div>
      </div>
    </section>,
  );
}

function snapshot(): SplitSnapshot {
  const panel = document.querySelector<HTMLElement>('[data-testid="review-panel"]')!;
  const review = panel.querySelector<HTMLElement>('.diff-review')!;
  const split = panel.querySelector<HTMLElement>('.split-diff')!;
  const close = panel.querySelector<HTMLElement>('[data-testid="review-close"]')!;
  const panelRect = panel.getBoundingClientRect();
  const closeRect = close.getBoundingClientRect();
  const allText = split.textContent || '';
  const pairedRows = [...split.querySelectorAll<HTMLElement>('.split-row:not(.meta):not(.hunk)')].map((row) => {
    const before = row.querySelector<HTMLElement>('.split-cell.old')!;
    const after = row.querySelector<HTMLElement>('.split-cell.new')!;
    const beforeRect = before.getBoundingClientRect();
    const afterRect = after.getBoundingClientRect();
    return {
      before: before.querySelector('code')?.textContent || '',
      after: after.querySelector('code')?.textContent || '',
      beforeHeight: beforeRect.height,
      afterHeight: afterRect.height,
      sameTop: Math.abs(beforeRect.top - afterRect.top) <= 1,
    };
  });
  return {
    panelWidth: panel.getBoundingClientRect().width,
    reviewClientWidth: review.clientWidth,
    reviewScrollWidth: review.scrollWidth,
    splitClientWidth: split.clientWidth,
    splitScrollWidth: split.scrollWidth,
    header: [...split.querySelectorAll<HTMLElement>('[role="columnheader"]')].map((node) => node.textContent || ''),
    metaChildCounts: [...split.querySelectorAll<HTMLElement>('.split-row.meta, .split-row.hunk')]
      .map((row) => row.childElementCount),
    missingTexts: expectedTexts.filter((text) => !allText.includes(text)),
    longTokenExact: [...split.querySelectorAll('code')].some((node) => node.textContent === longToken),
    closeButtonWithinPanel: closeRect.left >= panelRect.left - 1 && closeRect.right <= panelRect.right + 1,
    pairedRows,
  };
}

window.gitReviewSplitHarness = { render, snapshot, expectedTexts, longToken };
render(1000);
