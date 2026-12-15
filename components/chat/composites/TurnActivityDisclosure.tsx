import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AskQuestion,
  ChatMessage,
  MessageChangeSummary,
  MessageImage,
  ToolUse,
} from '@/lib/types';
import { describeToolUse, formatToolDescription, type ToolDescription } from '@/lib/tool-descriptions';
import { useToolDescriptionTranslate } from '../work/useToolDescriptionTranslate';
import { stripBrowserMemory } from '@/lib/browser-memory';
import { stripInjectedRequestWrapper, stripRealtimeDelegationWrapper } from '@/lib/injected-messages';
import { useFilePreviewChips } from '../../file-preview/useFilePreviewChips';
import { formatText } from '../../format';
import { MessageUsageMeta, aggregateMessageUsage } from '../primitives/MessageUsageMeta';
import { compactWhitespace, isImageGenerationTool, McpUiFrame } from './ToolInvocationBlock';
import { parseAskQuestions } from './AskQuestionModal';
import { useImageContextMenu } from './ImageContextMenu';
import { localPreviewForRemote, retainLocalPreviewUrl, retainRemotePreviewUrl } from '../sentAttachments';
import { ChevronRight, Download, Paperclip } from 'lucide-react';
import { useTranslations } from 'next-intl';
import ReasoningText from '../work/ReasoningText';
import WorkProgressText from '../work/WorkProgressText';
import { StreamingDots } from '../primitives/ThinkingBubble';
import workStyles from '../work/work.module.css';
import ToolCallGroup from '../work/ToolCallGroup';
import { groupToolActivity } from '../work/groupToolActivity';
import MediaPreviewModal from '../../MediaPreviewModal';

export function visibleMessageText(msg: ChatMessage): string {
  if (!msg.text) return '';
  const unwrapped = stripInjectedRequestWrapper(stripBrowserMemory(msg.text));
  const text = msg.role === 'user' ? stripRealtimeDelegationWrapper(unwrapped) : unwrapped;

  const markers = [
    '\n\nCortex runtime memory:',
    '\nCortex runtime memory:',
    '\n\nCortex internal browser context:',
    '\n\nBrowser selection context:',
  ];
  const firstMarker = markers
    .map((marker) => text.indexOf(marker))
    .filter((index) => index >= 0)
    .sort((a, b) => a - b)[0];

  return firstMarker === undefined ? text : text.slice(0, firstMarker).trimEnd();
}

