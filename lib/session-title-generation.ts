/**
 * Generated session titles, the way the Codex and Claude desktop apps name a
 * new chat from its first message.
 *
 * Provider modules supply the model call (`lib/engines/codex-thread-title.ts`,
 * `lib/engines/claude-session-title.ts`); this module owns the prompt, the
 * reply's shape, and the job lifecycle `/api/session/new` drives: generation
 * starts with the first turn, and the name is applied only after that turn
 * ends, because renaming mid-turn races the provider's own transcript writer.
 * Every failure is silent: the provider's derived title stays the fallback.
 */

export const TITLE_MAX_CHARS = 36;
const TITLE_STORED_MAX_CHARS = 60;
const PROMPT_MAX_CHARS = 2_000;

/** Structured-output schema both providers are asked to fill. */
export const TITLE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    title: { type: 'string', minLength: 1, maxLength: TITLE_STORED_MAX_CHARS },
    description: { type: 'string' },
  },
  required: ['title', 'description'],
} as const;

/** Codex's title prompt (desktop app, `thread_title` feature), with the tool rules dropped: the side call has no tools. */
export function buildSessionTitlePrompt(userText: string, maxChars = TITLE_MAX_CHARS): string {
  return [
    'You are a helpful assistant. You will be presented with a user prompt, and your job is to provide a short title for a task that will be created from that prompt.',
    'The tasks typically have to do with coding-related tasks, for example requests for bug fixes or questions about a codebase. The title you generate will be shown in the UI to represent the prompt.',
    `Generate a concise UI title (up to ${maxChars} characters) for this task.`,
    'Fill the structured title field with plain text.',
    'Fill the structured description field with a compact, search-oriented summary (up to 100 characters).',
    'Do not include quotes, markdown, formatting characters, or trailing punctuation in either value.',
    'If the task includes a ticket reference (e.g. ABC-123), include it verbatim.',
    '',
    'How to write a good title:',
    'Generate a single-line title that captures the question or core change requested. The title should be easy to scan and useful in changelogs or review queues.',
    '- Use an imperative verb first: "Add", "Fix", "Update", "Refactor", "Remove", "Locate", "Find", etc.',
    `- Keep it under ${maxChars} characters and under 5 words where possible.`,
    "- If the user's prompt is already a short clear title, reuse it verbatim.",
    '- Capitalize only the first word (unless locale requires otherwise).',
    "- Write the title in the user's locale.",
    '- Do not use punctuation at the end.',
    '- Output the title as plain text with no surrounding quotes or backticks.',
    '- Use precise, non-redundant language.',
    "- Translate fixed phrases into the user's locale, but leave code terms in English unless a widely adopted translation exists.",
    '- If the user provides a title explicitly, reuse it (translated if needed) and skip generation logic.',
    '- Make it clear when the user is requesting changes (use verbs like "Fix", "Add", etc) vs asking a question (use verbs like "Find", "Locate", "Count").',
    "- Do NOT respond to the user, answer questions, or attempt to solve the problem; just write a title that can represent the user's query. Make 0 tool calls.",
    '',
    'Examples:',
    '- User: "Can we add dark-mode support to the settings page?" -> Add dark-mode support',
    '- User: "Fehlerbehebung: Beim Anmelden erscheint 500." (de-DE) -> Login-Fehler 500 beheben',
    '- User: "How do I fix our login bug?" -> Troubleshoot login bug',
    '- User: "Where in the codebase is foo_bar created" -> Locate foo_bar',
    '- User: "what\'s 2+2" -> Calculate 2+2',
    '',
    'User prompt:',
    userText,
  ].join('\n');
}

/** The first message as the title prompt sees it; empty when there is nothing to name. */
export function titlePromptText(userText: string): string {
  return userText.trim().slice(0, PROMPT_MAX_CHARS);
}

/** Normalize a model title to one plain line, or null when nothing usable is left. */
export function normalizeGeneratedTitle(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const line = raw
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^["'`“”‘’]+|["'`“”‘’]+$/g, '')
    .replace(/[.。!！?？:;,]+$/u, '')
    .trim();
  if (!line) return null;
  const chars = Array.from(line);
  return chars.length > TITLE_STORED_MAX_CHARS ? chars.slice(0, TITLE_STORED_MAX_CHARS).join('').trimEnd() : line;
}

export function parseGeneratedTitleReply(reply: string): string | null {
  try {
    return normalizeGeneratedTitle(JSON.parse(reply)?.title);
  } catch {
    return null;
  }
}

export interface SessionTitleJob {
  /**
   * Apply the generated name once the first turn has ended. Resolves to the
   * name now shown for the session (the generated one, or a name given during
   * the turn), or null when it keeps its derived title. Never throws.
   */
  apply(target: { slug: string; sessionId: string }): Promise<string | null>;
  cancel(): void;
}

export interface SessionTitleJobProvider {
  /** Log prefix, e.g. `codex-thread-title`. */
  readonly label: string;
  generate(userText: string, signal: AbortSignal): Promise<string | null>;
  /** The session's explicit name, if it already has one (a rename during the turn wins). */
  existingTitle(target: { slug: string; sessionId: string }): string | null;
  rename(slug: string, sessionId: string, name: string): Promise<void>;
}

/** Start generating a new chat's title now; `apply` names the session after its first turn. */
export function startSessionTitleJob(userText: string, provider: SessionTitleJobProvider): SessionTitleJob {
  const controller = new AbortController();
  const pending = provider.generate(userText, controller.signal).catch(() => null);
  return {
    async apply(target) {
      try {
        const title = await pending;
        if (!title || controller.signal.aborted) return null;
        const existing = provider.existingTitle(target);
        if (existing) return existing;
        await provider.rename(target.slug, target.sessionId, title);
        return title;
      } catch (error) {
        console.warn(`[${provider.label}] could not name the session`, {
          sessionId: target.sessionId,
          error: error instanceof Error ? error.message : String(error),
        });
        return null;
      }
    },
    cancel() {
      controller.abort();
    },
  };
}
