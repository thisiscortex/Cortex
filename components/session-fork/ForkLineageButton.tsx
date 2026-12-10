'use client';

import { GitFork } from 'lucide-react';
import type { ForkLineageUi } from '../session-workspace/types';
import { sessionForkOmissionDescription } from '@/lib/session-fork/types';

export function ForkLineageButton({ lineage, onOpenParent }: {
  readonly lineage: ForkLineageUi;
  readonly onOpenParent: () => void;
}) {
  const omissions = sessionForkOmissionDescription(lineage.omissions);
  return (
    <button
      type="button"
      className="browser-quick-btn"
      onClick={onOpenParent}
      aria-label={`Open parent conversation: ${lineage.source.title}`}
      title={`Forked from ${lineage.source.title} · ${lineage.inheritedMessageCount} inherited messages${omissions ? ` · Not inherited: ${omissions}` : ''}`}
    >
      <GitFork className="quick-icon" size={17} strokeWidth={2.3} aria-hidden="true" />
    </button>
  );
}
