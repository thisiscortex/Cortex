import type { ChatMessage } from '../types';
import { parseVisualizeDirective } from '../visualize/parse';
import { MAX_WEB_ARTIFACT_BYTES } from './registry';

type RecordValue = Record<string, unknown>;
const record = (value: unknown): RecordValue | null => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as RecordValue : null;

/** Project attached remote widget bytes; its path never grants local-file access. */
export function chatGptInlineWidgets(content: unknown, metadata: unknown, messageId: string): { text: string; artifact: NonNullable<ChatMessage['webArtifact']> } | undefined {
  const parts = record(content)?.parts;
  const references = record(metadata)?.content_references;
  if (!Array.isArray(parts) || !Array.isArray(references) || !messageId || messageId.length > 512) return;
  const text = parts.filter((part): part is string => typeof part === 'string').join('');
  if (text.length > 3 * 1024 * 1024) return;
  const widgets: { html: string; identity: string; title: string; marker: string; blockId?: string }[] = [];
  const seen = new Map<string, string>();
  let bytes = 0;
  for (const [index, raw] of references.slice(0, 64).entries()) {
    const reference = record(raw);
    const data = record(reference?.data);
    if (reference?.type !== 'client_defined_widget' || data?.widget_type !== 'app_block'
      || data.bundle_version !== 1 || data.variant !== 'inline' || data.language !== 'html'
      || data.entrypoint !== 'index.html' || typeof data.content !== 'string') continue;
    const fragment = data.content;
    if (!fragment.trim() || fragment.includes('\0') || Buffer.byteLength(fragment) > MAX_WEB_ARTIFACT_BYTES - 256) continue;
    const metadataBlockId = typeof data.app_block_id === 'string' ? data.app_block_id : undefined;
    let source = typeof reference.matched_text === 'string' ? reference.matched_text : '';
    let blockId: string | undefined;
    const directive = parseVisualizeDirective(source);
    if (!(source && text.includes(source) && directive?.value && directive.value.path === data.path)) {
      // New ChatGPT replies use AppBlock tags while matched_text describes a
      // different source-code view. Bind both the ID and bytes to the metadata.
      const block = metadataBlockId && [...text.matchAll(/<AppBlock\b([^>]*)>([\s\S]*?)<\/AppBlock\s*>/gi)].find(match =>
        /\bapp_block_id\s*=\s*(["'])(.*?)\1/i.exec(match[1])?.[2] === metadataBlockId
        && /\bvariant\s*=\s*(["'])inline\1/i.test(match[1]) && match[2].trim() === fragment.trim());
      if (!block) continue;
      source = block[0];
      blockId = metadataBlockId;
    }
    if (seen.has(source)) continue;
    const html = /^\s*(?:<!doctype\s+html|<html[\s>])/i.test(fragment) ? fragment
      : '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;padding:0}</style></head><body>' + fragment + '</body></html>';
    const size = Buffer.byteLength(html);
    if (widgets.length >= 16 || bytes + size > 2 * 1024 * 1024) break;
    bytes += size;
    const marker = `\uE200chatgpt-widget:${messageId}:${index}\uE201`;
    seen.set(source, marker);
    widgets.push({
      html, marker, ...(blockId ? { blockId } : {}),
      identity: `${messageId}:widget:${index}`,
      title: typeof data.title === 'string' ? data.title.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 120) : '',
    });
  }
  let displayedText = text;
  for (const [source, marker] of seen) displayedText = displayedText.split(source).join(marker);
  const markers = new Set(seen.values());
  displayedText = displayedText.replace(/\uE200.*?\uE201/gs, match => markers.has(match) ? match : '');
  for (const widget of widgets) {
    const at = displayedText.indexOf(widget.marker);
    const before = displayedText.slice(0, at);
    const after = displayedText.slice(at + widget.marker.length);
    // ChatGPT sometimes wraps only the visualization in display-only <box> tags.
    if (/<box(?:\s+[^<>]*)?>\s*$/i.test(before) && /^\s*<\/box>/i.test(after)) {
      displayedText = before.replace(/<box(?:\s+[^<>]*)?>\s*$/i, '') + widget.marker + after.replace(/^\s*<\/box>/i, '');
    }
  }
  return widgets.length ? {
    text: displayedText,
    artifact: { identity: messageId, widgets },
  } : undefined;
}
