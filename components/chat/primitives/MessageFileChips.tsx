'use client';

import { FileText } from 'lucide-react';
import type { MessageFile } from '@/lib/types';
import FileTarget from '@/components/file-viewer/FileTarget';
import styles from './MessageFileChips.module.css';

/** Sent file attachments use the same open/context-menu behavior as Markdown. */
export function MessageFileChips({ files }: { readonly files: readonly MessageFile[] }) {
  return <div className={styles.row}>
    {files.map((file, index) => <FileTarget key={`${file.path}-${index}`} target={{ path: file.path }} className={styles.chip} title={`Open ${file.path}`}>
      <FileText size={13} strokeWidth={2.2} aria-hidden="true" />
      <span className={styles.name}>{file.name}</span>
    </FileTarget>)}
  </div>;
}
