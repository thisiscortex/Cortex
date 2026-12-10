import type { ChatMessage } from '@/lib/types';
import { resolveFileTarget } from '@/lib/file-viewer/targets';

type Candidate = { index: number; raw: string; inline: boolean };

const MARKDOWN_LINK = /\]\(\s*(?:<([^>\n]+)>|([^\s)]+))\s*(?:["'][^\n]*["'])?\s*\)/g;
const INLINE_CODE = /`([^`\n]+\.html?)(?::\d+(?::\d+)?)?`/gi;
const ABSOLUTE_HTML = /(?:^|[\s(])((?:\/(?:Users|home|root|tmp|private|var|opt|Applications|Library|mnt|media|srv|Volumes|workspace)\/|[A-Za-z]:[\\/])[^\s`<>"']*?\.html?)(?=$|[\s),.;])/gi;

function messageRevision(message: ChatMessage | undefined): string {
  if (!message) return '';
  return String(message.transcriptItemId || message.timestamp
    || `${message.text.length}:${message.text.slice(0, 128)}:${message.text.slice(-128)}`);
}

/**
 * A worker-backed session first paints its newest page, then prepends older
 * history. The latest assistant row does not change during that backfill, so a
 * latest-only key leaves Mini App HTML links in older turns undiscovered.
 */
export function miniAppSessionTranscriptRevision(messages: readonly ChatMessage[] | null | undefined): string {
  if (!messages?.length) return '0::';
  return `${messages.length}:${messageRevision(messages[0])}:${messageRevision(messages[messages.length - 1])}`;
}

function candidates(text: string): Candidate[] {
  const found: Candidate[] = [];
  for (const match of text.matchAll(MARKDOWN_LINK)) {
    const raw = match[1] || match[2] || '';
    if (/\.html?(?:$|[?#])/i.test(raw)) found.push({ index: match.index ?? 0, raw, inline: false });
  }
  for (const match of text.matchAll(INLINE_CODE)) {
    found.push({ index: match.index ?? 0, raw: match[1], inline: true });
  }
  for (const match of text.matchAll(ABSOLUTE_HTML)) {
    found.push({ index: match.index ?? 0, raw: match[1], inline: true });
  }
  return found.sort((left, right) => right.index - left.index);
}

/**
 * Presentation-only discovery for the compact session bar. The server still
 * rereads provider provenance and the file before returning an inspection, so
 * transcript text can nominate a candidate but can never authorize it.
 */
export function latestSessionMiniAppHtml(
  messages: readonly ChatMessage[] | null | undefined,
  cwd?: string,
): string | null {
  return sessionMiniAppHtmlCandidates(messages, cwd)[0] ?? null;
}

/**
 * Preserve older valid entry candidates when a later assistant turn mentions
 * only a project-relative secondary document. Inspection remains the authority:
 * the compact bar tries these candidates newest-first and keeps the first one
 * whose provider provenance and on-disk source still validate.
 */
export function sessionMiniAppHtmlCandidates(
  messages: readonly ChatMessage[] | null | undefined,
  cwd?: string,
): string[] {
  if (!messages?.length || !cwd) return [];
  const paths: string[] = [];
  const seen = new Set<string>();
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.role !== 'assistant' || !message.text) continue;
    for (const candidate of candidates(message.text)) {
      const clean = candidate.raw.replace(/[?#].*$/, '');
      const target = resolveFileTarget(clean, cwd, { inline: candidate.inline, projectRoot: cwd });
      if (target && /\.html?$/i.test(target.path) && !seen.has(target.path)) {
        seen.add(target.path);
        paths.push(target.path);
      }
    }
  }
  return paths;
}
