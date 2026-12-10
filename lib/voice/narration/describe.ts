export type VoiceToolCategory = 'read' | 'search' | 'edit' | 'execute' | 'web' | 'delegate' | 'other';

export interface VoiceToolEvent {
  name: string;
  input?: unknown;
}

function categoryFor(name: string): VoiceToolCategory {
  const value = name.toLowerCase();
  if (/(read|view|open_file|cat)/.test(value)) return 'read';
  if (/(grep|search|find|glob|rg)/.test(value)) return 'search';
  if (/(edit|write|patch|create_file|replace)/.test(value)) return 'edit';
  if (/(bash|shell|exec|command|terminal|test|build)/.test(value)) return 'execute';
  if (/(browser|web|navigate|fetch)/.test(value)) return 'web';
  if (/(delegate|agent|subtask)/.test(value)) return 'delegate';
  return 'other';
}

function inputRecord(input: unknown): Record<string, unknown> {
  return input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {};
}

export function safePhrase(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const clean = value.trim().replace(/\s+/g, ' ');
  if (!clean || clean.length > 40 || /(?:\/|\\|--|https?:|#)/i.test(clean)) return null;
  return /^[\p{L}\p{N} ._-]+$/u.test(clean) ? clean : null;
}

function safeFileStem(input: Record<string, unknown>): string | null {
  const raw = input.path ?? input.file ?? input.filePath ?? input.file_path;
  if (typeof raw !== 'string') return null;
  const base = raw.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '') || '';
  return safePhrase(base);
}

const SPOKEN_EXECUTABLES = new Set([
  'bun', 'npm', 'npx', 'node', 'pnpm', 'yarn',
  'git', 'tsc', 'pytest', 'python', 'python3',
  'cargo', 'go', 'make', 'cmake', 'gradle', 'mvn',
]);

function safeCommand(input: Record<string, unknown>): string | null {
  const raw = input.command ?? input.cmd;
  if (typeof raw !== 'string') return null;
  const executable = raw.trim().split(/\s+/).filter(Boolean)[0]?.toLowerCase() || '';
  return SPOKEN_EXECUTABLES.has(executable) ? executable : null;
}

function english(category: VoiceToolCategory, detail: string | null): string {
  const verbs: Record<VoiceToolCategory, string> = {
    read: 'reading', search: 'searching the code', edit: 'editing', execute: 'running', web: 'checking the web', delegate: 'delegating work', other: 'working',
  };
  return detail && (category === 'edit' || category === 'execute') ? `${verbs[category]} ${detail}` : verbs[category];
}

/** Maps a raw tool event to a compact phrase that is safe to synthesize. */
export function describeTool(event: VoiceToolEvent, language: string): { category: VoiceToolCategory; text: string } {
  const category = categoryFor(event.name);
  const input = inputRecord(event.input);
  const detail = category === 'edit' ? safeFileStem(input) : category === 'execute' ? safeCommand(input) : null;
  if (/tool_?search|discover_tools|find_tools|search_tools/i.test(event.name)) {
    return { category: 'search', text: 'finding a tool' };
  }
  return { category, text: english(category, detail) };
}

export function describeCategory(category: VoiceToolCategory, count: number, language: string): string {
  if (count > 8) return 'working through several files';
  if (count <= 1) return describeTool({ name: category }, language).text;
  const labels: Record<VoiceToolCategory, string> = {
    read: 'reading files', search: 'searching the code', edit: 'editing files', execute: 'running checks', web: 'checking the web', delegate: 'coordinating work', other: 'working through the task',
  };
  return `${labels[category]} (${count})`;
}