export function MessageImageView({ img }: { img: MessageImage }) {
  const ui = useTranslations('interfaceLabels');
  const [failed, setFailed] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const retriedRef = useRef(false);
  const [bust, setBust] = useState('');
  const { onImageContextMenu, menu } = useImageContextMenu();
  const placeholder = localPreviewForRemote(img.url);
  const [loadedRemote, setLoadedRemote] = useState<{ original: string; src: string } | null>(null);
  const displayUrl = placeholder && loadedRemote?.original !== img.url
    ? placeholder
    : loadedRemote?.original === img.url ? loadedRemote.src : img.url;

  useEffect(() => displayUrl.startsWith('blob:') ? retainLocalPreviewUrl(displayUrl) : undefined, [displayUrl]);
  useEffect(() => placeholder ? retainRemotePreviewUrl(img.url) : undefined, [img.url, placeholder]);
  useEffect(() => {
    if (!placeholder) return;
    let cancelled = false;
    let attempt = 0;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let remote: HTMLImageElement | null = null;
    const load = () => {
      const src = attempt
        ? `${img.url}${img.url.includes('?') ? '&' : '?'}preview_retry=${attempt}`
        : img.url;
      const candidate = new Image();
      remote = candidate;
      candidate.onload = () => {
        void candidate.decode().catch(() => {}).then(() => {
          if (!cancelled) {
            setFailed(false);
            setBust('');
            setLoadedRemote({ original: img.url, src });
          }
        });
      };
      candidate.onerror = () => {
        if (cancelled || attempt >= 3) return;
        attempt += 1;
        retryTimer = setTimeout(load, attempt * 500);
      };
      candidate.src = src;
    };
    load();
    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (remote) { remote.onload = null; remote.onerror = null; }
    };
  }, [img.url, placeholder]);

  const inlinePreview = displayUrl.startsWith('data:') || displayUrl.startsWith('blob:');
  const sep = displayUrl.includes('?') ? '&' : '?';
  const previewHref = `${img.url}${img.url.includes('?') ? '&' : '?'}variant=preview`;
  const modalHref = inlinePreview ? displayUrl : previewHref;

  if (failed) {
    if (inlinePreview) {
      return (
        <span className="msg-image-fallback">
          <Paperclip size={13} strokeWidth={2.2} aria-hidden="true" />
          {img.name}
        </span>
      );
    }
    return (
      <a className="msg-image-fallback" href={previewHref} target="_blank" rel="noreferrer">
        <Paperclip size={13} strokeWidth={2.2} aria-hidden="true" />
        {img.name}
      </a>
    );
  }

  return (
    <>
      <button
        type="button"
        className="msg-image-preview"
        title={ui('previewValue', { value: img.name })}
        aria-label={ui('previewValue', { value: img.name })}
        onClick={() => setPreviewOpen(true)}
        onContextMenu={(event) => onImageContextMenu(
          event,
          inlinePreview ? { ...img, url: displayUrl } : img,
          inlinePreview ? undefined : previewHref,
        )}
      >
        <img
          className="msg-image"
          src={bust ? `${displayUrl}${sep}t=${bust}` : displayUrl}
          alt={img.name}
          loading={displayUrl.startsWith('blob:') ? 'eager' : 'lazy'}
          onError={() => {
            if (displayUrl.startsWith('blob:')) {
              setFailed(true);
              return;
            }
            if (!retriedRef.current) {
              retriedRef.current = true;
              setBust(String(Date.now()));
            } else {
              setFailed(true);
            }
          }}
        />
      </button>
      <MediaPreviewModal
        item={previewOpen ? { kind: 'image', name: img.name, href: modalHref } : null}
        onClose={() => setPreviewOpen(false)}
      />
      {menu}
    </>
  );
}

export function ThinkingDisclosure({ text, streaming = false }: { text: string; streaming?: boolean }) {
  const t = useTranslations('chat');
  useFilePreviewChips();
  const [open, setOpen] = useState(false);
  const preview = compactWhitespace(text).slice(0, 160);
  const lineCount = text.split(/\r?\n/).filter((line) => line.trim()).length;
  return (
    <div className={`thinking-disclosure${open ? ' open' : ''}`}>
      <button
        type="button"
        className="thinking-toggle"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="thinking-icon" aria-hidden="true" />
        <span className="thinking-title-wrap">
          <span className="thinking-title">{t('reasoning')}</span>
          {!open && preview ? <span className="thinking-preview">{preview}</span> : null}
        </span>
        <span className="thinking-meta">{t('lines', { count: lineCount || 1 })}</span>
        <ChevronRight className="thinking-chevron" size={15} strokeWidth={2.2} aria-hidden="true" />
      </button>
      {open && <div className="thinking-content">{formatText(text, false, { streaming })}</div>}
    </div>
  );
}

export function TurnModelMeta({ models }: { models: string[] }) {
  const t = useTranslations('chat');
  if (!models.length) return null;
  const value = models.join(' → ');
  return (
    <div className="turn-model-meta" title={value}>
      <span>{models.length === 1 ? t('model') : t('models')}:</span>
      <span className="turn-model-value">{value}</span>
    </div>
  );
}

export type TurnActivityEntry =
  /** `description` re-formats a tool's line in the reader's language; `text` is its English form. */
  | { type: 'progress'; text: string; source?: 'tool'; description?: ToolDescription }
  | { type: 'thinking'; text: string }
  | { type: 'tool'; tool: ToolUse }
  | { type: 'images'; images: MessageImage[] };

function mcpUiLabel(ui: NonNullable<ToolUse['ui']>, fallback: string): string {
  const match = /^ui:\/\/([\w.-]+)(?:\/([\w.-]+))?/.exec(ui.uri);
  if (!match) return fallback;
  return match[2] ? `${match[1]} · ${match[2]}` : match[1];
}

