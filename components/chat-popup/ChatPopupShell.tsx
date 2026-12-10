'use client';

import type { ChatPopupTarget } from '@/lib/chat-popup';
import { ChatPopupSession } from './ChatPopupSession';
import styles from './chat-popup.module.css';
import { FileViewerHost } from '../file-viewer/FileViewerHost';
import { NativeViewOcclusionProvider } from '../NativeViewOcclusion';

export default function ChatPopupShell({ initialTarget }: { initialTarget: ChatPopupTarget | null }) {
  if (!initialTarget) return <main className={styles.error}>This session cannot be opened in a popup.</main>;
  return <NativeViewOcclusionProvider><ChatPopupSession target={initialTarget} /><FileViewerHost previewParity /></NativeViewOcclusionProvider>;
}
