'use client';

import { useMemo, useRef, useState, type ReactNode } from 'react';
import { useComposerToolbarRail } from './useComposerToolbarRail';
import { COMPOSER_MENU_SECTIONS, ComposerMenuContext, type ComposerMenuHosts, type ComposerMenuRefs } from './composerMenu';
import { PlusMenu } from './PlusMenu';
import styles from './composer-toolbar.module.css';

export function ComposerToolbar({ controls, onAddFiles, attachmentsDisabled, directAttachmentPicker }: {
  controls: { voice?: ReactNode; model?: ReactNode; dictation?: ReactNode; live?: ReactNode; submit: ReactNode; extras?: ReactNode };
  onAddFiles: () => void;
  attachmentsDisabled?: boolean;
  directAttachmentPicker?: boolean;
}) {
  const rail = useRef<HTMLDivElement>(null);
  const [hosts, setHosts] = useState<ComposerMenuHosts>({});
  const menuRefs = useMemo(() => Object.fromEntries(COMPOSER_MENU_SECTIONS.map(section => [section,
    (node: HTMLDivElement | null) => setHosts(current => current[section] === node ? current : { ...current, [section]: node }),
  ])) as ComposerMenuRefs, []);
  useComposerToolbarRail(rail);

  return <ComposerMenuContext.Provider value={hosts}>
    <div className={`composer-toolbar ${styles.toolbar}`}>
      <div className={`composer-toolbar-controls ${styles.leading}`} ref={rail}>
        <PlusMenu onAddFiles={onAddFiles} disabled={attachmentsDisabled} menuRefs={menuRefs} directAttachmentPicker={directAttachmentPicker} />
        {controls.voice}
        {controls.model && <div className={`composer-agent-actions ${styles.models}`}>{controls.model}</div>}
      </div>
      <div className={styles.trailing}>
        {controls.live}
        {controls.dictation}
        {controls.submit}
      </div>
      {controls.extras}
    </div>
  </ComposerMenuContext.Provider>;
}
