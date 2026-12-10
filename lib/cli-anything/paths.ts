import path from 'node:path';
import { CORTEX_DATA_DIR } from '@/lib/paths';

export const CLI_ANYTHING_ROOT = process.env.CORTEX_CLI_ANYTHING_ROOT
  || path.join(CORTEX_DATA_DIR, 'cli-anything');
export const CLI_ANYTHING_CATALOG_CACHE = path.join(CLI_ANYTHING_ROOT, 'catalog', 'snapshot.json');
export const CLI_ANYTHING_TOOLS_ROOT = path.join(CLI_ANYTHING_ROOT, 'tools');
export const CLI_ANYTHING_JOBS_ROOT = path.join(CLI_ANYTHING_ROOT, 'jobs');
export const CLI_ANYTHING_SHIMS_ROOT = path.join(CLI_ANYTHING_ROOT, 'shims');

const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function assertCliAnythingToolId(id: string): string {
  if (!ID_RE.test(id)) throw Object.assign(new Error('Invalid CLI-Anything tool id.'), { code: 'invalid_tool_id', status: 400 });
  return id;
}

export function cliAnythingToolRoot(id: string): string {
  return path.join(CLI_ANYTHING_TOOLS_ROOT, assertCliAnythingToolId(id));
}

export function cliAnythingReleasesRoot(id: string): string {
  return path.join(cliAnythingToolRoot(id), 'releases');
}

export function cliAnythingActiveFile(id: string): string {
  return path.join(cliAnythingToolRoot(id), 'active.json');
}

export function resolveInsideCliAnything(root: string, ...parts: string[]): string {
  const resolvedRoot = path.resolve(root);
  const candidate = path.resolve(resolvedRoot, ...parts);
  if (candidate !== resolvedRoot && !candidate.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw Object.assign(new Error('CLI-Anything path escapes its managed root.'), { code: 'path_escape', status: 400 });
  }
  return candidate;
}
