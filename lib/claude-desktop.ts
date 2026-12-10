import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import { scrubLocalConciergeProviderEnvironment } from './local-concierge/mcp';
export const CLAUDE_DESKTOP_REQUIRED_CODE = 'CLAUDE_DESKTOP_REQUIRED';
export const CLAUDE_LOGIN_URL = 'https://claude.ai/';
export const CLAUDE_DESKTOP_DOWNLOAD_URL = 'https://claude.com/download';

export type ClaudeDesktopStatus = {
  installed: boolean;
  cookieStoreExists: boolean;
};

export function claudeDesktopStatus(): ClaudeDesktopStatus {
  return {
    installed: isClaudeDesktopInstalled(),
    cookieStoreExists: claudeCookieStoreCandidates().some((candidate) => fs.existsSync(candidate)),
  };
}

export function claudeDesktopRequiredPayload(
  message?: string,
  status = claudeDesktopStatus(),
) {
  const canOpenClaude = status.installed || status.cookieStoreExists;
  return {
    error: 'Claude Desktop must be installed and signed in before continuing.',
    code: CLAUDE_DESKTOP_REQUIRED_CODE,
    installed: status.installed,
    cookieStoreExists: status.cookieStoreExists,
    detail: message,
    actionUrl: canOpenClaude ? CLAUDE_LOGIN_URL : CLAUDE_DESKTOP_DOWNLOAD_URL,
    actionLabel: canOpenClaude ? 'Open Claude' : 'Download Claude',
    actionKind: canOpenClaude ? 'open_desktop' : 'download',
  };
}

export function isClaudeDesktopRequiredError(value: unknown): boolean {
  const text =
    typeof value === 'string'
      ? value
      : value instanceof Error
        ? value.message
        : JSON.stringify(value || '');
  return /Claude Desktop|cookie store not found|Is Claude Desktop installed|Is Claude Desktop logged in|bootstrap response/i.test(text);
}

function isClaudeDesktopInstalled(): boolean {
  return desktopInstallCandidates().some((candidate) => fs.existsSync(candidate));
}

