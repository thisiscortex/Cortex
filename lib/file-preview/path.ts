import fs from 'fs';
import os from 'os';
import path from 'path';

/**
 * Turn a model-generated path string into a real file an app may be told about.
 *
 * This is the security boundary of the whole feature. The input is text an LLM
 * wrote into a transcript, clicked by a user, and about to be handed to a
 * third-party binary that will read it — so the question is never "does this
 * look like a document", it is "is this a real regular file, of a type THIS
 * handler claimed, inside a root the user already exposes to the agent".
 *
 * This document-app preview policy is intentionally narrower than core HTML
 * preview. HTML is copied into a bounded, preload-free custom-protocol snapshot
 * after an explicit click; a third-party document app instead receives the
 * canonical original path, so it remains confined to the roots below.
 *
 * Note for macOS: `os.tmpdir()` is `/var/folders/…`, so `/tmp/x.docx` is
 * rejected. That is correct and load-bearing — `/tmp` is world-writable.
 */

export class FilePreviewPathError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
    this.name = 'FilePreviewPathError';
  }
}

const MAX_PATH_LENGTH = 4096;

function within(child: string, root: string): boolean {
  return child === root || child.startsWith(root + path.sep);
}

function fail(message: string, code: string): never {
  throw new FilePreviewPathError(message, code);
}

/**
 * `~` and `~/…` become the current user's home.
 *
 * `~user/…` is deliberately NOT expanded: it names somebody else's home, this
 * process cannot verify whose, and guessing would either invent a path or
 * quietly widen the allowed roots. Left alone it resolves relative to the
 * working directory and is refused by the containment check below, which is
 * the right answer.
 */
function expandHome(raw: string): string {
  if (raw === '~') return os.homedir();
  if (raw.startsWith('~/') || raw.startsWith('~\\')) return path.join(os.homedir(), raw.slice(2));
  return raw;
}

/**
 * @param allowedExtensions the extensions THIS handler declared — not the
 *   union across installed apps. An app claiming `.docx` must never be handed
 *   an `.xlsx` just because some other app can open one.
 * @returns the canonical (symlink-resolved) path. Callers forward this, never
 *   the caller's string.
 */
export function resolveFilePreviewTarget(
  rawPath: unknown,
  allowedExtensions: readonly string[],
  allowedRoots: readonly string[] = [os.homedir(), os.tmpdir()],
): string {
  if (typeof rawPath !== 'string' || !rawPath.trim()) {
    fail('A file preview needs a file path.', 'file_preview_path_required');
  }
  if (rawPath.length > MAX_PATH_LENGTH) {
    fail('That file path is too long.', 'file_preview_path_forbidden');
  }
  // Control characters never appear in a path a person meant to open, but they
  // do appear in one crafted to confuse a log line or a shell downstream.
  if (/[\0\r\n]/.test(rawPath)) {
    fail('That file path contains illegal characters.', 'file_preview_path_forbidden');
  }

  // Resolve FIRST: this collapses `..` so every check below sees the path the
  // filesystem will see, not the one the string suggests. `~` is expanded on
  // the way in, because `path.resolve` treats it as an ordinary directory name
  // and would silently produce `<cwd>/~/Documents/…` — a path that never
  // exists, reported to the user as "that file was not found" about a file
  // that does. The transcript offers a chip for `~/…` (`FS_PATH_ROOT` in
  // `components/format.tsx` lists it as a root), so the resolver has to accept
  // what the renderer advertises.
  const resolved = path.resolve(expandHome(rawPath));
  const claimed = allowedExtensions.map((extension) => extension.toLowerCase());
  const matches = (candidate: string): boolean => claimed.includes(path.extname(candidate).toLowerCase());
  if (!matches(resolved)) {
    fail('That file type is not one this preview app handles.', 'file_preview_extension_forbidden');
  }

  const realpath = fs.realpathSync.native || fs.realpathSync;
  const lexicalRoots = allowedRoots.map((root) => path.resolve(root));
  const canonicalRoots = lexicalRoots.map((root) => {
    try {
      return realpath(root);
    } catch {
      return root;
    }
  });
  // Checked against BOTH spellings of each root, because they genuinely differ:
  // on macOS `os.tmpdir()` is `/var/folders/…` while its canonical form is
  // `/private/var/folders/…`, `/var` being a symlink. A path the user already
  // canonicalised is a legitimate input, and matching only the lexical spelling
  // would refuse it. This widens nothing: it is a pre-filter, and the real gate
  // is the canonical-path check below, which still runs against canonical roots
  // only.
  const roots = [...new Set([...lexicalRoots, ...canonicalRoots])];
  if (!roots.some((root) => within(resolved, root))) {
    fail('Preview files must be inside the home or temporary directory.', 'file_preview_path_forbidden');
  }

  let stat: fs.Stats;
  try {
    stat = fs.statSync(resolved);
  } catch {
    fail('That file was not found.', 'file_preview_not_found');
  }
  if (!stat.isFile()) {
    fail('A preview path must identify a regular file.', 'file_preview_not_found');
  }

  // Everything above is lexical, and a symlink is not. `~/report.docx` may be a
  // link to `/etc/shadow`; re-checking BOTH the extension and containment on
  // the canonical path is what makes that fail instead of succeeding.
  let canonical: string;
  try {
    canonical = realpath(resolved);
  } catch {
    fail('That file was not found.', 'file_preview_not_found');
  }
  if (!matches(canonical) || !canonicalRoots.some((root) => within(canonical, root))) {
    fail('Preview files must be inside the home or temporary directory.', 'file_preview_path_forbidden');
  }
  return canonical;
}
