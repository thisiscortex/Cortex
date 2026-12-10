'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { SectionFeatureIcon, featuredSection } from '../sidebar-section/SectionFeatureIcon';
import styles from './messengers.module.css';
import { useTranslations } from 'next-intl';

const FEATURE = featuredSection('#3DDC97');
const EXPANDED_STORAGE_KEY = 'cortex.view.autoreply-expanded';

interface MessengerStatus {
  running: boolean;
  connected: boolean;
}

interface SectionContext {
  /** A row reports its live state so the collapsed header can summarise it. */
  report: (name: string, status: MessengerStatus | null) => void;
}

const MessengerSectionContext = createContext<SectionContext | null>(null);

/**
 * Called by MessengerRow to keep the section header's summary in step with the
 * row's own state. A no-op when a row is rendered outside the section.
 */
export function useMessengerStatusReporter(name: string, status: MessengerStatus): void {
  const context = useContext(MessengerSectionContext);
  const report = context?.report;
  const { running, connected } = status;
  useEffect(() => {
    if (!report) return;
    report(name, { running, connected });
    return () => report(name, null);
  }, [report, name, running, connected]);
}

function loadExpanded(): boolean {
  try {
    // Absent means "never collapsed": start open so the card behaves as it
    // always has until the user decides otherwise.
    return window.localStorage.getItem(EXPANDED_STORAGE_KEY) !== '0';
  } catch {
    return true;
  }
}

interface Props {
  /** One MessengerRow per installed, visible messenger. */
  children: ReactNode;
}

/**
 * The single Auto-reply card in the sidebar, collapsible like Cortex Reflex.
 *
 * WhatsApp and Telegram used to own a card each, which repeated the card chrome
 * and the "Auto-reply" label for every messenger — expensive in a column that
 * already competes with the session list. They share one card now, with a
 * hairline between messengers, while each keeps its own lifecycle controls and
 * its own provider selector.
 */
export default function MessengerAutoReplySection({ children }: Props) {
  const t = useTranslations('messengers');
  const [expanded, setExpanded] = useState(true);
  const [statuses, setStatuses] = useState<Record<string, MessengerStatus>>({});

  // Read the stored preference after mount: the server render has no
  // localStorage, and starting from `true` keeps the markup consistent.
  useEffect(() => { setExpanded(loadExpanded()); }, []);

  const toggle = useCallback(() => {
    setExpanded((previous) => {
      const next = !previous;
      try {
        window.localStorage.setItem(EXPANDED_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // A blocked or full store only costs the preference, not the toggle.
      }
      return next;
    });
  }, []);

  const report = useCallback((name: string, status: MessengerStatus | null) => {
    setStatuses((previous) => {
      if (!status) {
        if (!(name in previous)) return previous;
        const next = { ...previous };
        delete next[name];
        return next;
      }
      const current = previous[name];
      if (current && current.running === status.running && current.connected === status.connected) {
        return previous;
      }
      return { ...previous, [name]: status };
    });
  }, []);

  const context = useMemo<SectionContext>(() => ({ report }), [report]);

  // Collapsed, this line is the only thing standing in for both messengers, so
  // it names the connected ones rather than just counting them.
  const summary = useMemo(() => {
    const entries = Object.entries(statuses);
    const connected = entries.filter(([, status]) => status.connected).map(([name]) => name);
    if (connected.length) return { text: t('summaryConnected', { connected: connected.join(', ') }), connected: true };
    if (entries.some(([, status]) => status.running)) return { text: t('summaryStarting'), connected: false };
    return { text: t('summaryNotRunning'), connected: false };
  }, [statuses, t]);

  return (
    <MessengerSectionContext.Provider value={context}>
      <section className={`control-section collapsible ${FEATURE.className}${expanded ? ' expanded' : ''}`} style={FEATURE.style}>
        <button
          type="button"
          className="control-section-top control-section-toggle"
          onClick={toggle}
          aria-expanded={expanded}
        >
          <SectionFeatureIcon src="/appstore-icons/messenger-autoreply.png" />
          <div className="control-copy">
            <div className="control-title">{t('autoReplyTitle')}</div>
            <div className="control-state" data-active={summary.connected ? 'true' : undefined}>
              <span className="control-state-text">{summary.text}</span>
            </div>
          </div>
          <ChevronDown className="control-section-arrow" size={14} strokeWidth={2.3} aria-hidden="true" />
        </button>

        {/* Unlike Cortex Reflex, the children stay mounted and only the rows
            themselves are hidden. The rows own the status this header
            summarises, and a messenger's modals are siblings of its row here —
            AppOverlay renders in place rather than through a portal, so
            hiding or unmounting this whole subtree would also swallow
            Telegram's QR and two-step password prompts. */}
        <div className={`${styles.rows}${expanded ? '' : ` ${styles.rowsCollapsed}`}`}>
          {children}
        </div>
      </section>
    </MessengerSectionContext.Provider>
  );
}
