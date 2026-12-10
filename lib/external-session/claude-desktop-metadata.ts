import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { cwdToSlug } from '@/lib/sessions';
import { PROJECTS_DIR } from '@/lib/paths';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DESKTOP_ID = /^local_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_FILES = 4000;
const MAX_BYTES = 256 * 1024;

export interface ClaudeDesktopSession {
  cliSessionId: string;
  desktopSessionId: string;
  generation: string;
}

function regularJson(file: string): Record<string, unknown> | null {
  let descriptor: number | null = null;
  try {
    descriptor = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    const stat = fs.fstatSync(descriptor);
    if (!stat.isFile() || stat.size > MAX_BYTES) return null;
    const value: unknown = JSON.parse(fs.readFileSync(descriptor, 'utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch { return null; }
  finally { if (descriptor !== null) fs.closeSync(descriptor); }
}

/** Desktop metadata is read-only identity evidence, never a control endpoint. */
export function resolveClaudeDesktopSession(slug: string, sessionId: string, options: {
  metadataRoot?: string; projectsRoot?: string; platform?: NodeJS.Platform;
} = {}): ClaudeDesktopSession | null {
  if ((options.platform ?? process.platform) !== 'darwin' || !UUID.test(sessionId)
    || !slug || slug.length > 512 || /[\/\\\0]/.test(slug)) return null;
  const projectsRoot = options.projectsRoot ?? PROJECTS_DIR;
  try {
    const transcript = fs.lstatSync(path.join(projectsRoot, slug, `${sessionId}.jsonl`));
    if (!transcript.isFile() || transcript.isSymbolicLink()) return null;
  } catch { return null; }
  const root = options.metadataRoot ?? path.join(os.homedir(), 'Library/Application Support/Claude/claude-code-sessions');
  const matches: ClaudeDesktopSession[] = [];
  let visited = 0;
  const scan = (directory: string, depth: number) => {
    if (depth > 2 || visited >= MAX_FILES) return;
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(directory, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (++visited > MAX_FILES) return;
      if (entry.isDirectory() && UUID.test(entry.name)) scan(path.join(directory, entry.name), depth + 1);
      else if (entry.isFile() && DESKTOP_ID.test(entry.name.replace(/\.json$/, '')) && entry.name.endsWith('.json')) {
        const value = regularJson(path.join(directory, entry.name));
        if (!value || value.cliSessionId !== sessionId || value.sessionId !== entry.name.slice(0, -5)
          || typeof value.cwd !== 'string' || cwdToSlug(value.cwd) !== slug || value.isArchived === true) continue;
        const frame = value.latestUserFrameAt;
        const surface = value.toolSurfaceSnapshot as Record<string, unknown> | undefined;
        if (!(typeof frame === 'number' && Number.isFinite(frame) || typeof frame === 'string' && frame.length > 0 && frame.length <= 128)
          || typeof surface?.appRunId !== 'string' || !surface.appRunId || surface.appRunId.length > 128) continue;
        matches.push({ cliSessionId: sessionId, desktopSessionId: value.sessionId as string,
          generation: createHash('sha256').update(JSON.stringify([sessionId, value.sessionId, frame ?? null,
            surface.appRunId])).digest('hex') });
      }
    }
  };
  scan(root, 0);
  return visited <= MAX_FILES && matches.length === 1 ? matches[0] : null;
}
