'use client';

import { useId, useState } from 'react';
import { ChevronRight, Wrench } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { ToolUseView } from '../composites/ToolInvocationBlock';
import { formatToolDescription } from '@/lib/tool-descriptions';
import WorkProgressText from './WorkProgressText';
import { useToolDescriptionTranslate } from './useToolDescriptionTranslate';
import type { ToolGroupItem } from './groupToolActivity';
import styles from './work.module.css';

export default function ToolCallGroup({ items, liveEntryIndex }: {
  items: ToolGroupItem[];
  liveEntryIndex?: number;
}) {
  const t = useTranslations('chat');
  const translateTool = useToolDescriptionTranslate();
  const progressText = (entry: Extract<ToolGroupItem['entry'], { type: 'progress' }>) => (
    entry.description ? formatToolDescription(entry.description, translateTool) : entry.text
  );
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  const count = items.filter(({ entry }) => entry.type === 'tool').length;
  const latestProgress = items.findLast(({ entry }) => entry.type === 'progress');
  return (
    <div className={styles.toolGroup} data-tool-group>
      {!open && latestProgress?.entry.type === 'progress' && <div className={styles.toolGroupProgress} data-tool-group-progress>
        <WorkProgressText text={progressText(latestProgress.entry)} />
      </div>}
      <button type="button" className={styles.toolGroupToggle} data-tool-group-toggle
        aria-expanded={open} aria-controls={open ? bodyId : undefined} onClick={() => setOpen((value) => !value)}>
        <Wrench size={14} aria-hidden="true" />
        <span>{t('toolCalls', { count })}</span>
        <ChevronRight size={14} className={styles.toolGroupChevron} aria-hidden="true" />
      </button>
      {open && <div id={bodyId} className={styles.toolGroupBody}>
        {/* Each card carries its own description as its title, so the
            timeline's copy of that line is shown only while the group is closed. */}
        {items.map(({ entry, index }) => entry.type === 'tool'
          ? <ToolUseView key={`tool-${index}`} tool={entry.tool} compact showUi={false} live={index === liveEntryIndex} />
          : entry.source === 'tool' && entry.description ? null
            : <WorkProgressText key={`description-${index}`} text={progressText(entry)} />)}
      </div>}
    </div>
  );
}
