'use client';

import { useTranslations } from 'next-intl';
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type FocusEvent,
  type KeyboardEvent,
  type RefObject,
  type ReactNode,
} from 'react';
import ClaudeMark from '@/assets/claude-color.svg';
import {
  UI_CONVERSATION_SOURCE_IDS,
  isUiConversationSource,
  uiConversationSourceLabel,
  type UiConversationSource,
} from '@/lib/ui-conversation-sources';
import { Check } from 'lucide-react';
import { CodexMark, GeminiMark, GrokMark } from './BrandMarks';
import DotsBubble from './dots/DotsBubble';
import type { DotsLauncherData } from './dots/DotsDock';

export type SideChatKind = UiConversationSource;

export const SIDE_CHAT_KINDS = [...UI_CONVERSATION_SOURCE_IDS];

export function isSideChatKind(value: unknown): value is SideChatKind {
  return isUiConversationSource(value);
}

export function sideChatLabel(kind: SideChatKind): string {
  return uiConversationSourceLabel(kind);
}

function sideChatHint(kind: SideChatKind): string | null {
  if (kind === 'gemini' || kind === 'grok-web') return 'Existing threads, text only';
  return null;
}

function sideChatControlLabel(kind: SideChatKind): string {
  const hint = sideChatHint(kind);
  if (!hint) return sideChatLabel(kind);
  return `${sideChatLabel(kind)}. ${hint}.`;
}

function SideChatIcon({ kind }: { kind: SideChatKind }) {
  if (kind === 'chatgpt') {
    return (
      <span className="side-chat-icon-mark" aria-hidden="true">
        <CodexMark size={18} />
      </span>
    );
  }
  if (kind === 'claude') {
    return (
      <span className="side-chat-icon-mark" aria-hidden="true">
        <ClaudeMark width={18} height={18} />
      </span>
    );
  }
  if (kind === 'gemini') {
    return (
      <span className="side-chat-icon-mark" aria-hidden="true">
        <GeminiMark size={18} />
      </span>
    );
  }
  return (
    <span className="side-chat-icon-mark" aria-hidden="true">
      <GrokMark size={18} />
    </span>
  );
}

interface SideChatLauncherProps {
  leading?: ReactNode;
  selected: SideChatKind;
  dot: DotsLauncherData | null;
  onSelect: (kind: SideChatKind) => void;
  onOpenCurrent: () => void;
  anchorRef?: RefObject<HTMLButtonElement | null>;
}

type FanState = 'closed' | 'open' | 'closing';
type SideChatLauncherItem = SideChatKind | 'dot';
const ITEMS_WITH_DOT: SideChatLauncherItem[] = [...SIDE_CHAT_KINDS, 'dot'];

const FAN_CLOSE_ANIMATION_MS = 100;
const FAN_OPEN_DELAY_MS = 120;
const FAN_CLOSE_DELAY_MS = 250;

