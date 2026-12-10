'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ArrowLeft, Eye, Search, X } from 'lucide-react';
import type { SubagentRef } from '@/lib/types';
import { SUBAGENT_SUPPORT } from '@/lib/subagent-support';
import { ChatBody } from '../chat/ChatBody';
import { useSubagentTranscript } from './useSubagentTranscript';
import { useSubagentRegistry } from './useSubagentRegistry';
import { SubagentTree } from './SubagentTree';
import styles from './subagents.module.css';

export function SubagentDrawer({ agent, slug, sessionId, onClose, breadcrumb = 'root', rootClose = onClose }: { agent: SubagentRef; slug: string; sessionId: string; onClose: () => void; breadcrumb?: string; rootClose?: () => void }) {
  const t = useTranslations('chat');
  const [inherited, setInherited] = useState(false);
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [nestedRegistryReady, setNestedRegistryReady] = useState(false);
  const [selectedChild, setSelectedChild] = useState<SubagentRef | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const drawerVisible = !selectedChild;
  const nested = breadcrumb !== 'root';
  const running = agent.status === 'running' || agent.status === 'waiting';
  const { conversation, error, nextBefore, loadingOlder, olderError, loadOlder, transcriptReady } = useSubagentTranscript(
    agent.provider,
    slug,
    sessionId,
    agent.id,
    inherited,
    running && drawerVisible,
    debouncedQuery,
    drawerVisible,
  );
  // Presentation only: an observed child never acquires parent Stop/send control.
  const querySettled = query === debouncedQuery;
  const active = querySettled && !query.trim() && (conversation?.activeTurn ?? running);
  const localizedStatus = t(`subagentStatus_${agent.status}`);
  const emptyText = query.trim()
    ? t('noMatchingSubagentMessages')
    : running
      ? t('subagentStarting')
      : t('subagentNoDetails');
  // Nested discovery is not required for first transcript paint. It starts only
  // after this drawer has a page and pauses while a deeper drawer is visible.
  const children = useSubagentRegistry(
    SUBAGENT_SUPPORT[agent.provider].nestedRegistry ? agent.provider : null,
    slug,
    agent.id,
    running && drawerVisible,
    nestedRegistryReady && drawerVisible,
  );
  const currentChild = selectedChild && (children.find((child) => child.id === selectedChild.id) || selectedChild);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !selectedChild) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, selectedChild]);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    return () => { if (previous?.isConnected) previous.focus(); };
  }, []);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query), 250);
    return () => window.clearTimeout(timer);
  }, [query]);
  useEffect(() => {
    setNestedRegistryReady(false);
  }, [agent.provider, agent.id, sessionId, slug]);
  useEffect(() => {
    if (!transcriptReady) return;
    const frame = window.requestAnimationFrame(() => setNestedRegistryReady(true));
    return () => window.cancelAnimationFrame(frame);
  }, [transcriptReady, agent.provider, agent.id, sessionId, slug]);
  return <aside className={styles.drawer} role="dialog" aria-modal="true" aria-label={`${agent.label} · ${t('subagents')}`}>
    <div className={styles.drawerHeader}>
      {nested ? <button data-subagent-back type="button" className={styles.drawerBack} onClick={onClose} aria-label={t('backToParentAgent')} title={t('backToParentAgent')}><ArrowLeft size={18} aria-hidden="true" /></button> : null}
      <div className={styles.drawerIdentity}>
        <div className={styles.drawerTitleRow}>
          <strong className={styles.drawerTitle}>{agent.label}</strong>
          <span className={styles.status} data-status={agent.status}>{localizedStatus}</span>
        </div>
        {agent.task && !agent.taskEncrypted ? <p className={styles.drawerTask}>{agent.task}</p> : null}
      </div>
      <button data-subagent-close ref={closeRef} type="button" className={styles.drawerClose} onClick={rootClose} aria-label={t('closeSubagentConversation')} title={t('closeSubagentConversation')}><X size={18} aria-hidden="true" /></button>
    </div>
    {SUBAGENT_SUPPORT[agent.provider].inheritedContext && <div className={styles.contextOption}>
      <label className={styles.toggle}><input type="checkbox" checked={inherited} onChange={(event) => setInherited(event.target.checked)} /><span>{t('showInheritedContext')}</span></label>
      <span className={styles.contextHelp}>{t('includeEarlierContextHelp')}</span>
    </div>}
    <SubagentTree agents={children} onView={setSelectedChild} />
    <label className={styles.searchShell}>
      <Search size={16} aria-hidden="true" />
      <input className={styles.search} type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('searchSubagentConversation')} aria-label={t('searchSubagentConversation')} />
    </label>
    <div className={styles.drawerBody}>
      {nextBefore !== null && <button type="button" className={styles.older} disabled={loadingOlder || !querySettled} onClick={() => void loadOlder()}>{loadingOlder ? t('loadingChat') : t('loadEarlierSubagentMessages')}</button>}
      {olderError && <p role="alert">{olderError}</p>}
      <ChatBody messages={conversation?.messages || null} loading={!conversation && !error} error={error} source="local" brand={agent.provider} emptyText={emptyText} responding={active} streaming={active} keepTurnsExpanded />
    </div>
    <div className={styles.readOnly}><Eye size={14} aria-hidden="true" /><span>{t('subagentReadOnly')}</span></div>
    {currentChild && <SubagentDrawer agent={currentChild} slug={slug} sessionId={agent.id} breadcrumb={`${breadcrumb} › ${agent.label}`} rootClose={rootClose} onClose={() => setSelectedChild(null)} />}
  </aside>;
}
