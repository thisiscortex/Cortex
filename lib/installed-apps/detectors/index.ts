import type { Conversation } from '@/lib/types';
import type { EngineKind } from '@/lib/engines/types';
import { InstalledAppError } from '../errors';
import type { InstalledAppDetection } from '../types';
import { detectFileWrites, detectFromNormalizedTranscript } from './shared';

export interface ArtifactDetectorInput {
  conversation: Conversation;
  cwd: string;
}

export interface ArtifactDetector {
  supported: true;
  detect(input: ArtifactDetectorInput): InstalledAppDetection[];
  /** Absolute paths of every file (any extension) the agent wrote in the transcript. */
  writes(input: ArtifactDetectorInput): string[];
}

export interface UnsupportedArtifactDetector {
  supported: false;
  reason: string;
}

const normalized = (provider: EngineKind, writeTool?: RegExp, commandTool?: RegExp): ArtifactDetector => ({
  supported: true,
  detect: ({ conversation, cwd }) => detectFromNormalizedTranscript({ conversation, cwd, provider, writeTool, commandTool }),
  writes: ({ conversation, cwd }) => detectFileWrites({ conversation, cwd, provider, writeTool, commandTool }),
});

export const INSTALLED_APP_DETECTORS: Record<EngineKind, ArtifactDetector | UnsupportedArtifactDetector> = {
  claude: normalized('claude', /^(?:Write|Edit|MultiEdit|NotebookEdit)$/i, /^(?:Bash|Shell|exec_command)$/i),
  codex: normalized('codex', /^(?:apply_patch|write_file|edit_file)$/i, /^(?:exec|exec_command|shell|command_execution)$/i),
  meta: normalized('meta', /^(?:apply_patch|write_file|edit_file)$/i, /^(?:exec_command|shell|shell_command)$/i),
  antigravity: normalized('antigravity', /(?:WRITE|EDIT|PATCH)/i, /(?:COMMAND|SHELL|EXEC|TERMINAL)/i),
  local: normalized('local', /^(?:apply_patch|write_file|edit_file)$/i, /^(?:exec_command|shell|command_execution)$/i),
  grok: normalized('grok', /(?:write|edit|patch)/i, /(?:command|shell|exec|terminal)/i),
  kimi: normalized('kimi', /(?:write|edit|patch)/i, /(?:command|shell|exec|terminal)/i),
};

export function detectorFor(provider: EngineKind): ArtifactDetector {
  const detector = INSTALLED_APP_DETECTORS[provider];
  if (!detector.supported) {
    throw new InstalledAppError(detector.reason, 'installed_app_provider_unsupported', 409);
  }
  return detector;
}
