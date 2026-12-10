import type { ChatMessage } from '@/lib/types';
import { withLockedChatPin } from '@/lib/locked-chats-session';

/** The main view asks for the same widget-bearing transcript as the side chat. */
export const chatGptTranscriptUrl = (url: string) => /^\/api\/codex\/conversation\/[^/?]+$/.test(url) ? `${url}?inlineWidgets=1` : url;

/** Parts the send stream drops: they exist only in the canonical turn. */
const COMPONENTS = /<(?:AsyncVideo|AsyncImage|AsyncImageGroup|MapWidgetV2|MapWidgetV3|Cite|Entity|FileCite|LinkCard|Link|Rating|ProductCard|CortexGraph|CortexSources|CortexFiles|CortexInteractive|Chart)\b|\]\(<https?:/;

/** The send stream carries text; hydrate widgets and components from its canonical turn. */
export async function readChatGptInlineReply(id: string, prompt: string, signal: AbortSignal): Promise<ChatMessage | undefined> {
  try {
    const url = `/api/codex/conversation/${encodeURIComponent(id)}?inlineWidgets=1`;
    const readSignal = AbortSignal.any([signal, AbortSignal.timeout(8000)]);
    const response = await fetch(url, withLockedChatPin(url, { signal: readSignal }));
    if (!response.ok) return;
    const data = await response.json();
    if (!Array.isArray(data.messages)) return;
    const messages = data.messages as ChatMessage[];
    const user = [...messages].reverse().find(message => message.role === 'user');
    const assistant = messages.at(-1);
    if (!readSignal.aborted && user?.text?.trim() === prompt.trim() && assistant?.role === 'assistant' && (assistant.webArtifact?.widgets?.length || COMPONENTS.test(assistant.text))) return assistant;
  } catch { /* The delivered text remains usable if optional widget hydration fails. */ }
}

export function attachChatGptInlineReply(messages: ChatMessage[] | null, reply: ChatMessage): ChatMessage[] | null {
  if (!messages?.length) return messages;
  const last = messages.at(-1)!;
  // Components rewrite the streamed prose, so there is nothing to compare it with.
  if (COMPONENTS.test(reply.text) && last.role === 'assistant') return [...messages.slice(0, -1), { ...last, text: reply.text, webArtifact: reply.webArtifact }];
  const prose = reply.webArtifact?.widgets?.reduce((text, widget) => text.split(widget.marker).join(''), reply.text) ?? reply.text;
  if (last.role === 'user' && !prose.trim()) return [...messages, reply];
  const normalize = (text: string) => text.replace(/<AppBlock\b([^>]*)>[\s\S]*?<\/AppBlock\s*>/gi, (block, attributes: string) => {
    const id = /\bapp_block_id\s*=\s*(["'])(.*?)\1/i.exec(attributes)?.[2];
    return id && reply.webArtifact?.widgets?.some(widget => widget.blockId === id) ? '' : block;
  }).replace(/<box(?:\s+[^<>]*)?>\s*<\/box>/gi, '').replace(/\s+/g, ' ').trim();
  if (last.role !== 'assistant' || normalize(last.text) !== normalize(prose)) return messages;
  return [...messages.slice(0, -1), { ...last, text: reply.text, webArtifact: reply.webArtifact }];
}
