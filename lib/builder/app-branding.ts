// "App name & logo": lets the user rebrand the app they build without touching
// its identity. Builder writes the display name and icons into the active
// target's Develop source; the next sync pushes them and the next release
// builds them. Only what the user sees changes — the bundle id, executable
// name, user-data and state directories stay as the target's identity set
// them, so an installed build keeps its data and the identity gate still holds.

import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import type { BuilderTarget, BuilderTargetBranding } from './target-types';
import { activeBuilderTarget, requireDevelopWorkspace } from './workspace';

const execFileAsync = promisify(execFile);

export const NAME_MAX = 40;
/** Letters, digits, spaces, dots and hyphens; starts and ends with a letter or
 *  digit. The name becomes the .app folder and the installer derives a data
 *  directory from it, so nothing that needs quoting or escaping is allowed. */
const NAME_RE = /^[A-Za-z0-9](?:[A-Za-z0-9 .-]*[A-Za-z0-9])?$/;
export const LOGO_MAX_BYTES = 5 * 1024 * 1024;
export const LOGO_MIN_PX = 512;
const LOGO_PX = 1024;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const ICNS_SIZES = [16, 32, 128, 256, 512];

export class BrandingError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

export interface AppBranding {
  supported: boolean;
  name: string | null;
  /** data: URL of the current app icon, for the preview. */
  logo: string | null;
}

interface ProductProfileShape {
  productName?: unknown;
  marketingName?: unknown;
  branding?: { appIcon?: unknown; appIconAlt?: unknown; documentTitle?: unknown };
  mac?: { icon?: unknown };
  windows?: { icon?: unknown };
}

export function parseAppName(value: unknown): string {
  const name = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  if (!name) throw new BrandingError('invalid_name', 'App name is required.');
  if (name.length > NAME_MAX) throw new BrandingError('invalid_name', `App name is too long (at most ${NAME_MAX} characters).`);
  if (!NAME_RE.test(name)) {
    throw new BrandingError('invalid_name', 'App name can use letters, numbers, spaces, dots and hyphens, and must start and end with a letter or number.');
  }
  return name;
}

