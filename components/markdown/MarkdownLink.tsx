'use client';

import { useTranslations } from 'next-intl';
import { useContext, type ReactNode } from 'react';
import { Download, ExternalLink, Image as ImageIcon } from 'lucide-react';
import { useAppStore } from '@/lib/stores/app-store';
import { openFilePreview, openHtmlPreview } from '@/lib/file-preview/client';
import { resolveFileTarget } from '@/lib/file-viewer/targets';
import FileTarget from '@/components/file-viewer/FileTarget';
import InstallAsAppButton from '@/components/installed-apps/InstallAsAppButton';
import { MarkdownPathContext, MarkdownProjectPathContext } from './MarkdownPathContext';
import {
  IMAGE_EXT, VIDEO_EXT, HTML_PATH, toLocalMediaSrc,
  filePreviewExtensionOf, sandboxCsvArtifact, skoolCsvDownloadGroup,
} from './linkTargets';

export interface MarkdownLinkProps { href?: string; children?: ReactNode; image?: boolean; alt?: string }

export default function MarkdownLink({ href = '', children, image, alt }: MarkdownLinkProps) {
  const ui = useTranslations('interfaceLabels');
  const cwd = useContext(MarkdownPathContext);
  const projectRoot = useContext(MarkdownProjectPathContext) || cwd;
  useAppStore((state) => state.filePreviewExtensions);
  const label = children || alt || href;
  const skool = skoolCsvDownloadGroup(href);
  const sandbox = sandboxCsvArtifact(href);
  if (!image && (skool || sandbox)) {
    const filename = sandbox?.filename || `${skool}-members.csv`;
    const target = sandbox
      ? `/api/artifact-download?path=${encodeURIComponent(sandbox.path)}`
      : `/api/skool-social/export?group=${encodeURIComponent(skool!)}`;
    return <>
      {sandbox ? <FileTarget target={{ path: sandbox.path }} className="chat-file-path">{label}</FileTarget> : null}
      <a className="chat-file-open chat-download" href={target} download={filename}>
        <Download size={12} aria-hidden="true" /><span>{sandbox ? ui('download') : label || ui('downloadValue', { value: filename })}</span>
      </a>
    </>;
  }
  const local = resolveFileTarget(href, cwd, { projectRoot });
  const isImage = image || IMAGE_EXT.test(href);
  const isVideo = !isImage && VIDEO_EXT.test(href);
  const src = isImage || isVideo ? toLocalMediaSrc(local?.path || href) : null;
  if (src && isVideo) {
    const video = <video className="msg-video" src={src} controls preload="metadata" />;
    return local ? <FileTarget target={local} as="span" openOnClick={false}>{video}</FileTarget> : video;
  }
  if (src && image) {
    const picture = <img className="msg-image" src={src} alt={alt || ui('image')} loading="lazy" />;
    return local
      ? <FileTarget target={local} className="chat-image-link" title={alt || ui('openValue', { value: local.path })}>{picture}</FileTarget>
      : <a href={src} target="_blank" rel="noreferrer" title={alt || href}>{picture}</a>;
  }
  if (src && isImage) return local
    ? <FileTarget target={local} className="chat-file-path chat-image-link"><ImageIcon size={12} aria-hidden="true" /><span>{label}</span></FileTarget>
    : <a className="chat-file-open chat-image-link" href={src} target="_blank" rel="noreferrer" title={href}><ImageIcon size={12} aria-hidden="true" /><span>{label}</span></a>;
  if (/^(https?:\/\/|mailto:)/i.test(href)) return <a href={href} target="_blank" rel="noreferrer">{label}</a>;
  if (!local || image) return <>{label}</>;
  return <>
    <FileTarget target={local} className="chat-file-path">{label}</FileTarget>
    {HTML_PATH.test(local.path) ? <><button type="button" className="chat-file-open" title={ui('openValue', { value: local.path })} aria-label={ui('openValue', { value: local.path })} onClick={() => openHtmlPreview(local.path)}>
      <ExternalLink size={12} aria-hidden="true" /><span>{ui('openHTML')}</span>
    </button><InstallAsAppButton path={local.path} compact /></> : filePreviewExtensionOf(local.path) ? <button type="button" className="chat-file-open" title={ui('previewValue', { value: local.path })} aria-label={ui('previewValue', { value: local.path })} onClick={() => openFilePreview(local.path)}>
      <ExternalLink size={12} aria-hidden="true" /><span>{ui('openPreview')}</span>
    </button> : null}
  </>;
}
