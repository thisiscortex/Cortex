'use client';

import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import { lockedChatsSession } from '@/lib/locked-chats-session';
import { lockedChatsApi, type LockedChatItem, type LockedChatsFailure } from './lockedChatsApi';

export type LockedChatsPurpose = 'lock' | 'unlock' | 'reveal';

export interface LockedChatRef {
  id: string;
  name: string;
}

export interface LockedChatsMenuState {
  x: number;
  y: number;
  kind: 'lock' | 'unlock';
  chat: LockedChatRef;
}

export interface LockedChatsDialogState {
  purpose: LockedChatsPurpose;
  chat?: LockedChatRef;
  error: LockedChatsFailure | null;
}

/** The sidebar list and the side-chat popup each hold their own chat list, so a
 *  lock/unlock in one tells the other to refetch. Carries no PIN or chat data. */
const CHANGED_EVENT = 'cortex:chatgpt-locked-chats-changed';
let nextInstanceId = 0;

export interface LockedChatsController {
  enabled: boolean;
  menu: LockedChatsMenuState | null;
  dialog: LockedChatsDialogState | null;
  pending: boolean;
  /** The account has a locked-chats PIN, so the Locked chats entry is worth showing. */
  available: boolean;
  /** null = hidden (PIN not entered); array = titles fetched with the PIN. */
  locked: LockedChatItem[] | null;
  rowMenuHandler: (chat: LockedChatRef) => ((event: MouseEvent) => void) | undefined;
  openLockedRowMenu: (event: MouseEvent, chat: LockedChatRef) => void;
  closeMenu: () => void;
  chooseMenuAction: () => void;
  revealLocked: () => void;
  hideLocked: () => void;
  submitPin: (pin: string) => void;
  closeDialog: () => void;
}

/** Feature hook for ChatGPT's server-side Lock chat in a chat list. `onChanged`
 *  refetches the list after a lock/unlock. */
export function useLockedChats({ enabled, onChanged }: { enabled: boolean; onChanged: () => void }): LockedChatsController {
  const [menu, setMenu] = useState<LockedChatsMenuState | null>(null);
  const [dialog, setDialog] = useState<LockedChatsDialogState | null>(null);
  const [pending, setPending] = useState(false);
  const [locked, setLocked] = useState<LockedChatItem[] | null>(null);
  const [available, setAvailable] = useState(false);
  const lockedRef = useRef<LockedChatItem[] | null>(null);
  lockedRef.current = locked;
  const onChangedRef = useRef(onChanged);
  onChangedRef.current = onChanged;
  const instanceRef = useRef<number | null>(null);
  if (instanceRef.current === null) instanceRef.current = nextInstanceId++;

  // The PIN lives in the shared in-memory session (~60 s idle, renewed by use); when
  // it expires every list hides its locked titles again.
  const forgetPin = useCallback(() => {
    lockedChatsSession.clear();
  }, []);

  const rememberPin = useCallback((pin: string) => {
    lockedChatsSession.start(pin);
  }, []);

  useEffect(() => lockedChatsSession.onClear(() => setLocked(null)), []);

  useEffect(() => { if (!enabled) setLocked(null); }, [enabled]);
  // Only chats listed here may carry the PIN when opened.
  useEffect(() => { if (locked) lockedChatsSession.allow(locked.map((chat) => chat.id)); }, [locked]);

  // Locked titles can't be listed without the PIN, so "has a PIN" is the only
  // signal that the account may have locked chats.
  useEffect(() => {
    if (!enabled) { setAvailable(false); return; }
    let cancelled = false;
    void lockedChatsApi.hasPin().then((result) => { if (!cancelled) setAvailable(result.ok && result.data); });
    return () => { cancelled = true; };
  }, [enabled]);

  // Another chat list locked or unlocked something: refetch ours, and keep a
  // visible locked list current when this instance still holds the PIN.
  useEffect(() => {
    if (!enabled) return;
    const handle = (event: Event) => {
      if ((event as CustomEvent<{ from?: number }>).detail?.from === instanceRef.current) return;
      onChangedRef.current();
      const pin = lockedChatsSession.pin();
      if (pin && lockedRef.current !== null) {
        void lockedChatsApi.list(pin).then((result) => { if (result.ok) setLocked(result.data); });
      }
    };
    window.addEventListener(CHANGED_EVENT, handle);
    return () => window.removeEventListener(CHANGED_EVENT, handle);
  }, [enabled]);

  const run = useCallback(async (purpose: LockedChatsPurpose, chat: LockedChatRef | undefined, pin: string) => {
    setPending(true);
    const result = purpose === 'lock' && chat
      ? await lockedChatsApi.lock(chat.id, pin)
      : purpose === 'unlock' && chat
        ? await lockedChatsApi.unlock(chat.id, pin)
        : await lockedChatsApi.list(pin);
    setPending(false);
    if (!result.ok) {
      if (result.error.code === 'invalid_pin' || result.error.code === 'pin_locked') forgetPin();
      setDialog({ purpose, chat, error: result.error });
      return;
    }
    rememberPin(pin);
    setDialog(null);
    if (purpose === 'reveal') {
      setLocked(result.data as LockedChatItem[]);
      return;
    }
    if (purpose === 'unlock' && chat) setLocked((current) => current?.filter((item) => item.id !== chat.id) ?? current);
    // Keep an already-visible locked list current; never reveal it as a side effect.
    if (purpose === 'lock' && lockedRef.current !== null) {
      const refreshed = await lockedChatsApi.list(pin);
      if (refreshed.ok) setLocked(refreshed.data);
    }
    window.dispatchEvent(new CustomEvent(CHANGED_EVENT, { detail: { from: instanceRef.current } }));
    onChangedRef.current();
  }, [forgetPin, rememberPin]);

  const start = useCallback((purpose: LockedChatsPurpose, chat?: LockedChatRef) => {
    const held = lockedChatsSession.pin();
    if (held) void run(purpose, chat, held);
    else setDialog({ purpose, chat, error: null });
  }, [run]);

  const openAt = useCallback((x: number, y: number, kind: 'lock' | 'unlock', chat: LockedChatRef) => {
    setMenu({ x, y, kind, chat });
  }, []);

  const rowMenuHandler = useCallback((chat: LockedChatRef) => {
    if (!enabled) return undefined;
    return (event: MouseEvent) => {
      event.preventDefault();
      openAt(event.clientX, event.clientY, 'lock', chat);
    };
  }, [enabled, openAt]);

  const openLockedRowMenu = useCallback((event: MouseEvent, chat: LockedChatRef) => {
    event.preventDefault();
    // A keyboard-activated click reports 0,0: anchor to the element instead.
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const fromKeyboard = event.clientX === 0 && event.clientY === 0;
    openAt(fromKeyboard ? rect.left + 24 : event.clientX, fromKeyboard ? rect.bottom : event.clientY, 'unlock', chat);
  }, [openAt]);

  const closeMenu = useCallback(() => setMenu(null), []);
  const chooseMenuAction = useCallback(() => {
    if (!menu) return;
    const { kind, chat } = menu;
    setMenu(null);
    start(kind, chat);
  }, [menu, start]);

  return {
    enabled,
    menu,
    dialog,
    pending,
    available,
    locked,
    rowMenuHandler,
    openLockedRowMenu,
    closeMenu,
    chooseMenuAction,
    revealLocked: () => start('reveal'),
    hideLocked: forgetPin,
    submitPin: (pin) => { if (dialog) void run(dialog.purpose, dialog.chat, pin); },
    closeDialog: () => setDialog(null),
  };
}
