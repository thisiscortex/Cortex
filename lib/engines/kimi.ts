import {
  deleteKimiSession,
  cwdForKimiSession,
  cwdForKimiProject,
  getKimiSessionFilePath,
  listKimiProjects,
  readKimiSession,
} from '@/lib/kimi-store';
import { compactKimiAcpTurn } from '@/lib/kimi-acp-runner';
import { ensureKimiReady } from '@/lib/kimi-cli-auth';
import { findKimiBin } from '@/lib/paths';
import { runKimiTurn } from '@/lib/kimi-cli-runner';
import type { CompactContextInput, Engine, RunTurnInput, RunTurnResult } from './types';
import path from 'node:path';

export const kimiEngine: Engine = {
  kind: 'kimi',
  listProjects: listKimiProjects,
  getProjectDirectory: cwdForKimiProject,
  readSession: readKimiSession,
  runTurn(input: RunTurnInput): Promise<RunTurnResult> {
    return runKimiTurn(input);
  },
  async compactContext(input: CompactContextInput) {
    await ensureKimiReady();
    const cwd = cwdForKimiSession(input.sessionId);
    if (!cwd) throw Object.assign(new Error('Kimi session working directory was not found.'), { status: 404 });
    const result = await compactKimiAcpTurn({
      binPath: findKimiBin(),
      cwd,
      sessionId: input.sessionId,
      focus: input.focus,
      signal: input.signal,
    });
    return { sessionId: result.sessionId };
  },
  getSessionFilePath: getKimiSessionFilePath,
  getSessionArtifactPaths(slug: string, sessionId: string): string[] {
    const file = getKimiSessionFilePath(slug, sessionId);
    return file ? [path.dirname(file)] : [];
  },
  deleteSession: deleteKimiSession,
};
