'use client';

// The project bar of a session that sits in a mini app's folder but has not
// mentioned its files (a newer chat about the same app): the app's name and its
// preview window, so the toolbar still shows what the session works on.

import { useTranslations } from 'next-intl';
import { openLocalFile } from '@/lib/file-viewer/client';
import type { MiniAppSummary } from '../cortex-builder/mini-app/useMiniApps';
import { useHostedPreviewRun } from '../installed-apps/useHostedPreviewRun';
import { PassChip, ReleaseButton, useReleasePass } from './ReleaseButton';
import { ProjectRunBar } from '../session-workspace/project-bar/ProjectRunBar';
import { ProjectSessionBar } from '../session-workspace/project-bar/ProjectSessionBar';

export function CurrentAppBar({ app, onOpenBuilder }: { app: MiniAppSummary; onOpenBuilder: (() => void) | null }) {
  const t = useTranslations('projectBar');
  const ta = useTranslations('sessionApps');
  const run = useHostedPreviewRun(app.entry, Boolean(app.entry));
  const pass = useReleasePass();
  const release = onOpenBuilder ? <ReleaseButton pass={pass} onOpenBuilder={onOpenBuilder} /> : null;
  const passChip = onOpenBuilder ? <PassChip pass={pass} /> : null;
  if (!app.entry) {
    return (
      <ProjectSessionBar label={t('webAppLabel')} kicker={t('webAppKicker')} kickerBadge={passChip} name={app.name} title={app.path} badge={{ text: ta('notWritten'), tone: 'idle' }} actionsLabel={t('actions')}>
        {release}
      </ProjectSessionBar>
    );
  }
  const entry = app.entry;
  return (
    <ProjectRunBar
      label={t('webAppLabel')}
      kicker={t('webAppKicker')}
      kickerBadge={passChip}
      name={app.name}
      title={entry}
      run={run}
      codeLabel={t('code')}
      onCode={() => openLocalFile({ path: entry, projectRoot: app.path, preferredView: 'code' })}
      ship={release}
    />
  );
}
