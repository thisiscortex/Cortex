import { runClaudePrompt, runCodexPrompt } from '../knowledge-graph/extractor';
import { MEMORY_KINDS, type MemoryCandidate, type MemoryKind, type MemoryScope } from './types';
import type { EngineKind } from '../engines/types';
import type { Conversation } from '../types';

/**
 * Turns a slice of transcript into candidate beliefs.
 *
 * Everything here is deliberately conservative. Memory that is wrong is worse
 * than memory that is missing: a false belief gets injected into every future
 * turn and quietly steers the agent, whereas a missing one just means it asks.
 * So the prompt's hard rules are all exclusions, and any parse failure yields
 * an empty list rather than a guess.
 */

const EXTRACT_TIMEOUT_MS = 45_000;
const MAX_CANDIDATES = 5;
const MAX_TRANSCRIPT_CHARS = 6000;

export const MEMORY_SYSTEM_PROMPT = [
  'You extract durable long-term memory from a slice of an AI coding-assistant transcript.',
  'Return ONLY compact JSON: {"memories":[{"scope","subject","kind","claim","why","importance","confidence","volatility"}]}.',
  '',
  `"kind" is one of: ${MEMORY_KINDS.join(', ')}.`,
  '"scope" is "global" for facts about the user themselves (how they like to work, their role, standing rules that follow them everywhere), or "project" for anything tied to this codebase.',
  '"subject" is a short dotted topic key used to detect later contradictions, e.g. "tooling.package-manager", "git.branching", "deploy.target". Always write it in English, whatever language the transcript is in — it is an internal key, and the same topic must collide when it is raised again in another language. Reuse an obvious key rather than inventing a unique one.',
  '"claim" is ONE sentence stating the belief. "why" is the reason it was decided, when the transcript gives one.',
  'Write "claim" and "why" in the language the user themselves used, preserving their wording where you can. These are quoted back into later prompts and shown to the user; translating them reads wrong and retrieves worse.',
  '',
  'Judge intent from meaning, never from trigger phrases. The transcript may be in any language, and may mix languages within one message. A standing rule is a standing rule whether it is worded "from now on", "désormais", "これから", or merely implied.',
  '"importance" 0-1: how much this matters in future sessions. "confidence" 0-1: how sure you are this is what was meant. "volatility" 0-1: how likely it goes out of date on its own (a stated preference is near 0; a port number, a version, a running service is high).',
  '',
  'DO NOT record:',
  '- anything derivable by reading the code, the file tree, or git history',
  '- what the assistant did this turn, or the current task status',
  '- transient state (a test that just failed, a file just edited)',
  '- restatements of general programming knowledge',
  '',
  `Record at most ${MAX_CANDIDATES} items. Prefer zero over speculation: an empty array is a correct answer for most turns.`,
  'No prose outside the JSON.',
].join('\n');

export interface ExtractMemoryParams {
  providerKind: EngineKind;
  conversation: Conversation;
  /** How many trailing messages to consider — the debounce window's worth. */
  messageWindow?: number;
}

/**
 * Run extraction on the session's own provider CLI at its cheapest tier.
 * Resolves to an empty array on any failure — memory is an enhancement and must
 * never surface an error into the chat.
 */
export async function extractMemoryCandidates(params: ExtractMemoryParams): Promise<MemoryCandidate[]> {
  const transcript = recentTranscript(params.conversation, params.messageWindow ?? 12);
  if (!transcript) return [];

  const prompt = `Transcript slice:\n\n${transcript}`;
  try {
    // Local-provider sessions run through `codex app-server` under the hood
    // (lib/engines/local.ts), so they extract with the Codex CLI too.
    const text = params.providerKind === 'claude'
      ? await runClaudePrompt(MEMORY_SYSTEM_PROMPT, prompt, EXTRACT_TIMEOUT_MS)
      : await runCodexPrompt(MEMORY_SYSTEM_PROMPT, prompt, EXTRACT_TIMEOUT_MS);
    return text ? parseMemoryJson(text) : [];
  } catch {
    return [];
  }
}

/** The trailing slice of a conversation, roles labelled and length-bounded. */
export function recentTranscript(conversation: Conversation, messageWindow: number): string {
  const messages = (conversation?.messages || []).filter((message) => message.text?.trim());
  if (!messages.length) return '';
  const text = messages
    .slice(-messageWindow)
    .map((message) => `${message.role === 'user' ? 'User' : 'Assistant'}: ${message.text.trim()}`)
    .join('\n\n');
  // Keep the END of the window: the most recent exchange is the one the
  // debounce fired for, and it is where a fresh decision will be.
  return text.length > MAX_TRANSCRIPT_CHARS ? text.slice(-MAX_TRANSCRIPT_CHARS) : text;
}

/** Tolerantly pull the memories array out of a model reply. */
export function parseMemoryJson(text: string): MemoryCandidate[] {
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) return [];
  let parsed: any;
  try {
    parsed = JSON.parse(match[0]);
  } catch {
    return [];
  }
  const raw = Array.isArray(parsed?.memories) ? parsed.memories : Array.isArray(parsed) ? parsed : [];
  const out: MemoryCandidate[] = [];
  const seen = new Set<string>();

  for (const item of raw) {
    const claim = typeof item?.claim === 'string' ? item.claim.trim() : '';
    const subject = typeof item?.subject === 'string' ? item.subject.trim() : '';
    const kind = normalizeKind(item?.kind);
    if (!claim || !subject || !kind) continue;
    if (claim.length < 8 || claim.length > 400) continue;

    const key = `${subject.toLowerCase()}|${claim.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);

    out.push({
      scope: item?.scope === 'global' ? 'global' : ('project' as MemoryScope),
      subject,
      kind,
      claim,
      why: typeof item?.why === 'string' && item.why.trim() ? item.why.trim().slice(0, 400) : undefined,
      importance: unit(item?.importance, 0.5),
      confidence: unit(item?.confidence, 0.5),
      volatility: unit(item?.volatility, kind === 'fact' || kind === 'reference' ? 0.4 : 0.05),
    });
    if (out.length >= MAX_CANDIDATES) break;
  }
  return out;
}

function normalizeKind(value: unknown): MemoryKind | null {
  if (typeof value !== 'string') return null;
  const clean = value.trim().toLowerCase();
  return (MEMORY_KINDS as readonly string[]).includes(clean) ? (clean as MemoryKind) : null;
}

function unit(value: unknown, fallback: number): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(1, Math.max(0, parsed));
}