export function openClaudeDesktop(): Promise<void> {
  return new Promise((resolve, reject) => {
    const candidates = desktopInstallCandidates().filter((candidate) => fs.existsSync(candidate));
    if (!candidates.length) {
      reject(new Error('Claude Desktop is not installed.'));
      return;
    }

    let command: string;
    let args: string[];
    if (process.platform === 'darwin') {
      command = 'open';
      args = ['-a', candidates[0]];
    } else if (process.platform === 'win32') {
      command = candidates[0];
      args = [];
    } else {
      reject(new Error('Opening Claude Desktop is not supported on this platform.'));
      return;
    }

    const child = spawn(command, args, {
      detached: true,
      stdio: 'ignore',
      env: scrubLocalConciergeProviderEnvironment({ ...process.env }),
    });
    child.on('error', reject);
    child.on('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

/** Opens one local Desktop session (claude://claude.ai/epitaxy/local_<id>); only the exact id shape is accepted. */
export function openClaudeDesktopSession(desktopSessionId: string): Promise<void> {
  if (process.platform !== 'darwin' || !/^local_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(desktopSessionId)) {
    return Promise.reject(new Error('Opening a Claude Desktop session is not supported here.'));
  }
  return new Promise((resolve, reject) => {
    const child = spawn('open', [`claude://claude.ai/epitaxy/${desktopSessionId}`], {
      detached: true, stdio: 'ignore', env: scrubLocalConciergeProviderEnvironment({ ...process.env }),
    });
    child.on('error', reject);
    child.on('spawn', () => { child.unref(); resolve(); });
  });
}

// A local (stdio) MCP server installed into Claude Desktop as a Desktop
// Extension (.mcpb/.dxt). Read from the "Claude Extensions" folder that Desktop
// writes on install; used to detect when a directory hand-off has completed.
export interface DesktopExtension {
  // The install folder name (Desktop usually names it by the directory id).
  folder: string;
  name?: string; // manifest.name (package name, e.g. "gqldb-mcp")
  displayName?: string; // manifest.display_name (e.g. "Ultipa")
  version?: string;
}

// Candidate roots for Desktop's installed-extensions folder. The exact base
// isn't published, so probe both the userData subdir and the appData sibling
// (plus Windows packaged installs), and use whichever exists.
function claudeExtensionsDirCandidates(): string[] {
  const FOLDER = 'Claude Extensions';
  if (process.platform === 'darwin') {
    const appSupport = path.join(os.homedir(), 'Library', 'Application Support');
    return [path.join(appSupport, 'Claude', FOLDER), path.join(appSupport, FOLDER)];
  }
  if (process.platform === 'win32') {
    const appdata = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    const candidates = [
      path.join(appdata, 'Claude', FOLDER),
      path.join(appdata, FOLDER),
    ];
    try {
      const pkgRoot = path.join(local, 'Packages');
      for (const pkg of fs.readdirSync(pkgRoot).filter((d) => /^Claude_/i.test(d))) {
        candidates.push(path.join(pkgRoot, pkg, 'LocalCache', 'Roaming', 'Claude', FOLDER));
      }
    } catch {
      // Non-packaged install, or package directory absent.
    }
    return candidates;
  }
  if (process.platform === 'linux') {
    const config = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
    return [path.join(config, 'Claude', FOLDER)];
  }
  return [];
}

// Read the manifest.json a Desktop Extension ships at its root, tolerating the
// bundle being nested one level down (some extractors add a wrapper dir).
function readExtensionManifest(dir: string): { name?: string; display_name?: string; version?: string } | null {
  const tryRead = (p: string) => {
    try {
      return JSON.parse(fs.readFileSync(p, 'utf8'));
    } catch {
      return null;
    }
  };
  const direct = tryRead(path.join(dir, 'manifest.json'));
  if (direct) return direct;
  try {
    for (const sub of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!sub.isDirectory()) continue;
      const nested = tryRead(path.join(dir, sub.name, 'manifest.json'));
      if (nested) return nested;
    }
  } catch {
    // ignore
  }
  return null;
}

export function listDesktopExtensions(): DesktopExtension[] {
  const seen = new Set<string>();
  const out: DesktopExtension[] = [];
  for (const root of claudeExtensionsDirCandidates()) {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      continue; // folder absent → nothing installed via this root
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      if (seen.has(entry.name)) continue;
      seen.add(entry.name);
      const manifest = readExtensionManifest(path.join(root, entry.name));
      out.push({
        folder: entry.name,
        name: typeof manifest?.name === 'string' ? manifest.name : undefined,
        displayName: typeof manifest?.display_name === 'string' ? manifest.display_name : undefined,
        version: typeof manifest?.version === 'string' ? manifest.version : undefined,
      });
    }
  }
  return out;
}

function claudeCookieStoreCandidates(): string[] {
  if (process.platform === 'darwin') {
    const claudeDir = path.join(os.homedir(), 'Library', 'Application Support', 'Claude');
    return [
      path.join(claudeDir, 'Network', 'Cookies'),
      path.join(claudeDir, 'Cookies'),
    ];
  }

  if (process.platform === 'win32') {
    const appdata = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    const direct = path.join(appdata, 'Claude');
    const candidates = [
      path.join(direct, 'Network', 'Cookies'),
      path.join(direct, 'Cookies'),
    ];
    try {
      const pkgRoot = path.join(local, 'Packages');
      const pkgs = fs.readdirSync(pkgRoot).filter((d) => /^Claude_/i.test(d));
      for (const pkg of pkgs) {
        const packaged = path.join(pkgRoot, pkg, 'LocalCache', 'Roaming', 'Claude');
        candidates.push(path.join(packaged, 'Network', 'Cookies'), path.join(packaged, 'Cookies'));
      }
    } catch {
      // Non-packaged install, or package directory absent.
    }
    return candidates;
  }

  return [];
}

function desktopInstallCandidates(): string[] {
  if (process.platform === 'darwin') {
    return [
      '/Applications/Claude.app',
      path.join(os.homedir(), 'Applications', 'Claude.app'),
    ];
  }

  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    const programFiles = process.env.PROGRAMFILES || 'C:\\Program Files';
    const programFilesX86 = process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)';
    const appdata = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return [
      path.join(local, 'AnthropicClaude', 'Claude.exe'),
      path.join(local, 'Programs', 'Claude', 'Claude.exe'),
      path.join(programFiles, 'Claude', 'Claude.exe'),
      path.join(programFilesX86, 'Claude', 'Claude.exe'),
      path.join(appdata, 'Claude', 'Claude.exe'),
    ];
  }

  return [];
}
