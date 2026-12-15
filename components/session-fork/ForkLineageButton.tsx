'use client';

import { useTranslations } from 'next-intl';
import { GitFork } from 'lucide-react';
import type { ForkLineageUi } from '../session-workspace/types';
import { sessionForkOmissionDescription } from '@/lib/session-fork/types';

export function ForkLineageButton({ lineage, onOpenParent }: {
  readonly lineage: ForkLineageUi;
  readonly onOpenParent: () => void;
}) {
  const ui = useTranslations('interfaceLabels');
  const omissions = sessionForkOmissionDescription(lineage.omissions);
  return (
    <button
      type="button"
      className="browser-quick-btn"
      onClick={onOpenParent}
      aria-label={ui('openParentConversationValue', { value: lineage.source.title })}
      title={ui('forkLineageHint', { value: lineage.source.title, other: lineage.inheritedMessageCount, third: omissions ? ` · Not inherited: ${omissions}` : '' })}
    >
      <GitFork className="quick-icon" size={17} strokeWidth={2.3} aria-hidden="true" />
    </button>
  );
}
