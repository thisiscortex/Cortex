'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef } from 'react';
import { Brain, Check, Settings2 } from 'lucide-react';
import type { PerspectiveManifest, PerspectiveSummary } from '@/lib/perspectives/types';
import { PerspectiveMark } from './PerspectiveMark';
import styles from './perspectives.module.css';

export function PerspectivePicker({
  anchor,
  active,
  busy,
  error,
  loading,
  perspectives,
  saving,
  onClose,
  onManage,
  onSelect,
}: {
  anchor: DOMRect;
  active: PerspectiveManifest | null;
  busy: boolean;
  error: string | null;
  loading: boolean;
  perspectives: PerspectiveSummary[];
  saving: boolean;
  onClose: () => void;
  onManage: () => void;
  onSelect: (perspective: PerspectiveSummary | null) => void;
}) {
  const ui = useTranslations('interfaceLabels');
  const ref = useRef<HTMLDivElement>(null);
  const activeIsUnpinned = !!active && !perspectives.some((perspective) => perspective.id === active.id);
  const visiblePerspectives = active && activeIsUnpinned ? [active, ...perspectives] : perspectives;
  const left = Math.max(12, Math.min(anchor.left, window.innerWidth - 312));
  const top = Math.min(anchor.bottom + 8, window.innerHeight - 390);

  useEffect(() => {
    (ref.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]') || ref.current?.querySelector<HTMLButtonElement>('button'))?.focus();
    const close = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) onClose();
    };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', escape); };
  }, [onClose]);

  return (
    <div ref={ref} className={styles.picker} style={{ left, top }} role="menu" aria-label={ui('chooseABrain')}>
      <div className={styles.pickerHeader}>
        <Brain size={15} aria-hidden="true" />
        <div><strong>Brains</strong><span>{ui('howTheAgentApproachesProblems')}</span></div>
      </div>
      <button className={styles.option} type="button" role="menuitemradio" aria-checked={!active} disabled={saving} onClick={() => onSelect(null)}>
        <span className={styles.monogram}>C</span>
        <span className={styles.optionText}><strong>{ui('normal')}</strong><small>{ui('useTheAgentSStandardReasoning')}</small></span>
        {!active && <Check size={15} aria-hidden="true" />}
      </button>
      {loading && <div className={styles.empty}>{ui('loadingBrains')}</div>}
      {visiblePerspectives.map((perspective) => (
        <button key={perspective.id} className={`${styles.option} ${active?.id === perspective.id ? styles.selectedRow : ''}`} type="button" role="menuitemradio" aria-checked={active?.id === perspective.id} disabled={saving} onClick={() => onSelect(perspective)}>
          <PerspectiveMark perspective={perspective} />
          <span className={styles.optionText}><strong>{perspective.name}</strong><small>{activeIsUnpinned && active?.id === perspective.id ? ui('currentNotPinned') : ''}{perspective.builtIn ? ui('defaultValue', { value: perspective.summary }) : perspective.summary}</small></span>
          {active?.id === perspective.id && <Check size={15} aria-hidden="true" />}
        </button>
      ))}
      {!loading && visiblePerspectives.length === 0 && <div className={styles.empty}>{ui('noPinnedBrainsPinOneInManage')}</div>}
      {busy && <div className={styles.notice}>{ui('changesApplyToTheNextTurn')}</div>}
      {error && <div className={styles.error} role="alert">{error}</div>}
      <div className={styles.pickerFooter}>
        <button type="button" onClick={onManage}><Settings2 size={14} aria-hidden="true" />{ui('manage')}</button>
      </div>
    </div>
  );
}
