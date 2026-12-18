import os from 'os';
import path from 'path';
import fs from 'fs/promises';
import { execFile } from 'child_process';
import { promisify } from 'util';

import { Key } from '@nut-tree-fork/nut-js';

const execFileAsync = promisify(execFile);

const MAC_SCREEN_PERMISSION_ERROR =
  'Screen capture failed: macOS Screen Recording permission is not granted to this app. ' +
  'Enable it in System Settings -> Privacy & Security -> Screen Recording, then quit and reopen the app. ' +
  'Do not retry the capture until the permission has been granted.';

export const MODIFIERS = {
  cmd: Key.LeftCmd,
  command: Key.LeftCmd,
  meta: Key.LeftCmd,
  win: Key.LeftWin,
  windows: Key.LeftWin,
  super: Key.LeftSuper,
  ctrl: Key.LeftControl,
  control: Key.LeftControl,
  alt: Key.LeftAlt,
  option: Key.LeftAlt,
  shift: Key.LeftShift,
};

export function platformDetails() {
  return {
    platform: process.platform,
    primaryModifier: process.platform === 'darwin' ? 'cmd' : 'ctrl',
  };
}

export function screenPermissionError() {
  if (process.platform === 'win32') {
    return 'Screen capture failed. Likely causes: the screen is locked, a UAC ' +
      'secure-desktop prompt is showing, or the session is a headless/RDP-disconnected ' +
      'desktop. Input into windows running as Administrator also requires this app to ' +
      'run elevated. Do not blindly retry; tell the user what is blocking.';
  }
  if (process.platform === 'linux') {
    return 'Screen capture failed. Linux capture is not implemented by this macOS/Windows ' +
      'computer-control path yet; try backend="pyautogui" on an X11 session if it is provisioned.';
  }
  return MAC_SCREEN_PERMISSION_ERROR;
}

// macOS captures default to JPEG: a Retina full-screen PNG is ~3 MB of base64
// the model must ingest on every look, JPEG is a fraction of that at the same
// pixel size (so click coordinates are unchanged). `format: 'png'` restores
// lossless output; `maxWidth` additionally downsizes (coordinates then scale).
export function screenshotFormat(options = {}) {
  if (process.platform !== 'darwin') return 'png';
  return options.format === 'png' ? 'png' : 'jpeg';
}

export function normalizeMaxWidth(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 200 && n <= 8000 ? Math.round(n) : null;
}

export async function takeScreenshot(options = {}) {
  const region = normalizeRegion(options.region);
  const format = screenshotFormat(options);
  const maxWidth = process.platform === 'darwin' ? normalizeMaxWidth(options.maxWidth) : null;
  const file = path.join(os.tmpdir(), `mcp-screenshot-${process.pid}-${Date.now()}.${format === 'jpeg' ? 'jpg' : 'png'}`);
  try {
    try {
      if (process.platform === 'win32') await captureWindows(file, region);
      else if (process.platform === 'linux') await captureLinux(file);
      else {
        await captureMac(file, region, options.display, format);
        if (maxWidth) await execFileAsync('sips', ['--resampleWidth', String(maxWidth), file]).catch(() => {});
      }
    } catch {
      throw new Error(screenPermissionError());
    }

    const buf = await fs.readFile(file).catch(() => Buffer.alloc(0));
    if (buf.length === 0) throw new Error(screenPermissionError());
    return buf.toString('base64');
  } finally {
    fs.unlink(file).catch(() => {});
  }
}

export async function openApplication(name) {
  const appName = String(name || '').trim();
  if (!appName) throw new Error('Application name is required');

  if (process.platform === 'darwin') {
    await execFileAsync('open', ['-a', appName]);
    return;
  }
  if (process.platform === 'win32') {
    await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', `Start-Process -FilePath ${psSingleQuoted(appName)}`],
      { windowsHide: true },
    );
    return;
  }
  await execFileAsync('xdg-open', [appName]);
}

export async function getActiveApplicationName() {
  try {
    if (process.platform === 'darwin') {
      const { stdout } = await execFileAsync('osascript', [
        '-e',
        'tell application "System Events" to get name of first process whose frontmost is true',
      ]);
      return stdout.trim() || null;
    }
    if (process.platform === 'win32') {
      const script = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class CortexForegroundWindow {
  [DllImport("user32.dll")]
  public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")]
  public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
}
"@
$handle = [CortexForegroundWindow]::GetForegroundWindow()
$processId = 0
[CortexForegroundWindow]::GetWindowThreadProcessId($handle, [ref]$processId) | Out-Null
if ($processId -gt 0) { (Get-Process -Id $processId).ProcessName }
`;
      const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
        windowsHide: true,
      });
      return stdout.trim() || null;
    }
  } catch {
    return null;
  }
  return null;
}

async function captureMac(file, region, display, format = 'png') {
  // -x: no capture sound. Captures the whole screen to an image file.
  const args = ['-x', '-t', format === 'jpeg' ? 'jpg' : 'png'];
  if (Number.isInteger(display)) args.push('-D', String(display));
  if (region) args.push('-R', `${region.x},${region.y},${region.width},${region.height}`);
  args.push(file);
  await execFileAsync('screencapture', args);
}

async function captureWindows(file, region) {
  const rectExpr = region
    ? `New-Object System.Drawing.Rectangle ${region.x}, ${region.y}, ${region.width}, ${region.height}`
    : '[System.Windows.Forms.Screen]::PrimaryScreen.Bounds';
  const pointExpr = region
    ? `New-Object System.Drawing.Point ${region.x}, ${region.y}`
    : '$b.Location';
  const script = `
$ErrorActionPreference = 'Stop'
Add-Type @"
using System.Runtime.InteropServices;
public static class CortexDpiAwareness {
  [DllImport("user32.dll")]
  public static extern bool SetProcessDPIAware();
}
"@
try { [CortexDpiAwareness]::SetProcessDPIAware() | Out-Null } catch {}
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$b = ${rectExpr}
$source = ${pointExpr}
$bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
$g = [System.Drawing.Graphics]::FromImage($bmp)
try {
  $g.CopyFromScreen($source, [System.Drawing.Point]::Empty, $b.Size)
  $bmp.Save(${psSingleQuoted(file)}, [System.Drawing.Imaging.ImageFormat]::Png)
} finally {
  $g.Dispose()
  $bmp.Dispose()
}
`;
  await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    windowsHide: true,
  });
}

async function captureLinux(_file) {
  throw new Error(screenPermissionError());
}

function psSingleQuoted(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function normalizeRegion(value) {
  if (!value) return null;
  const x = Math.round(Number(value.x));
  const y = Math.round(Number(value.y));
  const width = Math.round(Number(value.width));
  const height = Math.round(Number(value.height));
  if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) {
    throw new Error('region must include finite x, y, width, and height values, with positive width/height');
  }
  return { x, y, width, height };
}
