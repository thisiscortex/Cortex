import fs from 'fs';
import path from 'path';
import type { Engine } from './engines/types';
import type { Project } from './types';

export class ProjectSessionsError extends Error {
  constructor(message: string, public readonly status = 400) {
    super(message);
    this.name = 'ProjectSessionsError';
  }
}

export interface ProjectSessionDeletion {
  deleted: string[];
  failed: { sessionId: string; error: string }[];
}

/**
 * Delete a folder by deleting every conversation inside it, one at a time.
 * Cortex never removes the working directory itself, so a folder that maps to a
 * protected, ambiguous, or missing path deletes exactly like a single session.
 * One unreadable session does not abort the rest — failures are reported back.
 */
export function deleteProjectSessions(engine: Engine, project: Project): ProjectSessionDeletion {
  const remove = engine.deleteSession;
  if (!remove) {
    throw new ProjectSessionsError('Deleting conversations is not supported for this provider.');
  }

  const result: ProjectSessionDeletion = { deleted: [], failed: [] };
  const transcriptDirs = new Set<string>();
  for (const session of project.sessions) {
    // Resolve the transcript path before the file is gone so the now-empty
    // store directory can be cleaned up afterwards.
    const filePath = safeSessionFilePath(engine, project.slug, session.sessionId);
    try {
      remove.call(engine, project.slug, session.sessionId);
      result.deleted.push(session.sessionId);
      if (filePath) transcriptDirs.add(path.dirname(filePath));
    } catch (error) {
      result.failed.push({
        sessionId: session.sessionId,
        error: error instanceof Error ? error.message : 'Delete failed',
      });
    }
  }

  if (!result.failed.length) removeEmptyDirs(transcriptDirs);

  if (!result.deleted.length && result.failed.length) {
    throw new ProjectSessionsError(
      `Could not delete any conversation in this folder: ${result.failed[0].error}`,
      500,
    );
  }
  return result;
}

function safeSessionFilePath(engine: Engine, slug: string, sessionId: string): string | null {
  try {
    return engine.getSessionFilePath?.(slug, sessionId) || null;
  } catch {
    return null;
  }
}

/**
 * Best-effort cleanup of the provider store directories the deleted transcripts
 * lived in. `rmdirSync` only removes an empty directory, so a shared store that
 * still holds other conversations is left untouched — and any failure (missing,
 * non-empty, permission-denied) is simply ignored.
 */
function removeEmptyDirs(dirs: Set<string>): void {
  for (const dir of dirs) {
    try {
      fs.rmdirSync(dir);
    } catch {
      // The directory is still in use or not ours to remove — leave it.
    }
  }
}
