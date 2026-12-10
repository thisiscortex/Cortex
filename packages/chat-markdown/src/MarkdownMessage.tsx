'use client';

import { memo, useMemo } from 'react';
import { Streamdown } from 'streamdown';
import { createMarkdownComponents } from './markdownComponents';
import type { ChatMarkdownSlots } from './slots';
import { splitMarkdownBlocks, splitStreamingMarkdownBlocks } from './splitMarkdownBlocks';
import { createStreamingBlockCache, createStreamingMarkdownRepair } from './streamingBlockCache';
import { assistantMarkdownPlugins, markdownPlugins, markdownRehypePlugins, markdownRemend, markdownUrlTransform, userMarkdownPlugins, type MarkdownPluginList } from './markdownPlugins';
import MarkdownBlock from './MarkdownBlock';
import styles from './markdown.module.css';

export interface MarkdownMessageProps {
  text: string;
  identity?: string;
  variant?: 'assistant' | 'user' | 'compact';
  streaming?: boolean;
  highlightSlashCommand?: boolean;
  slots?: ChatMarkdownSlots;
  parseMarkdownIntoBlocksFn?: (text: string) => string[];
  remarkPlugins?: MarkdownPluginList;
}

/** Display-only: provider text is never repaired or rewritten in storage. */
const MarkdownMessage = memo(function MarkdownMessage({ text, variant = 'assistant', streaming = false, highlightSlashCommand = false, identity, slots, parseMarkdownIntoBlocksFn, remarkPlugins }: MarkdownMessageProps) {
  const components = useMemo(() => createMarkdownComponents(slots), [slots]);
  const windowsRepair = useMemo(() => typeof navigator !== 'undefined' && /Windows/.test(navigator.userAgent)
    ? { split: createStreamingBlockCache(), repair: createStreamingMarkdownRepair() } : null, [identity]);
  const displayedText = streaming && windowsRepair ? windowsRepair.repair(text) : text;
  return <div className={`${styles.markdown} ${styles[variant]}`} data-markdown={variant}>
    <Streamdown
      mode="streaming"
      BlockComponent={MarkdownBlock}
      isAnimating={streaming}
      parseIncompleteMarkdown={streaming && !windowsRepair}
      parseMarkdownIntoBlocksFn={parseMarkdownIntoBlocksFn ?? (streaming ? windowsRepair?.split ?? splitStreamingMarkdownBlocks : splitMarkdownBlocks)}
      remend={markdownRemend}
      remarkPlugins={remarkPlugins ?? (highlightSlashCommand ? userMarkdownPlugins : variant === 'user' ? markdownPlugins : assistantMarkdownPlugins)}
      rehypePlugins={markdownRehypePlugins}
      components={components}
      urlTransform={markdownUrlTransform}
      controls={false}
      className={styles.content}
    >{displayedText}</Streamdown>
  </div>;
});

export default MarkdownMessage;
