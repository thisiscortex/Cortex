'use client';

import { useFilePreviewHandlers } from '../file-preview/useFilePreviewHandlers';
import { FilePreviewErrorBar } from '../file-preview/FilePreviewErrorBar';

/** Popups have their own renderer/store and need their own discovery and errors. */
export function FilePreviewSupport() {
  useFilePreviewHandlers();
  return <FilePreviewErrorBar />;
}
