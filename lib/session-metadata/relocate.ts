import fs from 'node:fs';
import path from 'node:path';
import type { EngineKind } from '@/lib/engines/types';
import { PROJECTS_DIR } from '@/lib/paths';
import { cwdToSlug, invalidateProjectsCache } from '@/lib/sessions';
import { hasActiveTurnForSessions } from '@/lib/turn-control-registry';
import { sessionCwdKey } from './path';
import { transcriptSessionCwd } from './transcript';

export interface SessionRelocation {
  readonly sessionId: string;
  /** Recorded directory that no longer exists. */
  readonly from: string;
  /** Existing directory found by identity. */
  readonly to: string;
  readonly projectsDir?: string;
}

function regularFile(file: string): boolean {
  try { const stat = fs.lstatSync(file); return stat.isFile() && !stat.isSymbolicLink(); } catch { return false; }
}

/**
 * Claude stores a project's sessions under the slug of its cwd and only resumes
 * from that folder. When the project moved, follow it: rename the whole project
 * folder when nothing else is live there, otherwise move this one session.
 */
function relocateClaudeSession(input: SessionRelocation): void {
  const projectsDir = input.projectsDir || PROJECTS_DIR;
  let target: string;
  try { target = fs.realpathSync(input.to); } catch { return; }
  const fromSlug = cwdToSlug(input.from);
  const toSlug = cwdToSlug(target);
  if (fromSlug === toSlug) return;
  const oldDir = path.join(projectsDir, fromSlug);
  const newDir = path.join(projectsDir, toSlug);
  const transcript = path.join(oldDir, `${input.sessionId}.jsonl`);
  if (!regularFile(transcript) || fs.existsSync(path.join(newDir, `${input.sessionId}.jsonl`))) return;

  if (!fs.existsSync(newDir)) {
    const others = fs.readdirSync(oldDir).filter((name) => name.endsWith('.jsonl') && name !== `${input.sessionId}.jsonl`);
    const fromKey = sessionCwdKey(input.from);
    // A shared slug can hold another directory's sessions; those must not move.
    const sameProject = others.every((name) => {
      const cwd = transcriptSessionCwd(path.join(oldDir, name));
      return !cwd || sessionCwdKey(cwd) === fromKey;
    });
    const live = hasActiveTurnForSessions('claude', new Set(others.map((name) => name.slice(0, -'.jsonl'.length))));
    if (sameProject && !live) {
      try { fs.renameSync(oldDir, newDir); return; } catch { /* Fall back to this session only. */ }
    }
  }
  fs.mkdirSync(newDir, { recursive: true });
  fs.renameSync(transcript, path.join(newDir, `${input.sessionId}.jsonl`));
  const sidecar = path.join(oldDir, input.sessionId);
  try {
    if (fs.lstatSync(sidecar).isDirectory() && !fs.existsSync(path.join(newDir, input.sessionId))) {
      fs.renameSync(sidecar, path.join(newDir, input.sessionId));
    }
  } catch { /* No subagent/tool-result sidecar folder. */ }
}

/** Providers whose session store is keyed by cwd need their files to follow a moved project. */
const PROVIDER_RELOCATION: Record<EngineKind, ((input: SessionRelocation) => void) | null> = {
  claude: relocateClaudeSession,
  codex: null,
  meta: null,
  local: null,
  antigravity: null,
  grok: null,
  kimi: null,
};

/** Best effort: a failed move leaves the provider files untouched and the turn reports its own error. */
export function relocateProviderSession(provider: EngineKind, input: SessionRelocation): void {
  const relocate = PROVIDER_RELOCATION[provider];
  if (!relocate) return;
  try {
    relocate(input);
    invalidateProjectsCache();
  } catch {
    console.warn(`[session-metadata] Could not move ${provider} session files to the relocated project.`);
  }
}
