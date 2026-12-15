'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Plus, X } from 'lucide-react';
import FixableErrorBlock from './FixableErrorBlock';
import { useTerminalContextMenu } from './terminal/TerminalContextMenu';

interface TerminalSession {
  id: string;
  owner: string;
  pid: number;
  title: string;
  shell: string;
  cwd: string;
  cols: number;
  rows: number;
  createdAt: string;
  exited: boolean;
  exitCode: number | null;
  signal: number | string | null;
  buffer?: string;
}

interface TerminalDataEvent {
  id: string;
  owner: string;
  data: string;
}

interface TerminalExitEvent {
  id: string;
  owner: string;
  exitCode: number;
  signal: number | string | null;
}

interface QuickTerminalProps {
  /** Close the workspace dock after its final terminal session is gone. */
  onEmpty?: () => void;
  /** Exact conversation owner. Omit only for the legacy global terminal dock. */
  owner?: string;
  /** Initial cwd used when this owner has no retained PTY yet. */
  cwd?: string;
}

type XTerm = import('@xterm/xterm').Terminal;
type FitAddonInstance = import('@xterm/addon-fit').FitAddon;
type XtermLib = {
  Terminal: typeof import('@xterm/xterm').Terminal;
  FitAddon: typeof import('@xterm/addon-fit').FitAddon;
};

interface TerminalApi {
  list: (owner?: string) => Promise<TerminalSession[]>;
  create: (options?: { cols?: number; rows?: number; cwd?: string; owner?: string }) => Promise<TerminalSession>;
  write: (id: string, data: string, owner?: string) => Promise<boolean>;
  resize: (id: string, cols: number, rows: number, owner?: string) => Promise<boolean>;
  kill: (id: string, owner?: string) => Promise<boolean>;
  onData: (callback: (payload: TerminalDataEvent) => void) => () => void;
  onExit: (callback: (payload: TerminalExitEvent) => void) => () => void;
}

type XtermTheme = NonNullable<ConstructorParameters<typeof import('@xterm/xterm').Terminal>[0]>['theme'];

// xterm renders to a canvas, so it can't read the CSS variables in globals.css —
// it needs explicit palettes that mirror the dark/light themes.
const XTERM_DARK_THEME: XtermTheme = {
  background: '#090909',
  foreground: '#e6e6e6',
  cursor: '#99f6e4',
  selectionBackground: '#264f78',
  black: '#111111',
  red: '#f87171',
  green: '#4ade80',
  yellow: '#facc15',
  blue: '#60a5fa',
  magenta: '#c084fc',
  cyan: '#2dd4bf',
  white: '#e5e5e5',
  brightBlack: '#525252',
  brightRed: '#fca5a5',
  brightGreen: '#86efac',
  brightYellow: '#fde047',
  brightBlue: '#93c5fd',
  brightMagenta: '#d8b4fe',
  brightCyan: '#5eead4',
  brightWhite: '#ffffff',
};

const XTERM_LIGHT_THEME: XtermTheme = {
  background: '#fbfbfc',
  foreground: '#1a1a1a',
  cursor: '#0d9488',
  selectionBackground: '#bcd6f5',
  black: '#1a1a1a',
  red: '#dc2626',
  green: '#15803d',
  yellow: '#b45309',
  blue: '#1d4ed8',
  magenta: '#7c3aed',
  cyan: '#0d9488',
  white: '#555555',
  brightBlack: '#8a8a8a',
  brightRed: '#ef4444',
  brightGreen: '#16a34a',
  brightYellow: '#a16207',
  brightBlue: '#2563eb',
  brightMagenta: '#9333ea',
  brightCyan: '#0f766e',
  brightWhite: '#1a1a1a',
};

const currentXtermTheme = (): XtermTheme =>
  typeof document !== 'undefined' && document.documentElement.classList.contains('theme-light')
    ? XTERM_LIGHT_THEME
    : XTERM_DARK_THEME;

const wheelDeltaInLines = (event: WheelEvent, rows: number): number => {
  if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) return event.deltaY;
  if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) return event.deltaY * Math.max(1, rows - 1);
  // Keep pixel-based trackpads proportional to the terminal's 12px × 1.25 row.
  return event.deltaY / 15;
};

