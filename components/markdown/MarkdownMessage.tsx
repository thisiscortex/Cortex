'use client';

import { memo, useContext, useMemo, useRef } from 'react';
import { Streamdown } from 'streamdown';
import { useTranslations } from 'next-intl';
import { writeClipboard } from '@/lib/clipboard';
import {
  assistantMarkdownPlugins,
  createMarkdownComponents,
  markdownPlugins,
  markdownRehypePlugins,
  markdownRemend,
  markdownUrlTransform,
  splitMarkdownBlocks,
  splitStreamingMarkdownBlocks,
  createStreamingBlockCache,
  createStreamingMarkdownRepair,
  userMarkdownPlugins,
  MarkdownBlock,
  type ChatMarkdownSlots,
} from '@cortex/chat-markdown';
import {
  chatGptMarkdownPlugins,
  chatGptStreamingMarkdownPlugins,
} from './markdownPlugins';
import { VisualizeContext } from '../visualize/VisualizeContext';
import VisualizeBlock from '../visualize/VisualizeBlock';
import { WebArtifactContext } from '../web-artifacts/WebArtifactContext';
import { ChatGptMarkupContext } from './ChatGptMarkupContext';
import { createProgramStore, ProgramContext, ProgramStoreContext } from './chatgpt/ChatGptProgram';
import { mayContainChatGptMarkup } from '@/lib/chatgpt-markup/parse';
import { hideTemplates } from '@/lib/chatgpt-markup/template';
import ChatGptInlineContent from '../web-artifacts/ChatGptInlineContent';
import ChatGptComponent from './chatgpt/ChatGptComponent';
import MarkdownLink from './MarkdownLink';
import { useChatGptTagBundle } from './useChatGptTagBundle';
import MarkdownInlineCode from './MarkdownInlineCode';
import MermaidBlock from './MermaidBlock';
import styles from '@cortex/chat-markdown/styles.css';

export interface MarkdownMessageProps {
  text: string;
  variant?: 'assistant' | 'user' | 'compact';
  streaming?: boolean;
  highlightSlashCommand?: boolean;
  identity?: string;
}

const wholeMarkupDocument = (text: string) => [text];

/** Cortex-bound Markdown: translated labels, host slots, ChatGPT program/markup support. */
const MarkdownMessage = memo(function MarkdownMessage({ text, variant = 'assistant', streaming = false, highlightSlashCommand = false, identity }: MarkdownMessageProps) {
  const t = useTranslations('markdown');
  const webRuntime = useContext(WebArtifactContext);
  const chatGptSideChat = webRuntime?.owner.startsWith('chatgpt:') === true;
  // Inside a running program the markup is already what the interpreter produced.
  const inProgram = useContext(ProgramContext) !== null;
  const outerStore = useContext(ProgramStoreContext);
  const ownStore = useMemo(createProgramStore, []);
  const chatGptReply = (useContext(ChatGptMarkupContext) || chatGptSideChat) && variant !== 'user';
  const tagBundleVersion = useChatGptTagBundle(chatGptReply);
  // Finalized fallback is bounded and stays fixed while later blocks append.
  // Transcript owners supply provider message identity for cross-turn isolation.
  const fallbackIdentity = useRef('');
  if (!streaming && !fallbackIdentity.current) {
    let hash = 2166136261;
    for (let index = 0; index < text.length; index++) hash = Math.imul(hash ^ text.charCodeAt(index), 16777623);
    fallbackIdentity.current = `text:${(hash >>> 0).toString(16)}:${text.length}`;
  }
  const resolvedIdentity = identity || fallbackIdentity.current;
  const windowsStream = useMemo(() => typeof navigator !== 'undefined' && /Windows/.test(navigator.userAgent)
    ? { split: createStreamingBlockCache(), repair: createStreamingMarkdownRepair() } : null, [identity]);
  const repaired = streaming && windowsStream ? windowsStream.repair(text) : text;
  // The live stream carries reply code that the server projection has not hidden yet.
  const displayedText = chatGptReply && !inProgram ? hideTemplates(repaired) : repaired;
  const visualizeContext = useMemo(() => ({ streaming, identity: resolvedIdentity }), [streaming, resolvedIdentity]);
  const slots = useMemo<ChatMarkdownSlots>(() => ({
    labels: {
      plainText: t('plainText'),
      copyCode: t('copyCode'),
      showMore: t('showMore'),
      showLess: t('showLess'),
      showRaw: t('showRaw'),
      showRendered: t('showRendered'),
      copied: t('copied'),
      failed: t('failed'),
      copyMarkdown: t('copyMarkdown'),
      copyTsv: t('copyTsv'),
      table: t('table'),
      wrapLines: t('wrapLines'),
      truncateLines: t('truncateLines'),
      highlightPaused: t('highlightPaused'),
    },
    writeText: writeClipboard,
    renderFence: ({ code, language }) => language.toLowerCase() === 'mermaid' ? <MermaidBlock code={code} /> : undefined,
    renderLink: ({ href, children, image, alt }) => <MarkdownLink href={href} image={image} alt={alt}>{children}</MarkdownLink>,
    renderInlineCode: ({ children }) => <MarkdownInlineCode>{children}</MarkdownInlineCode>,
    renderVisualize: ({ source }) => <VisualizeBlock source={source} />,
  }), [t]);
  const components = useMemo(() => ({
    ...createMarkdownComponents(slots),
    'cortex-gpt': ChatGptComponent,
  }), [slots]);
  if (chatGptSideChat && variant !== 'user' && webRuntime.inlineWidgets?.some(widget => displayedText.includes(widget.marker))) {
    return <ChatGptInlineContent text={displayedText} runtime={webRuntime} streaming={streaming}
      renderText={(part, index) => <MarkdownMessage key={index} text={part} variant={variant} streaming={streaming} identity={`${resolvedIdentity}:part:${index}`} />} />;
  }
  return <ProgramStoreContext.Provider value={outerStore || ownStore}><VisualizeContext.Provider value={visualizeContext}><div className={`${styles.markdown} ${styles[variant]}`} data-markdown={variant}>
    <Streamdown
      key={tagBundleVersion}
      mode="streaming"
      BlockComponent={MarkdownBlock}
      isAnimating={streaming}
      parseIncompleteMarkdown={streaming && !windowsStream}
      parseMarkdownIntoBlocksFn={chatGptReply && mayContainChatGptMarkup(displayedText)
        ? wholeMarkupDocument : streaming ? windowsStream?.split ?? splitStreamingMarkdownBlocks : splitMarkdownBlocks}
      remend={markdownRemend}
      remarkPlugins={highlightSlashCommand ? userMarkdownPlugins : variant === 'user' ? markdownPlugins : chatGptReply ? streaming ? chatGptStreamingMarkdownPlugins : chatGptMarkdownPlugins : assistantMarkdownPlugins}
      rehypePlugins={markdownRehypePlugins}
      components={components}
      urlTransform={markdownUrlTransform}
      controls={false}
      className={styles.content}
    >{displayedText}</Streamdown>
  </div></VisualizeContext.Provider></ProgramStoreContext.Provider>;
});

export default MarkdownMessage;
