import fs from 'fs';
import path from 'path';

/**
 * Read-only policy for a session side chat (Claude fork). Only Read, Grep and
 * Glob may run, only with known input keys, and only on paths that resolve
 * (after symlinks) inside the side chat's root folder. Everything else is
 * denied with a short reason the model sees.
 */

export const SIDE_CHAT_TOOL_KEYS = {
  Read: new Set(['file_path', 'offset', 'limit', 'pages']),
  Grep: new Set([
    'pattern', 'path', 'glob', 'type', 'output_mode', 'head_limit', 'offset',
    'multiline', 'context', '-i', '-n', '-A', '-B', '-C',
  ]),
  Glob: new Set(['pattern', 'path']),
};

const BLOCKED_PREFIXES = ['/proc', '/dev', '/sys'];

/**
 * @param {{ toolName: string, toolInput: Record<string, unknown>, root: string, platform?: NodeJS.Platform }} request
 * @returns {{ decision: 'allow' | 'deny', reason: string }}
 */
export function decideSideChatTool({ toolName, toolInput, root, platform = process.platform }) {
  const allowedKeys = SIDE_CHAT_TOOL_KEYS[toolName];
  if (!allowedKeys) return deny(`${toolName || 'This tool'} is not available in a side chat. Only Read, Grep and Glob are.`);
  if (!root) return deny('Side chat folder is not configured.');
  const input = toolInput && typeof toolInput === 'object' ? toolInput : {};
  for (const key of Object.keys(input)) {
    if (!allowedKeys.has(key)) return deny(`${toolName} option "${key}" is not allowed in a side chat.`);
  }

  if (toolName === 'Read') {
    return checkPath(input.file_path, root, platform, { required: true });
  }
  if (toolName === 'Grep') {
    const pathCheck = checkPath(input.path, root, platform, { required: false });
    if (pathCheck.decision === 'deny') return pathCheck;
    return checkPattern(input.glob, root, platform);
  }
  // Glob
  const pathCheck = checkPath(input.path, root, platform, { required: false });
  if (pathCheck.decision === 'deny') return pathCheck;
  return checkPattern(input.pattern, root, platform);
}

function checkPath(value, root, platform, { required }) {
  if (value === undefined || value === null || value === '') {
    return required ? deny('A file path is required.') : allow();
  }
  if (typeof value !== 'string') return deny('Path must be a string.');
  if (isRootOrDriveRelative(value, platform)) return deny('Root- or drive-relative paths are not allowed in a side chat.');
  const p = platform === 'win32' ? path.win32 : path.posix;
  const resolved = p.resolve(root, value);
  if (platform !== 'win32' && BLOCKED_PREFIXES.some((prefix) => resolved === prefix || resolved.startsWith(`${prefix}/`))) {
    return deny('System device paths are not allowed in a side chat.');
  }
  const realRoot = realpathOrSelf(root);
  const realTarget = realpathOfNearestExisting(resolved, p);
  if (!isInside(resolved, p.resolve(root), platform)) {
    return deny('Side chats can only read inside the session folder.');
  }
  if (!isInside(realTarget, realRoot, platform)) {
    return deny('That path leaves the session folder through a link.');
  }
  return allow();
}

function checkPattern(value, root, platform) {
  if (value === undefined || value === null || value === '') return allow();
  if (typeof value !== 'string') return deny('Pattern must be a string.');
  if (/[{}]/.test(value)) return deny('Brace patterns are not allowed in a side chat.');
  if (value.split(/[\\/]/).includes('..')) return deny('Patterns may not leave the session folder.');
  const p = platform === 'win32' ? path.win32 : path.posix;
  if (p.isAbsolute(value) || isRootOrDriveRelative(value, platform)) {
    const literalPrefix = value.split(/[*?[]/)[0];
    return checkPath(literalPrefix || value, root, platform, { required: true });
  }
  return allow();
}

function isRootOrDriveRelative(value, platform) {
  if (platform === 'win32') {
    // `C:foo` (drive-relative) and `\foo` (root of the current drive). UNC and
    // `C:\` absolute paths are handled by the containment check.
    if (/^[a-zA-Z]:(?![\\/])/.test(value)) return true;
    if (/^[\\/](?![\\/])/.test(value)) return true;
    return false;
  }
  return value.startsWith('~');
}

function isInside(candidate, root, platform) {
  const p = platform === 'win32' ? path.win32 : path.posix;
  const fold = platform === 'win32' ? (v) => v.toLowerCase() : (v) => v;
  const r = fold(p.resolve(root));
  const t = fold(p.resolve(candidate));
  const prefix = r.endsWith(p.sep) ? r : r + p.sep;
  return t === r || t.startsWith(prefix);
}

function realpathOrSelf(value) {
  try { return fs.realpathSync.native(value); } catch { return value; }
}

function realpathOfNearestExisting(target, p) {
  let current = target;
  const rest = [];
  for (;;) {
    try {
      const real = fs.realpathSync.native(current);
      return rest.length ? p.join(real, ...rest.reverse()) : real;
    } catch {
      const parent = p.dirname(current);
      if (parent === current) return target;
      rest.push(p.basename(current));
      current = parent;
    }
  }
}

function allow() { return { decision: 'allow', reason: 'Allowed by side chat read-only policy.' }; }
function deny(reason) { return { decision: 'deny', reason }; }