export function assistantTurnActivity(messages: ChatMessage[], finalMessageIndex: number) {
  const entries: TurnActivityEntry[] = [];
  const counts = {
    progress: 0,
    tools: 0,
    thinking: 0,
    images: 0,
  };

  messages.forEach((message, index) => {
    const text = visibleMessageText(message).trim();
    if (text && (index !== finalMessageIndex || isProgressAssistantMessage(message))) {
      entries.push({ type: 'progress', text });
      counts.progress += 1;
    }
    if (message.thinking?.trim()) {
      entries.push({ type: 'thinking', text: message.thinking });
      counts.thinking += 1;
    }
    for (const tool of message.toolUses || []) {
      const isQuestion = tool.name === 'AskUserQuestion' && !!parseAskQuestions(tool.input);
      if (!isQuestion) {
        const description = describeToolUse(tool);
        const line = description ? formatToolDescription(description) : '';
        const previous = entries[entries.length - 1];
        if (description && line && (previous?.type !== 'progress' || previous.text !== line)) {
          entries.push({ type: 'progress', text: line, source: 'tool', description });
          counts.progress += 1;
        }
        entries.push({ type: 'tool', tool });
        counts.tools += 1;
      }
    }
    if (message.images?.length && (index !== finalMessageIndex || message.toolUses?.length)) {
      entries.push({ type: 'images', images: message.images });
      counts.images += message.images.length;
    }
  });

  return {
    entries,
    counts,
    duration: formatAssistantTurnDuration(messages),
    usage: aggregateMessageUsage(messages),
  };
}

/**
 * Whether a turn would produce any timeline entry, without building the
 * timeline. This mirrors the push conditions in `assistantTurnActivity` exactly
 * and stops at the first one that holds.
 *
 * `shouldCollapseAssistantTurn` runs for every turn on every render of the
 * transcript, and only ever asked whether the entry list was non-empty. On a
 * tool-heavy turn — 1,014 tool calls in one observed session — materializing
 * over 1,500 entries to answer that cost several milliseconds of every frame
 * while scrolling.
 */
export function hasAssistantTurnActivity(messages: ChatMessage[], finalMessageIndex: number): boolean {
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index];
    if (!message) continue;
    const text = visibleMessageText(message).trim();
    if (text && (index !== finalMessageIndex || isProgressAssistantMessage(message))) return true;
    if (message.thinking?.trim()) return true;
    for (const tool of message.toolUses || []) {
      // A question tool renders as its own summary, never as a timeline entry.
      if (!(tool.name === 'AskUserQuestion' && !!parseAskQuestions(tool.input))) return true;
    }
    if (message.images?.length && (index !== finalMessageIndex || message.toolUses?.length)) return true;
  }
  return false;
}

export function shouldCollapseAssistantTurn(messages: ChatMessage[]): boolean {
  if (messages.some((m) => m.schedule)) return false;
  return hasAssistantTurnActivity(messages, finalAssistantContentIndex(messages));
}

/** The tool's timeline line in English (tests and dedupe); the UI re-formats it per locale. */
export function toolTimelineDescription(tool: ToolUse): string {
  const description = describeToolUse(tool);
  return description ? formatToolDescription(description) : '';
}

export function finalAssistantContentIndex(messages: ChatMessage[]): number {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message.phase === 'final_answer' && hasAssistantContent(message)) return i;
  }
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (!isProgressAssistantMessage(message) && hasAssistantContent(message)) return i;
  }
  return -1;
}

export function hasAssistantContent(message: ChatMessage): boolean {
  return !!(
    visibleMessageText(message).trim() ||
    message.images?.length ||
    message.changeSummary ||
    message.toolUses?.some((tool) => tool.name === 'AskUserQuestion' && parseAskQuestions(tool.input))
  );
}

export function isProgressAssistantMessage(message: ChatMessage): boolean {
  return message.role === 'assistant' && message.phase === 'commentary';
}

