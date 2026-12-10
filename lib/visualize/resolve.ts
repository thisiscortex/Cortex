import fs from 'fs';
import path from 'path';
import os from 'os';
import { FilePreviewPathError, resolveFilePreviewTarget } from '../file-preview/path';
export const MAX_FRAGMENT_BYTES = 1_000_000;
export function validateFragment(fragment: string): void {
  // Ignore inert comments and script contents before checking document tags.
  const markup = fragment.replace(/<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '');
  if (/<!doctype\b|<(?:html|head|body)(?=[\s/>]|$)/i.test(markup)) throw new Error('source must be an HTML fragment, not a complete document');
  if (Buffer.byteLength(fragment) > MAX_FRAGMENT_BYTES) throw new Error('Visualization exceeds 1 MB');
}

/**
 * The shared `/tmp`. Codex's workspace-write sandbox can write there and models
 * routinely save visualize fragments there, so the visualize surface accepts it
 * on top of the file-preview roots. `/tmp` is world-writable, so a file there is
 * only rendered when the current user owns it (see `resolveVisualizePath`).
 * The fragment is rendered in a sandboxed iframe, never handed to another app.
 */
export function sharedTmpRoot(): string | null {
  if (process.platform === 'win32') return null;
  try { return fs.realpathSync('/tmp'); } catch { return null; }
}

function insideSharedTmp(target: string, tmpRoot: string | null): boolean {
  return !!tmpRoot && (target === tmpRoot || target.startsWith(tmpRoot + path.sep));
}

export function resolveVisualizePath(raw: unknown, roots?: readonly string[]): string {
  if (typeof raw !== 'string' || !path.isAbsolute(raw)) throw new Error('Visualization path must be absolute');
  const tmpRoot = roots ? null : sharedTmpRoot();
  const allowed = roots ?? [os.homedir(), os.tmpdir(), ...(tmpRoot ? ['/tmp', tmpRoot] : [])];
  let target: string;
  try {
    target = resolveFilePreviewTarget(raw, ['.html'], allowed);
  } catch (error) {
    // Say where files DO render, so a model or user can fix the path instead of guessing.
    if (error instanceof FilePreviewPathError && error.code === 'file_preview_path_forbidden') {
      throw new Error(process.platform === 'win32'
        ? `Visualization files must be saved inside your home folder or ${os.tmpdir()}.`
        : `Visualization files must be saved inside your home folder, ${os.tmpdir()} or /tmp.`);
    }
    throw error;
  }
  const stat = fs.statSync(target);
  // Anyone can create files in /tmp; render only the ones this user wrote.
  if (insideSharedTmp(target, tmpRoot) && typeof process.getuid === 'function' && stat.uid !== process.getuid()) {
    throw new Error('Visualization files in /tmp must be owned by you.');
  }
  if (stat.size > MAX_FRAGMENT_BYTES) throw new Error('Visualization exceeds 1 MB');
  return target;
}
