'use client';

import { useContext, useMemo } from 'react';
import HtmlArtifactPreview from '@/components/web-artifacts/HtmlArtifactPreview';
import { WebArtifactContext } from '@/components/web-artifacts/WebArtifactContext';
import ChatGptUnsupported from './ChatGptUnsupported';

const MAX_BYTES = 512 * 1024;
const PAGE = (fragment: string) => '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><style>html{color-scheme:light dark}html,body{margin:0;padding:0;background:transparent}</style></head><body>' + fragment + '</body></html>';

/** A small HTML app the model wrote: it runs in the same script-only, opaque-origin frame as a transcript widget. */
export default function ChatGptAppBlock({ title, id, html }: { title: unknown; id: unknown; html: unknown }) {
  const runtime = useContext(WebArtifactContext);
  const fragment = typeof html === 'string' ? html : '';
  const page = useMemo(() => /^\s*(?:<!doctype\s+html|<html[\s>])/i.test(fragment) ? fragment : PAGE(fragment), [fragment]);
  const label = typeof title === 'string' ? title.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 120) : '';
  if (!runtime || !fragment.trim() || fragment.includes('\0') || new Blob([page]).size > MAX_BYTES) return <ChatGptUnsupported name="App" value={label} />;
  const identity = `appblock:${typeof id === 'string' && id ? id.slice(0, 80) : ''}:${page.length}:${[...page].reduce((hash, char) => (hash * 31 + char.charCodeAt(0)) >>> 0, 7)}`;
  return <HtmlArtifactPreview html={page} title={label} owner={runtime.owner} identity={identity} onOpenUrl={runtime.onOpenUrl} inline />;
}
