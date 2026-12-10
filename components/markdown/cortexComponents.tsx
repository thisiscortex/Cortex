'use client';

import { createMarkdownComponents, defaultChatMarkdownLabels, defaultWriteText } from '@cortex/chat-markdown';
import VisualizeBlock from '../visualize/VisualizeBlock';
import MarkdownLink from './MarkdownLink';
import MarkdownInlineCode from './MarkdownInlineCode';
import MermaidBlock from './MermaidBlock';

/**
 * Full Cortex mapping for static reference renders (verifiers, snapshots).
 * Interactive surfaces render MarkdownMessage, which binds these same slots
 * with translated labels and the host clipboard.
 */
export const cortexMarkdownComponents = createMarkdownComponents({
  labels: defaultChatMarkdownLabels,
  writeText: defaultWriteText,
  renderFence: ({ code, language }) => language.toLowerCase() === 'mermaid' ? <MermaidBlock code={code} /> : undefined,
  renderLink: ({ href, children, image, alt }) => <MarkdownLink href={href} image={image} alt={alt}>{children}</MarkdownLink>,
  renderInlineCode: ({ children }) => <MarkdownInlineCode>{children}</MarkdownInlineCode>,
  renderVisualize: ({ source }) => <VisualizeBlock source={source} />,
});
