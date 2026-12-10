'use client';

// The project bar under a Cortex Builder session's composer: the shared
// ProjectRunBar driving the Builder-owned development app (one server owner,
// lib/builder/develop-run.ts, that the agent's MCP tools also use). Code opens
// the session's Changes review; Release opens Builder.

import { Rocket } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { ProjectBarButton } from '../session-workspace/project-bar/ProjectSessionBar';
import { ProjectRunBar } from '../session-workspace/project-bar/ProjectRunBar';
import type { BuilderStatus } from './types';
import { useBuilderProjectRun } from './useBuilderProjectRun';

export function BuilderSessionBar({ status, onOpenChanges, onOpenBuilder }: {
  status: BuilderStatus;
  onOpenChanges: () => void;
  onOpenBuilder: () => void;
}) {
  const t = useTranslations('projectBar');
  const run = useBuilderProjectRun(status.developRun);
  const target = status.targets.find((entry) => entry.id === status.activeTargetId);
  const name = target?.selectedRepository?.fullName.split('/').pop() || target?.displayName || 'Cortex';

  return (
    <ProjectRunBar
      label={t('cortexLabel')}
      kicker={t('cortexKicker')}
      name={name}
      title={target?.selectedRepository?.fullName}
      run={run}
      codeLabel={t('reviewChanges')}
      onCode={onOpenChanges}
      ship={<ProjectBarButton showLabel label={t('release')} icon={<Rocket size={14} aria-hidden="true" />} onClick={onOpenBuilder} />}
    />
  );
}