export function formatAssistantTurnDuration(messages: ChatMessage[]): string {
  const times = messages
    .map((message) => timestampMs(message.timestamp))
    .filter((time): time is number => typeof time === 'number');
  if (times.length < 2) return 'a moment';

  const elapsed = Math.max(...times) - Math.min(...times);
  if (!Number.isFinite(elapsed) || elapsed <= 0) return 'a moment';

  const totalSeconds = Math.max(1, Math.round(elapsed / 1000));
  if (totalSeconds < 60) return `${totalSeconds}s`;

  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes < 60) return seconds ? `${minutes}m ${seconds}s` : `${minutes}m`;

  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return remainingMinutes ? `${hours}h ${remainingMinutes}m` : `${hours}h`;
}

export function timestampMs(value: string | number | undefined): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export interface AssistantTurnContent {
  finalMessageIndex: number;
  text: string;
  images: MessageImage[];
  questions: AskQuestion[][];
  changes: MessageChangeSummary[];
}

export function assistantTurnContent(messages: ChatMessage[]): AssistantTurnContent {
  const finalMessageIndex = finalAssistantContentIndex(messages);
  const finalMessage = finalMessageIndex >= 0 ? messages[finalMessageIndex] : null;
  const seenChanges = new Set<string>();
  const changes: MessageChangeSummary[] = [];
  const questions: AskQuestion[][] = [];

  for (const message of messages) {
    for (const tool of message.toolUses || []) {
      const parsed = tool.name === 'AskUserQuestion' ? parseAskQuestions(tool.input) : null;
      if (parsed) questions.push(parsed);
    }
    if (message.changeSummary && !seenChanges.has(message.changeSummary.baselineId)) {
      seenChanges.add(message.changeSummary.baselineId);
      changes.push(message.changeSummary);
    }
  }

  return {
    finalMessageIndex,
    text: finalMessage ? visibleMessageText(finalMessage).trim() : '',
    images: assistantTurnResultImages(messages, finalMessageIndex),
    questions,
    changes,
  };
}

/**
 * Images a turn presents as its result, mirroring Codex: every image the turn
 * generated, plus any images on the final message itself. Images the model
 * only looked at along the way (`view_image`, screenshots, tool output) stay in
 * the activity timeline. Codex marks generated images while parsing; for other
 * engines, images returned by a named image generation tool count.
 */
export function assistantTurnResultImages(messages: ChatMessage[], finalMessageIndex: number): MessageImage[] {
  const images: MessageImage[] = [];
  let generating = false;
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index];
    if (message.toolUses?.length) {
      generating = message.toolUses.some((tool) => isImageGenerationTool(tool.name));
    }
    for (const image of message.images || []) {
      const isFinalAnswerImage = index === finalMessageIndex && !message.toolUses?.length;
      if (image.generated || generating || isFinalAnswerImage) images.push(image);
    }
  }
  return uniqueMessageImages(images);
}

export function uniqueMessageImages(images: MessageImage[]): MessageImage[] {
  const seen = new Set<string>();
  return images.filter((image) => {
    if (seen.has(image.url)) return false;
    seen.add(image.url);
    return true;
  });
}