/** Width and height from a PNG's IHDR chunk, or null when it is not a PNG. */
export function pngSize(bytes: Buffer): { width: number; height: number } | null {
  if (bytes.length < 24 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return null;
  if (bytes.toString('ascii', 12, 16) !== 'IHDR') return null;
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

export function parseLogo(value: unknown): Buffer {
  const raw = typeof value === 'string' ? value.trim() : '';
  const match = /^data:image\/png;base64,([A-Za-z0-9+/=\s]+)$/.exec(raw);
  if (!match) throw new BrandingError('invalid_logo', 'The logo must be a PNG image.');
  const bytes = Buffer.from(match[1], 'base64');
  if (bytes.length > LOGO_MAX_BYTES) throw new BrandingError('invalid_logo', 'The logo is larger than 5 MB.');
  const size = pngSize(bytes);
  if (!size) throw new BrandingError('invalid_logo', 'The logo must be a PNG image.');
  if (size.width !== size.height) throw new BrandingError('invalid_logo', `The logo must be square (it is ${size.width}×${size.height}).`);
  if (size.width < LOGO_MIN_PX) throw new BrandingError('invalid_logo', `The logo must be at least ${LOGO_MIN_PX}×${LOGO_MIN_PX} pixels (it is ${size.width}×${size.width}).`);
  return bytes;
}

/** Reads a logo the Builder agent names by path (the MCP cannot send image
 *  bytes). Only an absolute path to a regular, non-symlink .png file is read,
 *  and its bytes must pass the same checks as an uploaded logo, so nothing but
 *  a valid PNG ever leaves the file. */
export function readLogoFile(raw: unknown): Buffer {
  const requested = typeof raw === 'string' ? raw.trim() : '';
  if (!requested || !path.isAbsolute(requested)) throw new BrandingError('invalid_logo', 'logoPath must be an absolute path to a PNG file.');
  if (path.extname(requested).toLowerCase() !== '.png') throw new BrandingError('invalid_logo', 'The logo must be a .png file.');
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(requested);
  } catch {
    throw new BrandingError('invalid_logo', 'The logo file could not be found.');
  }
  if (stat.isSymbolicLink() || !stat.isFile()) throw new BrandingError('invalid_logo', 'The logo must be a regular file, not a link or folder.');
  if (stat.size === 0 || stat.size > LOGO_MAX_BYTES) throw new BrandingError('invalid_logo', 'The logo must be a PNG of at most 5 MB.');
  return parseLogo(`data:image/png;base64,${fs.readFileSync(requested).toString('base64')}`);
}

/** Resolves a profile-relative path and refuses anything outside the workspace. */
function insideWorkspace(workspace: string, relative: unknown, label: string): string {
  if (typeof relative !== 'string' || !relative.trim()) throw new BrandingError('profile_unreadable', `The product profile has no ${label}.`);
  const resolved = path.resolve(workspace, relative.replace(/^\/+/, ''));
  if (!resolved.startsWith(`${workspace}${path.sep}`)) throw new BrandingError('profile_unreadable', `The product profile's ${label} points outside the source.`);
  return resolved;
}

function readProfile(workspace: string, branding: BuilderTargetBranding): { file: string; profile: ProductProfileShape } {
  const file = insideWorkspace(workspace, branding.profile, 'profile');
  try {
    const profile = JSON.parse(fs.readFileSync(file, 'utf8')) as ProductProfileShape;
    if (!profile || typeof profile !== 'object') throw new Error('not an object');
    return { file, profile };
  } catch (error) {
    throw new BrandingError('profile_unreadable', `Could not read ${branding.profile}: ${(error as Error).message}`);
  }
}

function requireBranding(target: BuilderTarget): BuilderTargetBranding {
  if (!target.branding) throw new BrandingError('unsupported', `${target.displayName} does not support changing its name and logo.`);
  return target.branding;
}

export function readAppBranding(target: BuilderTarget = activeBuilderTarget()): AppBranding {
  if (!target.branding) return { supported: false, name: null, logo: null };
  const workspace = requireDevelopWorkspace(target);
  const { profile } = readProfile(workspace, target.branding);
  const name = typeof profile.marketingName === 'string' ? profile.marketingName : null;
  let logo: string | null = null;
  try {
    const icon = insideWorkspace(workspace, profile.windows?.icon, 'windows icon');
    const bytes = fs.readFileSync(icon);
    if (bytes.length <= LOGO_MAX_BYTES && pngSize(bytes)) logo = `data:image/png;base64,${bytes.toString('base64')}`;
  } catch {
    /* no preview; the card shows a placeholder */
  }
  return { supported: true, name, logo };
}

async function run(bin: string, args: string[]): Promise<void> {
  await execFileAsync(bin, args, { timeout: 60_000 });
}

/** A 1024×1024 PNG (sips resamples) and, on macOS, an .icns built from it. */
async function renderIcons(source: Buffer, scratch: string): Promise<{ png: Buffer; icns: Buffer | null }> {
  const input = path.join(scratch, 'logo.png');
  fs.writeFileSync(input, source);
  if (process.platform !== 'darwin') return { png: source, icns: null };
  const png = path.join(scratch, 'icon.png');
  await run('/usr/bin/sips', ['-s', 'format', 'png', '-z', String(LOGO_PX), String(LOGO_PX), input, '--out', png]);
  const iconset = path.join(scratch, 'AppIcon.iconset');
  fs.mkdirSync(iconset);
  for (const size of ICNS_SIZES) {
    await run('/usr/bin/sips', ['-z', String(size), String(size), png, '--out', path.join(iconset, `icon_${size}x${size}.png`)]);
    await run('/usr/bin/sips', ['-z', String(size * 2), String(size * 2), png, '--out', path.join(iconset, `icon_${size}x${size}@2x.png`)]);
  }
  const icns = path.join(scratch, 'icon.icns');
  await run('/usr/bin/iconutil', ['-c', 'icns', iconset, '-o', icns]);
  return { png: fs.readFileSync(png), icns: fs.readFileSync(icns) };
}

/** Writes through a temp file so a crash never leaves a half-written source file. */
function writeAtomic(file: string, data: string | Buffer): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.builder-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

export interface BrandingUpdate {
  name?: unknown;
  /** data:image/png;base64 from the release studio. */
  logo?: unknown;
  /** Absolute .png path from the Builder agent; exclusive with logo. */
  logoPath?: unknown;
}

/** Applies a new name and/or logo to the active target's source. Returns the
 *  source files it changed (relative), so the caller can tell the user to sync. */
export async function updateAppBranding(update: BrandingUpdate, target: BuilderTarget = activeBuilderTarget()): Promise<{ branding: AppBranding; changed: string[] }> {
  const branding = requireBranding(target);
  const name = update.name === undefined ? null : parseAppName(update.name);
  if (update.logo != null && update.logoPath != null) throw new BrandingError('invalid_logo', 'Give either logo or logoPath, not both.');
  const logo = update.logoPath != null
    ? readLogoFile(update.logoPath)
    : update.logo == null ? null : parseLogo(update.logo);
  if (!name && !logo) throw new BrandingError('nothing_to_change', 'Change the app name or choose a logo first.');

  const workspace = requireDevelopWorkspace(target);
  const { file: profileFile, profile } = readProfile(workspace, branding);
  const next: ProductProfileShape = { ...profile, branding: { ...(profile.branding || {}) } };
  const writes: { file: string; data: string | Buffer }[] = [];

  if (name) {
    next.marketingName = name;
    next.branding!.appIconAlt = name;
    next.branding!.documentTitle = name;
  }
  if (logo) {
    const macIcon = insideWorkspace(workspace, profile.mac?.icon, 'mac icon');
    const windowsIcon = insideWorkspace(workspace, profile.windows?.icon, 'windows icon');
    const webLogo = insideWorkspace(workspace, branding.webLogo, 'web logo');
    const publicDir = path.join(workspace, 'public');
    if (!webLogo.startsWith(`${publicDir}${path.sep}`)) throw new BrandingError('profile_unreadable', 'The in-app logo must live under public/.');
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-builder-logo-'));
    try {
      const icons = await renderIcons(logo, scratch);
      writes.push({ file: windowsIcon, data: icons.png }, { file: webLogo, data: icons.png });
      if (icons.icns && macIcon.endsWith('.icns')) writes.push({ file: macIcon, data: icons.icns });
      else if (macIcon.endsWith('.png')) writes.push({ file: macIcon, data: icons.png });
    } catch (error) {
      throw new BrandingError('logo_convert_failed', `Could not convert the logo into app icons: ${(error as Error).message}`);
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true });
    }
    next.branding!.appIcon = `/${path.relative(publicDir, webLogo).split(path.sep).join('/')}`;
  }
  writes.push({ file: profileFile, data: `${JSON.stringify(next, null, 2)}\n` });

  for (const write of writes) writeAtomic(write.file, write.data);
  const changed = writes.map((write) => path.relative(workspace, write.file));
  console.info(JSON.stringify({
    event: 'builder.branding.updated',
    targetId: target.id,
    name: Boolean(name),
    logo: Boolean(logo),
    files: changed,
  }));
  return { branding: readAppBranding(target), changed };
}
