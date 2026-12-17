import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DaemonProbe } from './screen-memory-daemon';
import { ocrPng } from './screen-memory-ocr';

const execFileAsync = promisify(execFile);

async function capturePng(): Promise<Buffer | null> {
  if (process.platform !== 'darwin') return null;
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'smem-')), 'frame.png');
  try {
    await execFileAsync('screencapture', ['-x', '-t', 'png', '-m', file], { timeout: 15000 });
    return fs.readFileSync(file);
  } catch {
    return null;
  } finally {
    try { fs.rmSync(path.dirname(file), { recursive: true, force: true }); } catch {}
  }
}

async function focusInfo(): Promise<{ app?: string; windowTitle?: string }> {
  try {
    const nut = await import('@nut-tree-fork/nut-js');
    const win = await nut.getActiveWindow?.();
    const title = typeof win?.getTitle === 'function' ? await win.getTitle() : undefined;
    return { windowTitle: typeof title === 'string' ? title : undefined };
  } catch {
    return {};
  }
}

export async function systemProbe(): Promise<DaemonProbe> {
  const [pixels, focus] = await Promise.all([capturePng(), focusInfo()]);
  // OCR is opt-in (SCREEN_MEMORY_OCR=1): tesseract costs ~1-2s per frame.
  const text = process.env.SCREEN_MEMORY_OCR === '1' && pixels ? await ocrPng(pixels) : '';
  return { ...focus, text, pixels };
}
