'use client';

import { useTranslations } from 'next-intl';
import { useContext, type ReactNode } from 'react';
import { useAppStore } from '@/lib/stores/app-store';
import { ExternalLink } from 'lucide-react';
import { openFilePreview } from '@/lib/file-preview/client';
import { resolveFileTarget } from '@/lib/file-viewer/targets';
import FileTarget from '@/components/file-viewer/FileTarget';
import InstallAsAppButton from '@/components/installed-apps/InstallAsAppButton';
import { MarkdownPathContext, MarkdownProjectPathContext } from './MarkdownPathContext';
import { filePreviewExtensionOf, HTML_PATH } from './linkTargets';

/** Claude hyperlinks a codespan that is entirely one http(s) URL; other code stays literal. */
const BARE_URL = /^https?:\/\/[\w\-.~:/?#[\]@!$&'()*+,;=%]+$/;

export default function MarkdownInlineCode({ children }: { children?: ReactNode }) {
  const ui = useTranslations('interfaceLabels');
  const cwd = useContext(MarkdownPathContext);
  const projectRoot = useContext(MarkdownProjectPathContext) || cwd;
  useAppStore((state) => state.filePreviewExtensions);
  const text = String(children ?? '');
  const target = resolveFileTarget(text, projectRoot, { inline: true, projectRoot });
  if (!target) {
    if (BARE_URL.test(text)) return <a href={text} target="_blank" rel="noreferrer"><code>{children}</code></a>;
    return <code>{children}</code>;
  }
  const html = HTML_PATH.test(target.path);
  const preview = !html && filePreviewExtensionOf(target.path);
  if (html) return <FileTarget target={{ ...target, preferredView: 'ui' }} className="chat-file-path" title={`Preview ${target.path}`}><code>{children}</code></FileTarget>;
  return <>
    <FileTarget target={target} className="chat-file-path"><code>{children}</code></FileTarget>
    {preview ? <button type="button" className="chat-file-open" title={`Preview ${target.path}`} aria-label={`Preview ${target.path}`} onClick={() => openFilePreview(target.path)}>
      <ExternalLink size={12} aria-hidden="true" /><span>{ui('openPreview')}</span>
    </button> : null}
    {html ? <InstallAsAppButton path={target.path} compact /> : null}
  </>;
}