export function TurnActivityDisclosure({
  messages,
  finalMessageIndex,
  models = [],
  live = false,
  streaming = false,
  waiting,
}: {
  messages: ChatMessage[];
  finalMessageIndex: number;
  models?: string[];
  /** Live prose is visible; completion folds the process under the summary. */
  live?: boolean;
  streaming?: boolean;
  /** Explicit provider-wait state; false lets approval/question/goal UI replace generic dots. */
  waiting?: boolean;
}) {
  const t = useTranslations('chat');
  const translateTool = useToolDescriptionTranslate();
  useFilePreviewChips();
  const [open, setOpen] = useState(false);
  // Live and completed presentations share this component in several surfaces.
  // Every lifecycle handoff starts closed; later history refreshes with the same
  // `live` value preserve an explicit user-opened disclosure.
  useEffect(() => { setOpen(false); }, [live]);
  const activity = useMemo(() => assistantTurnActivity(messages, finalMessageIndex), [messages, finalMessageIndex]);
  const timeline = useMemo(() => groupToolActivity(activity.entries), [activity.entries]);
  if (!activity.entries.length) return null;

  // A tool that returned an MCP-UI page produced a result the user is meant to
  // look at, not a log line. While live, the page sits in the timeline right
  // after the tool group that produced it, so text streamed later (usually the
  // final answer) appears below it. A finished turn lifts the pages out of the
  // collapsed summary and keeps them visible, and the final answer follows them,
  // so the page never jumps from below the answer to above it on completion
  // (the tool card itself stays frameless). Opening the summary shows the tool
  // calls above the pages rather than below every page.
  const uiTools = live ? [] : activity.entries
    .filter((entry): entry is Extract<TurnActivityEntry, { type: 'tool' }> => entry.type === 'tool' && !!entry.tool.ui);
  const uiPage = (tool: ToolUse, key: string) => (
    <div key={key} className="turn-activity-ui">
      <div className="turn-activity-ui-label">{mcpUiLabel(tool.ui!, tool.name)}</div>
      <McpUiFrame ui={tool.ui!} />
    </div>
  );

  const modelValue = models.join(' → ');
  const duration = activity.duration === 'a moment' ? t('aMoment') : activity.duration;

  const meta = [
    activity.counts.progress ? t('updates', { count: activity.counts.progress }) : '',
    activity.counts.tools ? t('toolCalls', { count: activity.counts.tools }) : '',
    activity.counts.thinking ? t('reasoningBlocks', { count: activity.counts.thinking }) : '',
    activity.counts.images ? t('imageResults', { count: activity.counts.images }) : '',
  ].filter(Boolean).join(' · ');

  return (
    <div className={`turn-activity${live || open ? ' open' : ''}${live ? ` live ${workStyles.live}` : ''}`}>
      {live ? (
        <div className={workStyles.liveHeading}>
          <span className="turn-activity-title">{t('workingForDuration', { duration })}</span>
          {meta ? <span className="turn-activity-meta">{meta}</span> : null}
        </div>
      ) : <button
        type="button"
        className="turn-activity-toggle"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="turn-activity-icon" aria-hidden="true" />
        <span className="turn-activity-copy">
          <span className="turn-activity-title">{t('workedForDuration', { duration })}</span>
          {meta ? <span className="turn-activity-meta">{meta}</span> : null}
        </span>
        <ChevronRight className="turn-activity-chevron" size={15} strokeWidth={2.2} aria-hidden="true" />
      </button>}
      {live || open ? (
        <div className="turn-activity-body">
          {activity.usage || modelValue ? (
            <div className="turn-activity-details">
              {activity.usage ? <MessageUsageMeta usage={activity.usage} /> : null}
              {modelValue ? <TurnModelMeta models={models} /> : null}
            </div>
          ) : null}
          <div className="turn-activity-timeline">
            {timeline.map((item) => {
              const i = item.index;
              if (item.type === 'tools') return (
                <Fragment key={`tools-${i}`}>
                  <ToolCallGroup items={item.items} liveEntryIndex={live ? activity.entries.length - 1 : undefined} />
                  {live ? item.items.map(({ index, entry: toolEntry }) => (
                    toolEntry.type === 'tool' && toolEntry.tool.ui ? uiPage(toolEntry.tool, `turn-ui-${index}`) : null
                  )) : null}
                </Fragment>
              );
              const entry = item.entry;
              if (entry.type === 'progress') {
                const text = entry.description ? formatToolDescription(entry.description, translateTool) : entry.text;
                return <WorkProgressText key={`progress-${i}`} text={text} streaming={live && i === activity.entries.length - 1} />;
              }
              if (entry.type === 'thinking') return <ReasoningText key={`thinking-${i}`} text={entry.text} streaming={live && i === activity.entries.length - 1} />;
              return (
                <div key={`images-${i}`} className="turn-activity-images">
                  {entry.images.map((img, imgIndex) => (
                    <MessageImageView key={`${img.name}-${imgIndex}`} img={img} />
                  ))}
                </div>
              );
            })}
            {live && (waiting ?? streaming) ? <StreamingDots /> : null}
          </div>
        </div>
      ) : null}
      {uiTools.map((entry, i) => uiPage(entry.tool, `turn-ui-${i}`))}
    </div>
  );
}

export default TurnActivityDisclosure;