export default function SideChatLauncher({
  leading,
  selected,
  dot,
  onSelect,
  onOpenCurrent,
  anchorRef,
}: SideChatLauncherProps) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('sideChat');
  const fanId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const enterTimerRef = useRef<number | null>(null);
  const leaveTimerRef = useRef<number | null>(null);
  const closeAnimationRef = useRef<number | null>(null);
  const itemRefs = useRef<Record<SideChatLauncherItem, HTMLButtonElement | null>>({
    chatgpt: null,
    claude: null,
    gemini: null,
    'grok-web': null,
    dot: null,
  });
  const [coarsePointer, setCoarsePointer] = useState(false);
  const [fanState, setFanState] = useState<FanState>('closed');
  const [focusedKind, setFocusedKind] = useState<SideChatLauncherItem>(selected);
  const fanVisible = fanState !== 'closed';
  const launcherItems: SideChatLauncherItem[] = dot ? ITEMS_WITH_DOT : SIDE_CHAT_KINDS;

  const clearHoverTimers = useCallback(() => {
    if (enterTimerRef.current !== null) {
      window.clearTimeout(enterTimerRef.current);
      enterTimerRef.current = null;
    }
    if (leaveTimerRef.current !== null) {
      window.clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = null;
    }
  }, []);

  const clearCloseAnimation = useCallback(() => {
    if (closeAnimationRef.current !== null) {
      window.clearTimeout(closeAnimationRef.current);
      closeAnimationRef.current = null;
    }
  }, []);

  const focusItem = useCallback((kind: SideChatLauncherItem) => {
    setFocusedKind(kind);
    window.requestAnimationFrame(() => itemRefs.current[kind]?.focus());
  }, []);

  const openFan = useCallback((focusTarget?: SideChatLauncherItem) => {
    clearHoverTimers();
    clearCloseAnimation();
    setFanState('open');
    setFocusedKind(focusTarget ?? selected);
    if (focusTarget) focusItem(focusTarget);
  }, [clearCloseAnimation, clearHoverTimers, focusItem, selected]);

  const closeFan = useCallback((options?: { immediate?: boolean; focusAnchor?: boolean }) => {
    clearHoverTimers();
    clearCloseAnimation();
    const finish = () => {
      setFanState('closed');
      setFocusedKind(selected);
    };
    if (options?.focusAnchor) window.requestAnimationFrame(() => anchorRef?.current?.focus());
    if (options?.immediate) {
      finish();
      return;
    }
    setFanState('closing');
    closeAnimationRef.current = window.setTimeout(finish, FAN_CLOSE_ANIMATION_MS);
  }, [anchorRef, clearCloseAnimation, clearHoverTimers, selected]);

  const selectAndOpen = useCallback((kind: SideChatKind) => {
    clearHoverTimers();
    clearCloseAnimation();
    setFanState('closed');
    setFocusedKind(kind);
    onSelect(kind);
  }, [clearCloseAnimation, clearHoverTimers, onSelect]);

  useEffect(() => {
    if (fanVisible) return;
    setFocusedKind(selected);
  }, [fanVisible, selected]);

  useEffect(() => {
    if (!dot && focusedKind === 'dot') setFocusedKind(selected);
  }, [dot, focusedKind, selected]);

  useEffect(() => {
    const query = window.matchMedia('(pointer: coarse)');
    const apply = () => setCoarsePointer(query.matches);
    apply();
    query.addEventListener('change', apply);
    return () => query.removeEventListener('change', apply);
  }, []);

  useEffect(() => () => {
    clearHoverTimers();
    clearCloseAnimation();
  }, [clearCloseAnimation, clearHoverTimers]);

  useEffect(() => {
    if (!fanVisible) return;
    const handlePointerDown = (event: PointerEvent) => {
      const root = rootRef.current;
      if (root?.contains(event.target as Node)) return;
      closeFan({ immediate: true });
    };
    window.addEventListener('pointerdown', handlePointerDown, true);
    return () => window.removeEventListener('pointerdown', handlePointerDown, true);
  }, [closeFan, fanVisible]);

  const scheduleHoverOpen = useCallback(() => {
    if (coarsePointer) return;
    if (fanState === 'open') return;
    if (leaveTimerRef.current !== null) {
      window.clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = null;
    }
    if (enterTimerRef.current !== null) window.clearTimeout(enterTimerRef.current);
    enterTimerRef.current = window.setTimeout(() => openFan(), FAN_OPEN_DELAY_MS);
  }, [coarsePointer, fanState, openFan]);

  const scheduleHoverClose = useCallback(() => {
    if (coarsePointer || !fanVisible) return;
    if (enterTimerRef.current !== null) {
      window.clearTimeout(enterTimerRef.current);
      enterTimerRef.current = null;
    }
    if (leaveTimerRef.current !== null) window.clearTimeout(leaveTimerRef.current);
    leaveTimerRef.current = window.setTimeout(() => closeFan(), FAN_CLOSE_DELAY_MS);
  }, [closeFan, coarsePointer, fanVisible]);

  const moveFocus = useCallback((current: SideChatLauncherItem, direction: -1 | 1) => {
    const index = launcherItems.indexOf(current);
    const nextIndex = index + direction;
    if (nextIndex < 0 || nextIndex >= launcherItems.length) {
      anchorRef?.current?.focus();
      return;
    }
    focusItem(launcherItems[nextIndex]);
  }, [anchorRef, focusItem, launcherItems]);

  const handleAnchorKeyDown = useCallback((event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'Escape' && fanVisible) {
      event.preventDefault();
      closeFan({ focusAnchor: true });
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      openFan(selected);
      return;
    }
    if (event.key === 'Home') {
      event.preventDefault();
      openFan(SIDE_CHAT_KINDS[0]);
      return;
    }
    if (event.key === 'End') {
      event.preventDefault();
      openFan(launcherItems[launcherItems.length - 1]);
    }
  }, [closeFan, fanVisible, launcherItems, openFan, selected]);

  const handleItemKeyDown = useCallback((event: KeyboardEvent<HTMLButtonElement>, kind: SideChatLauncherItem) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      moveFocus(kind, 1);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      moveFocus(kind, -1);
      return;
    }
    if (event.key === 'Home') {
      event.preventDefault();
      focusItem(SIDE_CHAT_KINDS[0]);
      return;
    }
    if (event.key === 'End') {
      event.preventDefault();
      focusItem(launcherItems[launcherItems.length - 1]);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      closeFan({ focusAnchor: true });
      return;
    }
    if (event.key === 'Tab') {
      closeFan({ immediate: true });
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (kind === 'dot') {
        closeFan({ immediate: true });
        dot?.onOpen();
      } else {
        selectAndOpen(kind);
      }
    }
  }, [closeFan, dot, focusItem, launcherItems, moveFocus, selectAndOpen]);

  const handleAnchorFocus = useCallback((event: FocusEvent<HTMLButtonElement>) => {
    if (!event.currentTarget.matches(':focus-visible')) return;
    openFan();
  }, [openFan]);

  return (
    <div
      ref={rootRef}
      className="side-chat-launcher-root"
      onPointerLeave={scheduleHoverClose}
      onBlurCapture={(event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
        closeFan({ immediate: true });
      }}
    >
      {fanVisible && (
        <div
          role="menu"
          id={fanId}
          aria-label={t("sideChat")}
          className="side-chat-fan"
          data-state={fanState}
        >
          {SIDE_CHAT_KINDS.map((kind, index) => {
            const checked = kind === selected;
            return (
              <button
                key={kind}
                ref={(node) => {
                  itemRefs.current[kind] = node;
                }}
                type="button"
                role="menuitemradio"
                aria-checked={checked}
                tabIndex={kind === focusedKind ? 0 : -1}
                aria-label={sideChatControlLabel(kind)}
                title={sideChatLabel(kind)}
                className={`side-chat-fan-item${checked ? ' selected' : ''}`}
                style={{ '--fan-index': index } as CSSProperties}
                onFocus={() => setFocusedKind(kind)}
                onKeyDown={(event) => handleItemKeyDown(event, kind)}
                onClick={() => selectAndOpen(kind)}
              >
                <span className="side-chat-fan-icon" aria-hidden="true">
                  <SideChatIcon kind={kind} />
                </span>
                <span className="side-chat-fan-check" aria-hidden="true">
                  {checked ? <Check size={15} strokeWidth={2.6} /> : null}
                </span>
              </button>
            );
          })}
          {dot ? (
            <DotsBubble
              ref={(node) => {
                itemRefs.current.dot = node;
              }}
              dot={dot.dot}
              unread={dot.unread}
              working={dot.working}
              fanIndex={SIDE_CHAT_KINDS.length}
              tabIndex={focusedKind === 'dot' ? 0 : -1}
              onFocus={() => setFocusedKind('dot')}
              onKeyDown={(event) => handleItemKeyDown(event, 'dot')}
              onOpen={() => {
                closeFan({ immediate: true });
                dot.onOpen();
              }}
              onHide={dot.onHide}
            />
          ) : null}
        </div>
      )}

      <div className="side-chat-launcher-row">
        <div className="side-chat-launcher-indicators">{leading}</div>
        <button
          ref={anchorRef}
          type="button"
          className="web-chat-popup-launcher"
          aria-haspopup="menu"
          aria-expanded={fanState === 'open'}
          aria-controls={fanId}
          aria-label={ui('webChatHint', { value: sideChatLabel(selected) })}
          title={sideChatLabel(selected)}
          onPointerEnter={scheduleHoverOpen}
          onFocus={handleAnchorFocus}
          onKeyDown={handleAnchorKeyDown}
          onClick={() => {
            if (coarsePointer) {
              if (fanVisible) closeFan({ immediate: true });
              else openFan(selected);
              return;
            }
            onOpenCurrent();
          }}
        >
          <span key={selected} className="side-chat-anchor-icon">
            <SideChatIcon kind={selected} />
          </span>
        </button>
      </div>
    </div>
  );
}
