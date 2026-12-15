'use client';

import { LoaderCircle, Network } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { ComposerMenuGroup } from './ComposerMenuGroup';

export function ComposerProjectControls({ archmap }: {
  archmap?: { path: string | null; checking: boolean; onOpen: () => void };
}) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('chat');
  return <ComposerMenuGroup section="project">
    {archmap && <button type="button" className={`composer-archmap-btn${archmap.path ? ' available' : ''}`}
      disabled={!archmap.path} aria-label={archmap.path ? ui('openProjectArchmap') : ui('projectArchmapIsNotAvailable')}
      title={archmap.path || (archmap.checking ? ui('checkingForArchmapMapHtml') : ui('noArchmapMapHtmlFoundInThisProject'))}
      onClick={archmap.onOpen}>
      {archmap.checking ? <LoaderCircle size={15} className="composer-archmap-spinner" aria-hidden="true" /> : <Network size={15} strokeWidth={2.2} aria-hidden="true" />}
      <span>{t('archmap')}</span>
    </button>}
  </ComposerMenuGroup>;
}
