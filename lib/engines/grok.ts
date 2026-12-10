import {
  deleteGrokSession,
  cwdForGrokProject,
  cwdForGrokSession,
  getGrokSessionFilePath,
  listGrokProjects,
  readGrokSession,
} from '@/lib/grok-store';
import { compactGrokAcpTurn } from '@/lib/grok-acp-runner';
import { ensureGrokReady } from '@/lib/grok-cli-auth';
import { findGrokBin } from '@/lib/paths';
import { runGrokTurn } from '@/lib/grok-cli-runner';
import type { CompactContextInput, Engine, RunTurnInput, RunTurnResult } from './types';
import path from 'node:path';
import fs from 'node:fs';
import { GROK_CLI_HOME } from '@/lib/paths';

export const grokEngine: Engine = {
  kind: 'grok',
  listProjects: listGrokProjects,
  getProjectDirectory: cwdForGrokProject,
  readSession: readGrokSession,
  runTurn(input: RunTurnInput): Promise<RunTurnResult> {
    return runGrokTurn(input);
  },
  async compactContext(input: CompactContextInput) {
    await ensureGrokReady();
    const cwd = cwdForGrokSession(input.sessionId);
    if (!cwd) throw Object.assign(new Error('Grok session working directory was not found.'), { status: 404 });
    const result = await compactGrokAcpTurn({
      binPath: findGrokBin(),
      cwd,
      sessionId: input.sessionId,
      focus: input.focus,
      signal: input.signal,
    });
    return { sessionId: result.sessionId };
  },
  getSessionFilePath: getGrokSessionFilePath,
  getSessionArtifactPaths(slug: string, sessionId: string): string[] {
    const file = getGrokSessionFilePath(slug, sessionId);
    return file ? [path.dirname(file)] : [];
  },
  assertSessionLockable(_slug: string, sessionId: string): void {
    try {
      const active = fs.readFileSync(path.join(GROK_CLI_HOME, 'active_sessions.json'), 'utf8');
      if (active.includes(sessionId)) throw Object.assign(new Error('Grok still owns this conversation. Close it before locking.'), { status: 409, code: 'chat_lock_external_writer' });
    } catch (error) { if ((error as { code?: string }).code === 'chat_lock_external_writer') throw error; }
  },
  deleteSession: deleteGrokSession,
};