export default function QuickTerminal({ onEmpty, owner, cwd }: QuickTerminalProps) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('terminal');
  const { onTerminalContextMenu, terminalContextMenu } = useTerminalContextMenu();
  const [tabs, setTabs] = useState<TerminalSession[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const xtermLibRef = useRef<XtermLib | null>(null);
  const terminalsRef = useRef<Map<string, XTerm>>(new Map());
  const fitAddonsRef = useRef<Map<string, FitAddonInstance>>(new Map());
  const hostRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const bufferedDataRef = useRef<Map<string, string>>(new Map());
  const resizeObserversRef = useRef<Map<string, ResizeObserver>>(new Map());
  const openingTerminalIdsRef = useRef(new Set<string>());
  const hydratingTerminalIdsRef = useRef(new Set<string>());
  const fitFrameIdsRef = useRef<Map<string, number>>(new Map());
  const activeIdRef = useRef<string | null>(null);
  const exitedSessionIdsRef = useRef(new Set<string>());
  const initialSessionLoadCompleteRef = useRef(false);
  const onEmptyRef = useRef(onEmpty);

  useEffect(() => {
    onEmptyRef.current = onEmpty;
  }, [onEmpty]);

  useEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);

  // Recolor any open terminals when the app theme toggles. The `theme-light`
  // class on <html> is the source of truth (set by SessionsApp).
  useEffect(() => {
    const apply = () => {
      const next = currentXtermTheme();
      for (const term of terminalsRef.current.values()) term.options.theme = next;
    };
    const observer = new MutationObserver(apply);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  const terminalApi = () =>
    (window as unknown as { claudeSessions?: { terminal?: TerminalApi } }).claudeSessions?.terminal;

  const ensureXtermLib = useCallback(async (): Promise<XtermLib> => {
    if (xtermLibRef.current) return xtermLibRef.current;
    const [{ Terminal }, { FitAddon }] = await Promise.all([
      import('@xterm/xterm'),
      import('@xterm/addon-fit'),
    ]);
    xtermLibRef.current = { Terminal, FitAddon };
    return xtermLibRef.current;
  }, []);

  const fitTerminal = useCallback((id: string) => {
    const term = terminalsRef.current.get(id);
    const fit = fitAddonsRef.current.get(id);
    const host = hostRefs.current.get(id);
    const api = terminalApi();
    if (!term || !fit || !host || !api || hydratingTerminalIdsRef.current.has(id)) return;
    // FitAddon cannot produce meaningful geometry while a tab is hidden or the
    // dock is still taking part in its first flex layout.
    if (host.offsetWidth <= 0 || host.offsetHeight <= 0) return;
    try {
      fit.fit();
      void api.resize(id, term.cols, term.rows, owner);
    } catch {
      // xterm fit can throw while hidden or during unmount; retry on next resize.
    }
  }, [owner]);

  const openTerminalView = useCallback(async (tab: TerminalSession, host: HTMLDivElement) => {
    if (terminalsRef.current.has(tab.id)) {
      fitTerminal(tab.id);
      return;
    }
    // React can invoke a callback ref again while the dynamic xterm imports are
    // still pending. Without an in-flight guard, each invocation opens another
    // xterm in the same host; the stacked hidden textareas then fight for focus
    // and keystrokes appear to stop working.
    if (openingTerminalIdsRef.current.has(tab.id)) return;
    openingTerminalIdsRef.current.add(tab.id);

    try {
      const api = terminalApi();
      if (!api) return;
      const { Terminal, FitAddon } = await ensureXtermLib();
      if (!host.isConnected || hostRefs.current.get(tab.id) !== host) return;

      // A Fast Refresh can preserve host DOM after the previous component
      // instance has gone away. Only xterm owns children of this element.
      host.replaceChildren();
      const term = new Terminal({
        allowProposedApi: false,
        convertEol: true,
        cursorBlink: true,
        fontFamily: 'SFMono-Regular, Menlo, Monaco, Consolas, monospace',
        fontSize: 12,
        lineHeight: 1.25,
        scrollback: 8000,
        theme: currentXtermTheme(),
        // The retained PTY buffer contains cursor movement generated for this
        // exact native geometry. Replaying it into xterm's 80x24 default can
        // wrap zsh's end-of-line cleanup and leave its inverse `%` marker behind.
        cols: tab.cols,
        rows: tab.rows,
      });
      const fit = new FitAddon();
      term.loadAddon(fit);
      hydratingTerminalIdsRef.current.add(tab.id);
      term.open(host);
      term.onData((data) => void api.write(tab.id, data, owner));
      term.attachCustomKeyEventHandler((event) => {
        if (
          event.type !== 'keydown'
          || !event.ctrlKey
          || event.metaKey
          || event.altKey
          || event.shiftKey
          || (event.code !== 'KeyC' && event.key.toLowerCase() !== 'c')
        ) {
          return true;
        }

        // Ctrl+C is terminal interrupt (ETX), including while xterm has a text
        // selection. Copy remains Cmd+C on macOS and Ctrl+Shift+C elsewhere.
        // Handling this before Chromium's editing shortcuts also keeps SIGINT
        // reliable after a context-menu interaction or focus transition.
        event.preventDefault();
        event.stopPropagation();
        term.input('\u0003', true);
        return false;
      });

      let pendingWheelLines = 0;
      term.attachCustomWheelEventHandler((event) => {
        // Full-screen terminal apps own the alternate buffer. If they have
        // enabled mouse reporting, xterm already forwards the native wheel event
        // with coordinates. Otherwise mirror Terminal.app's useful fallback by
        // converting the trackpad distance into cursor-key rows, rather than the
        // single row xterm emits for every wheel event.
        if (term.buffer.active.type !== 'alternate' || term.modes.mouseTrackingMode !== 'none') {
          pendingWheelLines = 0;
          return true;
        }
        if (event.deltaY === 0) return false;

        pendingWheelLines += wheelDeltaInLines(event, term.rows);
        const wholeLines = Math.trunc(pendingWheelLines);
        event.preventDefault();
        event.stopPropagation();
        if (wholeLines === 0) return false;

        const direction = wholeLines < 0 ? 'A' : 'B';
        const lineCount = Math.min(8, Math.abs(wholeLines));
        pendingWheelLines -= Math.sign(wholeLines) * lineCount;
        const sequence = `\u001b${term.modes.applicationCursorKeysMode ? 'O' : '['}${direction}`;
        term.input(sequence.repeat(lineCount), true);
        return false;
      });

      terminalsRef.current.set(tab.id, term);
      fitAddonsRef.current.set(tab.id, fit);

      const observer = new ResizeObserver(() => {
        if (activeIdRef.current === tab.id) fitTerminal(tab.id);
      });
      observer.observe(host);
      resizeObserversRef.current.set(tab.id, observer);

      const finishHydration = () => {
        if (terminalsRef.current.get(tab.id) !== term) return;
        hydratingTerminalIdsRef.current.delete(tab.id);
        // Wait for the browser to commit the dock's flex geometry. A second frame
        // also covers the first font measurement without requiring close/reopen.
        const firstFrame = window.requestAnimationFrame(() => {
          const secondFrame = window.requestAnimationFrame(() => {
            fitFrameIdsRef.current.delete(tab.id);
            if (activeIdRef.current === tab.id) fitTerminal(tab.id);
          });
          fitFrameIdsRef.current.set(tab.id, secondFrame);
        });
        fitFrameIdsRef.current.set(tab.id, firstFrame);
      };

      const buffered = `${tab.buffer || ''}${bufferedDataRef.current.get(tab.id) || ''}`;
      bufferedDataRef.current.delete(tab.id);
      if (buffered) {
        // xterm writes asynchronously. Do not resize until all cursor-control
        // sequences from the native-sized buffer have been interpreted.
        term.write(buffered, finishHydration);
      } else {
        finishHydration();
      }
    } finally {
      openingTerminalIdsRef.current.delete(tab.id);
    }
  }, [ensureXtermLib, fitTerminal, owner]);

  const disposeTerminalView = useCallback((id: string) => {
    const fitFrameId = fitFrameIdsRef.current.get(id);
    if (fitFrameId !== undefined) window.cancelAnimationFrame(fitFrameId);
    fitFrameIdsRef.current.delete(id);
    openingTerminalIdsRef.current.delete(id);
    hydratingTerminalIdsRef.current.delete(id);
    resizeObserversRef.current.get(id)?.disconnect();
    resizeObserversRef.current.delete(id);
    terminalsRef.current.get(id)?.dispose();
    terminalsRef.current.delete(id);
    fitAddonsRef.current.delete(id);
    hostRefs.current.delete(id);
    bufferedDataRef.current.delete(id);
  }, []);

  const removeTab = useCallback((id: string) => {
    disposeTerminalView(id);
    setTabs((current) => {
      const index = current.findIndex((tab) => tab.id === id);
      if (index < 0) return current;
      const next = current.filter((tab) => tab.id !== id);
      if (activeIdRef.current === id) {
        const fallback = next[Math.max(0, index - 1)] || next[0] || null;
        setActiveId(fallback?.id ?? null);
      }
      return next;
    });
  }, [disposeTerminalView]);

  const createTab = useCallback(async () => {
    const api = terminalApi();
    if (!api) {
      setError('Terminal is available only in the Electron app.');
      return;
    }
    setError(null);
    const tab = await api.create({ owner, cwd });
    setTabs((current) => [...current, tab]);
    setActiveId(tab.id);
  }, [cwd, owner]);

  const closeTab = useCallback(async (id: string) => {
    const api = terminalApi();
    await api?.kill(id, owner).catch(() => false);
    removeTab(id);
  }, [owner, removeTab]);

  useEffect(() => {
    const api = terminalApi();
    if (!api) {
      setError('Terminal is available only in the Electron app.');
      return;
    }

    let cancelled = false;
    setTabs([]);
    setActiveId(null);
    initialSessionLoadCompleteRef.current = false;
    api.list(owner)
      .then(async (existing) => {
        if (cancelled) return;
        const running = existing.filter((tab) => !tab.exited && !exitedSessionIdsRef.current.has(tab.id));
        if (running.length) {
          initialSessionLoadCompleteRef.current = true;
          setTabs(running);
          setActiveId(running[0].id);
          return;
        }
        const tab = await api.create({ owner, cwd });
        if (cancelled) {
          await api.kill(tab.id, owner).catch(() => false);
          return;
        }
        initialSessionLoadCompleteRef.current = true;
        if (exitedSessionIdsRef.current.has(tab.id)) {
          onEmptyRef.current?.();
          return;
        }
        setTabs([tab]);
        setActiveId(tab.id);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Could not start terminal'));

    const offData = api.onData(({ id, owner: eventOwner, data }) => {
      if ((eventOwner || undefined) !== owner) return;
      const term = terminalsRef.current.get(id);
      if (term) {
        term.write(data);
        return;
      }
      bufferedDataRef.current.set(id, `${bufferedDataRef.current.get(id) || ''}${data}`);
    });
    const offExit = api.onExit(({ id, owner: eventOwner }) => {
      if ((eventOwner || undefined) !== owner) return;
      exitedSessionIdsRef.current.add(id);
      removeTab(id);
    });

    return () => {
      cancelled = true;
      offData();
      offExit();
      for (const id of terminalsRef.current.keys()) disposeTerminalView(id);
    };
  }, [cwd, disposeTerminalView, owner, removeTab]);

  useEffect(() => {
    if (!initialSessionLoadCompleteRef.current || tabs.length > 0) return;
    onEmptyRef.current?.();
  }, [tabs.length]);

  useEffect(() => {
    if (activeId) window.setTimeout(() => fitTerminal(activeId), 0);
  }, [activeId, fitTerminal]);

  const activeTab = tabs.find((tab) => tab.id === activeId) || null;

  return (
    <section id="quick-terminal" aria-label={t("quickTerminal")}>
      <div id="quick-terminal-header">
        <div className="terminal-tabs" role="tablist" aria-label={t("terminalTabs")}>
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={tab.id === activeId}
              className={`terminal-tab${tab.id === activeId ? ' active' : ''}${tab.exited ? ' exited' : ''}`}
              onClick={() => setActiveId(tab.id)}
              title={`${tab.shell}\n${tab.cwd}`}
            >
              <span>{tab.title}</span>
              <span className="terminal-pid">{tab.exited ? ui('done') : tab.pid}</span>
              <span
                className="terminal-close"
                role="button"
                tabIndex={0}
                aria-label={ui('closeTerminalValue', { value: tab.title })}
                onClick={(event) => {
                  event.stopPropagation();
                  void closeTab(tab.id);
                }}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' && event.key !== ' ') return;
                  event.preventDefault();
                  event.stopPropagation();
                  void closeTab(tab.id);
                }}
              >
                <X size={11} strokeWidth={2.4} aria-hidden="true" />
              </span>
            </button>
          ))}
        </div>
        <button className="terminal-new" type="button" onClick={createTab}>
          <Plus size={13} strokeWidth={2.4} aria-hidden="true" />
          <span>{t("newTab")}</span>
        </button>
        <div className="terminal-meta">
          {activeTab ? `${activeTab.cwd}` : 'No terminal'}
        </div>
      </div>
      <div id="quick-terminal-body">
        {error ? (
          <FixableErrorBlock
            message={error}
            context={{
              message: error,
              operation: 'Quick terminal',
              cwd: activeTab?.cwd,
            }}
            compact
          />
        ) : tabs.length === 0 ? (
          <div className="terminal-empty">{t("startingTerminal")}</div>
        ) : (
          tabs.map((tab) => (
            <div
              key={tab.id}
              className={`terminal-host${tab.id === activeId ? ' active' : ''}`}
              onContextMenu={(event) => {
                const terminal = terminalsRef.current.get(tab.id);
                onTerminalContextMenu(event, terminal?.getSelection() || '', (text) => {
                  terminal?.focus();
                  terminal?.paste(text);
                });
              }}
              ref={(node) => {
                if (!node) {
                  hostRefs.current.delete(tab.id);
                  return;
                }
                hostRefs.current.set(tab.id, node);
                void openTerminalView(tab, node);
              }}
            />
          ))
        )}
      </div>
      {terminalContextMenu}
    </section>
  );
}
