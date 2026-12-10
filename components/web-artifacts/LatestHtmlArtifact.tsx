'use client';

import { useContext } from 'react';
import type { ChatMessage } from '@/lib/types';
import HtmlArtifactPreview from './HtmlArtifactPreview';
import { WebArtifactContext } from './WebArtifactContext';

export interface ExtractedHtmlArtifact {
  html: string;
  identity: string;
}

export function latestHtmlArtifact(messages: ChatMessage[] | null): ExtractedHtmlArtifact | null {
  if (!messages) return null;
  let latest: ExtractedHtmlArtifact | null = null;
  for (const [messageIndex, message] of messages.entries()) {
    if (message.role !== 'assistant' || !message.text) continue;
    const fences = message.text.matchAll(/```(?:html?|xhtml)[^\S\r\n]*(?:\r?\n)([\s\S]*?)```/gi);
    let foundFence = false;
    for (const [fenceIndex, match] of [...fences].entries()) {
      const html = match[1]?.trim();
      if (html && /(?:<!doctype\s+html|<html[\s>])/i.test(html)) {
        foundFence = true;
        latest = { html, identity: `${message.transcriptItemId || message.timestamp || messageIndex}:fence:${fenceIndex}` };
      }
    }
    if (foundFence) continue;
    const start = message.text.search(/(?:<!doctype\s+html|<html[\s>])/i);
    const end = message.text.toLowerCase().lastIndexOf('</html>');
    if (start >= 0 && end > start) {
      latest = {
        html: message.text.slice(start, end + '</html>'.length).trim(),
        identity: `${message.transcriptItemId || message.timestamp || messageIndex}:document`,
      };
    }
  }
  return latest;
}

export function withHtmlArtifacts(messages: ChatMessage[] | null): ChatMessage[] | null {
  if (!messages) return null;
  let changed = false;
  const next = [...messages];
  for (let start = 0; start < messages.length;) {
    if (messages[start].role !== 'assistant') {
      start += 1;
      continue;
    }
    let end = start + 1;
    while (end < messages.length && messages[end].role === 'assistant') end += 1;
    const turn = messages.slice(start, end);
    const artifact = [...turn].reverse().find(message => message.webArtifact?.widgets)?.webArtifact
      ?? latestHtmlArtifact(turn);
    if (artifact) {
      const target = end - 1;
      next[target] = { ...messages[target], webArtifact: artifact };
      changed = true;
    }
    start = end;
  }
  return changed ? next : messages;
}

export default function MessageHtmlArtifact({
  artifact,
  streaming = false,
}: {
  artifact: NonNullable<ChatMessage['webArtifact']>;
  streaming?: boolean;
}) {
  const runtime = useContext(WebArtifactContext);
  if (!runtime) return null;
  // Attached widgets render at their bound markers inside ChatGPT Markdown.
  if (artifact.widgets) return null;
  return <HtmlArtifactPreview html={artifact.html} owner={runtime.owner} identity={artifact.identity} onOpenUrl={runtime.onOpenUrl} streaming={streaming} />;
}
