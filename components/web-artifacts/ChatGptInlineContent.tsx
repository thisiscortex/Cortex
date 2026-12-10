'use client';

import { Fragment, type ReactNode } from 'react';
import HtmlArtifactPreview from './HtmlArtifactPreview';
import type { WebArtifactRuntime } from './WebArtifactContext';

/** Only server-bound ChatGPT widget markers can create these isolated frames. */
export default function ChatGptInlineContent({ text, runtime, streaming, renderText }: {
  text: string;
  runtime: WebArtifactRuntime;
  streaming: boolean;
  renderText: (text: string, index: number) => ReactNode;
}) {
  const widgets = runtime.inlineWidgets || [];
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (;;) {
    const next = widgets.map(widget => ({ widget, at: text.indexOf(widget.marker, cursor) }))
      .filter(item => item.at >= 0).sort((a, b) => a.at - b.at)[0];
    if (!next) break;
    if (next.at > cursor) parts.push(renderText(text.slice(cursor, next.at), parts.length));
    const { widget } = next;
    parts.push(<HtmlArtifactPreview key={widget.identity} html={widget.html} title={widget.title}
      owner={runtime.owner} identity={widget.identity} onOpenUrl={runtime.onOpenUrl} streaming={streaming} inline />);
    cursor = next.at + widget.marker.length;
  }
  if (cursor < text.length) parts.push(renderText(text.slice(cursor), parts.length));
  return <>{parts.map((part, index) => <Fragment key={index}>{part}</Fragment>)}</>;
}
