'use client';

import { createContext, useContext, useMemo, useRef, useSyncExternalStore } from 'react';
import { initialValues, renderProgram, runHandler, type Values } from '@/lib/chatgpt-markup/state';
import MarkdownMessage from '../MarkdownMessage';
import { ChatGptInteractive } from './ChatGptUnsupported';

/** Set inside a running reply program; controls call `run` with the handler they were written with. */
export const ProgramContext = createContext<{ run: (handler: string, argument?: unknown) => void } | null>(null);

/** The state of one reply: its sections read and write the same variables, as they do in ChatGPT. */
export interface ProgramStore { values: Values; listeners: Set<() => void> }
export const createProgramStore = (): ProgramStore => ({ values: {}, listeners: new Set() });
export const ProgramStoreContext = createContext<ProgramStore | null>(null);

/**
 * A reply section with `DIL.useState`: state is kept here and the program is
 * re-run by the safe interpreter, never by eval, each time a control changes it.
 */
export default function ChatGptProgram({ code }: { code: unknown }) {
  const source = typeof code === 'string' ? code : '';
  const shared = useContext(ProgramStoreContext);
  const own = useMemo(createProgramStore, []);
  const store = shared || own;
  const first = useMemo(() => initialValues(source), [source]);
  const stored = useSyncExternalStore(
    listener => { store.listeners.add(listener); return () => { store.listeners.delete(listener); }; },
    () => store.values,
    () => store.values,
  );
  const latest = useRef<Values | null>(null);
  const values = first ? { ...first, ...Object.fromEntries(Object.keys(first).filter(name => name in stored).map(name => [name, stored[name]])) } : null;
  latest.current = values;
  const markup = values ? renderProgram(source, values) : null;
  if (!values || markup === null) return <ChatGptInteractive />;
  const run = (handler: string, argument?: unknown) => {
    const next = runHandler(handler, argument, latest.current || values, source);
    store.values = { ...store.values, ...next };
    store.listeners.forEach(listener => listener());
  };
  return <ProgramContext.Provider value={{ run }}>
    <span className="cortex-gpt-program"><MarkdownMessage text={markup} /></span>
  </ProgramContext.Provider>;
}

export function useProgram() { return useContext(ProgramContext); }
