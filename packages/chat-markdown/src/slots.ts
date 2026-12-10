import type { ReactNode } from 'react';

/** Every user-visible string the package renders. Hosts pass translated values; English is the default. */
export interface ChatMarkdownLabels {
  plainText: string;
  copyCode: string;
  showMore: string;
  showLess: string;
  showRaw: string;
  showRendered: string;
  copied: string;
  failed: string;
  copyMarkdown: string;
  copyTsv: string;
  table: string;
  wrapLines: string;
  truncateLines: string;
  /** Notice shown when a code block exceeds the highlight budget (Claude parity). */
  highlightPaused: string;
}

export const defaultChatMarkdownLabels: ChatMarkdownLabels = {
  plainText: 'Plain text',
  copyCode: 'Copy code',
  showMore: 'Show more',
  showLess: 'Show less',
  showRaw: 'Show raw',
  showRendered: 'Show rendered',
  copied: 'Copied',
  failed: 'Copy failed',
  copyMarkdown: 'Copy Markdown',
  copyTsv: 'Copy TSV',
  table: 'Scrollable table',
  wrapLines: 'Wrap lines',
  truncateLines: 'Truncate lines',
  highlightPaused: 'Syntax highlighting paused for this large block',
};

/** Text writer. Hosts pass their Electron-aware clipboard; the default is the web clipboard API. */
export type ChatMarkdownWriteText = (text: string) => Promise<void>;

export async function defaultWriteText(text: string): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  throw new Error('Clipboard access is unavailable');
}

/** Fence renderer consulted before the built-in code block. Return undefined to use the default. */
export interface ChatMarkdownFenceProps {
  code: string;
  language: string;
}

/**
 * Host-owned integrations. The package never imports host code: everything
 * host-specific (file targets, visualizer, artifact contexts, custom fences)
 * arrives through these slots.
 */
export interface ChatMarkdownSlots {
  labels?: Partial<ChatMarkdownLabels>;
  writeText?: ChatMarkdownWriteText;
  /** Render one fenced block, e.g. mermaid. Return undefined for the default code block. */
  renderFence?: (props: ChatMarkdownFenceProps) => ReactNode | undefined;
  /** Render link/image content, e.g. with host file targets. Return undefined for the default anchor. */
  renderLink?: (props: { href: string; children?: ReactNode; image?: boolean; alt?: string }) => ReactNode | undefined;
  /** Render inline code, e.g. with host file targets. Return undefined for the default <code>. */
  renderInlineCode?: (props: { children?: ReactNode }) => ReactNode | undefined;
  /** Render the visualize directive body. Return undefined to render nothing. */
  renderVisualize?: (props: { source: string }) => ReactNode | undefined;
}

export function resolveLabels(slots?: ChatMarkdownSlots): ChatMarkdownLabels {
  return { ...defaultChatMarkdownLabels, ...slots?.labels };
}
