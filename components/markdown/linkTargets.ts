import { isReservedPreviewExtension } from '@/lib/file-preview/reserved-extensions';
import { useAppStore } from '@/lib/stores/app-store';

// Image/video file extensions we render inline (matched at the end of the
// path, ignoring any ?query / #fragment).
export const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp|svg|heic)(?:[?#]|$)/i;
export const VIDEO_EXT = /\.(mp4|webm|mov|m4v)(?:[?#]|$)/i;

// Resolve a markdown link/image target to a usable <img>/<video> src. A web
// page can't load file:// or bare absolute paths, so those go through the
// local-file proxy; http(s) URLs are used directly. Returns null when it
// can't be shown inline.
export function toLocalMediaSrc(url: string): string | null {
  if (/^https?:\/\//i.test(url)) return url;
  if (url.startsWith('/api/')) return url; // already proxied
  let p = url;
  try { p = decodeURIComponent(p.startsWith('file://') ? p.slice('file://'.length) : p); } catch { return null; }
  if ((!p.startsWith('/') && !/^[A-Za-z]:[\\/]/.test(p) && !p.startsWith('~/')) || p.startsWith('//') || /[\0\r\n]/.test(p)) return null;
  return `/api/local-file?path=${encodeURIComponent(p)}`;
}

// Recognized filesystem roots for an inline-code span to be treated as a real
// absolute path on disk (worth offering "reveal in Finder/Explorer" for) —
// rather than an unrelated string that merely starts with `/`, like a route
// path (`/api/upload/route.ts`) or URL fragment.
const FS_PATH_ROOT =
  /^(?:\/(?:Users|home|root|tmp|private|var|opt|Applications|Library|etc|usr|bin|sbin|mnt|media|srv)\/|[A-Za-z]:[\\/]|~\/)/;
export const HTML_PATH = /\.html?$/i;
const SKOOL_GROUP = /^[a-z0-9](?:[a-z0-9-]{0,126}[a-z0-9])?$/;

export function isRevealablePath(candidate: string): boolean {
  return FS_PATH_ROOT.test(candidate) && candidate.length > 2 && !/[\0\r\n]/.test(candidate);
}

export function revealInFileManager(path: string): void {
  window.claudeSessions?.showItemInFolder?.(path);
}

// Decode a markdown link target into a filesystem path we would offer actions
// for, or null. Shared by the HTML and file-preview branches so the `file://`
// decode and the `/C:/` fix-up exist once.
export function toLocalPathCandidate(url: string): string | null {
  let candidate = url;
  try {
    candidate = decodeURIComponent(candidate.startsWith('file://') ? candidate.slice('file://'.length) : candidate);
  } catch {
    return null;
  }
  if (/^\/[A-Za-z]:[\\/]/.test(candidate)) candidate = candidate.slice(1);
  return isRevealablePath(candidate) ? candidate : null;
}

/**
 * The extension an installed app claims for this path, or null.
 *
 * The link and inline-code components subscribe to this shared extension set,
 * so even memoized blocks update when an app is installed or removed.
 *
 * The reserved-extension check is belt and braces. The manifest validator
 * already refuses a claim on `.html` or any inline media type, so this can only
 * fire against state written by an older or tampered-with build — in which case
 * core's own rendering wins.
 */
export function filePreviewExtensionOf(candidate: string): string | null {
  const match = /\.[A-Za-z0-9]{1,15}$/.exec(candidate);
  const extension = match?.[0]?.toLowerCase();
  if (!extension || isReservedPreviewExtension(extension)) return null;
  return useAppStore.getState().filePreviewExtensions.has(extension) ? extension : null;
}

// A deliberately narrow artifact protocol. This is not a generic sandbox or
// filesystem link: it can name only a fixed, email-redacted Skool export that
// the Next route resolves beneath the Skool state root.
export function skoolCsvDownloadGroup(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (
      parsed.protocol !== 'cortex-download:'
      || parsed.hostname !== 'skool-members'
      || (parsed.pathname !== '' && parsed.pathname !== '/')
      || [...parsed.searchParams.keys()].some((key) => key !== 'group')
    ) {
      return null;
    }
    const group = (parsed.searchParams.get('group') || '').trim().toLowerCase();
    return SKOOL_GROUP.test(group) ? group : null;
  } catch {
    return null;
  }
}

// Standard Codex artifact links use `sandbox:/absolute/path.csv`. Only CSVs
// become downloads; the route independently proves canonical home/temp-root
// containment and rejects symlinks before it reads the file.
export function sandboxCsvArtifact(url: string): { path: string; filename: string } | null {
  if (!url.startsWith('sandbox:')) return null;
  try {
    const filePath = decodeURIComponent(url.slice('sandbox:'.length));
    if (!filePath.startsWith('/') || filePath.startsWith('//') || /[\0\r\n]/.test(filePath)) return null;
    const filename = filePath.replaceAll('\\', '/').split('/').filter(Boolean).at(-1) || '';
    return /\.csv$/i.test(filename) ? { path: filePath, filename } : null;
  } catch {
    return null;
  }
}
