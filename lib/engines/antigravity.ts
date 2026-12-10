import {
  cwdForAntigravityProject,
  getAntigravitySessionFilePath,
  listAntigravityProjects,
  readAntigravitySession,
} from '@/lib/antigravity-store';
import { runAgyTurn } from '@/lib/antigravity-cli-runner';
import type { Project } from '@/lib/types';
import type { Engine, RunTurnInput, RunTurnResult } from './types';
import fs from 'node:fs';
import path from 'node:path';
import { ANTIGRAVITY_CLI_BRAIN_DIR, ANTIGRAVITY_CLI_CONVERSATIONS_DIR, ANTIGRAVITY_CLI_DIR } from '@/lib/paths';

export const antigravityEngine: Engine = {
  kind: 'antigravity',
  getProjectDirectory: cwdForAntigravityProject,
  listProjects(): Project[] {
    return listAntigravityProjects();
  },
  readSession: readAntigravitySession,
  getSessionFilePath: getAntigravitySessionFilePath,
  getSessionArtifactPaths(_slug: string, sessionId: string): string[] {
    const candidates = [
      path.join(ANTIGRAVITY_CLI_CONVERSATIONS_DIR, `${sessionId}.db`),
      path.join(ANTIGRAVITY_CLI_CONVERSATIONS_DIR, `${sessionId}.db-wal`),
      path.join(ANTIGRAVITY_CLI_CONVERSATIONS_DIR, `${sessionId}.db-shm`),
      path.join(ANTIGRAVITY_CLI_BRAIN_DIR, sessionId),
    ];
    return candidates.filter((candidate) => fs.existsSync(candidate));
  },
  assertSessionLockable(_slug: string, sessionId: string): void {
    if (fs.existsSync(path.join(ANTIGRAVITY_CLI_DIR, 'presence', `${sessionId}.lock`))) throw Object.assign(new Error('Antigravity still owns this conversation. Close it before locking.'), { status: 409, code: 'chat_lock_external_writer' });
  },
  runTurn(input: RunTurnInput): Promise<RunTurnResult> {
    return runAgyTurn(input);
  },
};
