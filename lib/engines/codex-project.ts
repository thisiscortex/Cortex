import os from 'node:os';
import path from 'node:path';
import { normalizeSessionCwd } from '@/lib/session-metadata/path';
import { projectLabelForCwd } from '@/lib/project-label';
import { cwdToSlug } from '@/lib/sessions';

const CODEX_CHATS_DIR = path.join(os.homedir(), 'Documents', 'Codex');

/** Shared project identity for Codex-format catalogs, readers and page checks. */
export function codexProjectForCwd(cwd: string): { slug: string; label: string } {
  const canonicalCwd = normalizeSessionCwd(cwd) || cwd;
  const relative = path.relative(path.resolve(CODEX_CHATS_DIR), path.resolve(canonicalCwd));
  if (relative === '' || (!!relative && !relative.startsWith('..') && !path.isAbsolute(relative))) {
    return { slug: cwdToSlug(CODEX_CHATS_DIR), label: 'Chat' };
  }
  return { slug: cwdToSlug(canonicalCwd), label: projectLabelForCwd(canonicalCwd) };
}
