import fs from 'node:fs';
import type { Engine } from '@/lib/engines/types';
import type { Project } from '@/lib/types';
import { readSessionCatalog } from '@/lib/session-catalog/service';
import { groupSessionCatalogRows } from '@/lib/session-catalog/types';

/** The sidebar can list metadata-backed archives beyond the legacy engine inventory. */
export function directoryResolutionProject(engine: Engine, slug: string): Project | null {
  const projects = engine.listProjects();
  const listed = projects.find((project) => project.slug === slug);
  if (listed) return listed;
  const snapshot = readSessionCatalog(engine.kind);
  if (!snapshot) return null;
  const candidate = groupSessionCatalogRows(snapshot.rows.filter((row) => row.slug === slug))[0];
  if (!candidate) return null;
  const sessions = candidate.sessions.filter((session) => {
    try {
      const file = engine.getSessionFilePath?.(slug, session.sessionId);
      if (!file) return false;
      const leaf = fs.lstatSync(file);
      return leaf.isFile() && !leaf.isSymbolicLink();
    } catch { return false; }
  });
  return sessions.length ? { ...candidate, sessions } : null;
}
