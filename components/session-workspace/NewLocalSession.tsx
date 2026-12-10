'use client';

import { useCallback, useRef, useState } from 'react';
import { NewSessionContextMenu } from './NewSessionContextMenu';
import type { Provider } from './types';
import { NewFolderButton } from './NewFolderButton';
import { NewSessionButton } from './NewSessionButton';
import styles from './new-local-session.module.css';

interface NewLocalSessionProps {
  openAgentDraft: (provider: Provider, cwd?: string) => void;
  provider: Provider;
  onNewFolder: () => void;
}

export function NewLocalSession({ openAgentDraft, provider, onNewFolder }: NewLocalSessionProps) {
  const button = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const close = useCallback((restoreFocus = false) => {
    setMenu(null);
    if (restoreFocus) button.current?.focus();
  }, []);
  return <>
    <div className={styles.row}>
      <NewSessionButton buttonRef={button} contextMenuOpen={!!menu}
        onClick={() => { close(); openAgentDraft(provider); }}
        onContextMenu={event => {
          event.preventDefault(); event.stopPropagation();
          setMenu({ x: event.clientX, y: event.clientY });
        }}
        onKeyDown={event => {
          if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
          event.preventDefault();
          const rect = event.currentTarget.getBoundingClientRect();
          setMenu({ x: rect.left, y: rect.bottom });
        }} />
      <NewFolderButton onClick={() => { close(); onNewFolder(); }} />
    </div>
    {menu && <NewSessionContextMenu {...menu} onClose={close} onNewFolder={onNewFolder} />}
  </>;
}
