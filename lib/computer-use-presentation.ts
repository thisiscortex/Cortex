export const COMPUTER_USE_ACTIONS = [
  'capture',
  'click',
  'type',
  'key',
  'scroll',
  'drag',
  'wait',
  'list_apps',
  'list_windows',
  'status',
  'doctor',
] as const;

export type ComputerUseAction = (typeof COMPUTER_USE_ACTIONS)[number];
export type ComputerUseMode = 'vision' | 'som' | 'ax';
export type ComputerUsePhase = 'running' | 'completed' | 'failed';
export type ComputerUseVerdict = 'done' | 'verify_fresh_state' | 'escalate';

export interface ComputerUsePreviewRef {
  id: string;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  byteLength: number;
  createdAt: number;
  expiresAt: number;
}

export interface ComputerUseDiagnosticRef {
  incidentId: string;
  operationId: string;
}

export interface ComputerUsePresentation {
  action: ComputerUseAction;
  mode?: ComputerUseMode;
  phase: ComputerUsePhase;
  verdict?: ComputerUseVerdict;
  code?: string;
  preview?: ComputerUsePreviewRef;
  diagnostic?: ComputerUseDiagnosticRef;
}

interface ComputerUseToolLike {
  computerUse?: ComputerUsePresentation;
}

interface ComputerUseMessageLike {
  toolUses?: readonly ComputerUseToolLike[];
}

export interface ComputerUsePresentationSelection {
  current: ComputerUsePresentation;
  preview?: ComputerUsePreviewRef;
  previewMode?: ComputerUseMode;
  previewDiagnostic?: ComputerUseDiagnosticRef;
  verificationCapture: boolean;
}

const ACTION_SET = new Set<string>(COMPUTER_USE_ACTIONS);
const MODE_SET = new Set<string>(['vision', 'som', 'ax']);
const VERDICT_SET = new Set<string>(['done', 'verify_fresh_state', 'escalate']);
const MAX_ARGUMENT_JSON_CHARS = 64 * 1024;

function record(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function inputRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'string') return record(value);
  if (!value || value.length > MAX_ARGUMENT_JSON_CHARS) return null;
  try {
    return record(JSON.parse(value));
  } catch {
    return null;
  }
}

export function computerUseInput(value: unknown): { action: ComputerUseAction; mode?: ComputerUseMode } | null {
  const parsed = inputRecord(value);
  if (!parsed || typeof parsed.action !== 'string' || !ACTION_SET.has(parsed.action)) return null;
  const action = parsed.action as ComputerUseAction;
  const mode = typeof parsed.mode === 'string' && MODE_SET.has(parsed.mode)
    ? parsed.mode as ComputerUseMode
    : undefined;
  return { action, ...(mode ? { mode } : {}) };
}

export function computerUseVerdict(value: unknown): ComputerUseVerdict | undefined {
  return typeof value === 'string' && VERDICT_SET.has(value)
    ? value as ComputerUseVerdict
    : undefined;
}

export function boundedComputerUseCode(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length < 1 || value.length > 128) return undefined;
  return /^[a-z0-9][a-z0-9_-]*$/i.test(value) ? value : undefined;
}

export function runningComputerUsePresentation(input: unknown): ComputerUsePresentation | null {
  const parsed = computerUseInput(input);
  return parsed ? { ...parsed, phase: 'running' } : null;
}

export function isCodexComputerUseIdentity(server: unknown, tool: unknown): boolean {
  return server === 'computer_control' && tool === 'computer_use';
}

export function isClaudeComputerUseTool(name: unknown): boolean {
  return name === 'computer_use' || name === 'mcp__computer_control__computer_use';
}

export function selectComputerUsePresentation(
  messages: readonly ComputerUseMessageLike[],
): ComputerUsePresentationSelection | null {
  const presentations = messages.flatMap((message) => (
    message.toolUses?.flatMap((tool) => tool.computerUse ? [tool.computerUse] : []) ?? []
  ));
  if (!presentations.length) return null;

  const currentIndex = presentations.length - 1;
  const current = presentations[currentIndex];
  let preview: ComputerUsePreviewRef | undefined;
  let previewMode: ComputerUseMode | undefined;
  let previewDiagnostic: ComputerUseDiagnosticRef | undefined;
  let priorUnverifiedMutation = -1;
  let priorVerifiedCapture = -1;

  for (let index = 0; index < presentations.length; index += 1) {
    const presentation = presentations[index];
    if (presentation.preview) {
      preview = presentation.preview;
      previewMode = presentation.mode;
      previewDiagnostic = presentation.diagnostic;
    }
    if (
      index < currentIndex
      && (presentation.verdict === 'verify_fresh_state' || presentation.verdict === 'escalate')
    ) priorUnverifiedMutation = index;
    if (
      index < currentIndex
      && presentation.action === 'capture'
      && presentation.phase === 'completed'
      && presentation.verdict === 'done'
    ) {
      priorVerifiedCapture = index;
    }
  }

  return {
    current,
    ...(preview ? { preview } : {}),
    ...(previewMode ? { previewMode } : {}),
    ...(previewDiagnostic ? { previewDiagnostic } : {}),
    verificationCapture: current.action === 'capture'
      && priorUnverifiedMutation >= 0
      && priorUnverifiedMutation > priorVerifiedCapture,
  };
}
