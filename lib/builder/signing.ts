// Developer ID signing and notarization for macOS releases.
//
// A signed release needs three things on this Mac: a "Developer ID Application"
// identity in the Keychain, the notarization settings file (notary.env) plus the
// App Store Connect API key (.p8), and Apple's `notarytool`. The user picks the
// two files individually; Builder keeps its own owner-only copy of them, so a
// moved or deleted original cannot break a later release. Without them Builder
// simply builds an unsigned app.
//
// Secrets never leave this module: the key's contents are checked for the PEM
// header and written to disk, never returned, logged, or shown to an agent.

import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { writePrivateStateFile } from '../private-state';
import {
  BUILDER_DIR,
  bumpRevision,
  signingDirectoryShape,
  updateBuilderConfig,
  validSigningDirectory,
} from './store';

const STAGED_DIRECTORY = path.join(BUILDER_DIR, 'signing');
const STAGED_NOTARY_ENV = path.join(STAGED_DIRECTORY, 'notary.env');
const STAGED_AUTH_KEY = path.join(STAGED_DIRECTORY, 'AuthKey.p8');
const MAX_NOTARY_ENV_BYTES = 16 * 1024;
const MAX_AUTH_KEY_BYTES = 16 * 1024;
const SAFE_VALUE = /^[A-Za-z0-9_-]{4,64}$/;

export interface SigningStatus {
  /** Signing and notarization only exist on macOS. */
  supported: boolean;
  folder: { configured: boolean; name: string | null };
  files: { notaryEnv: boolean; authKey: boolean; keyId: string | null };
  /** Names of "Developer ID Application" identities in the Keychain. */
  identities: string[];
  notarytool: boolean;
  /** True when every prerequisite for a signed release is in place. */
  ready: boolean;
  /** What is still missing, in plain words. Empty when ready. */
  missing: string[];
  requirements: string[];
}

const REQUIREMENTS = [
  'A "Developer ID Application" certificate installed in your macOS Keychain (Apple Developer account).',
  'Your notarization settings file (notary.env) and App Store Connect API key (the .p8 file).',
  'Xcode command line tools, which provide Apple notarytool.',
];

function developerIdentities(): string[] {
  try {
    const output = execFileSync('/usr/bin/security', ['find-identity', '-v', '-p', 'codesigning'], {
      encoding: 'utf8',
      timeout: 10_000,
    });
    return output
      .split('\n')
      .map((line) => /"(Developer ID Application:[^"]+)"/.exec(line)?.[1])
      .filter((name): name is string => Boolean(name));
  } catch {
    return [];
  }
}

function notarytoolAvailable(): boolean {
  try {
    execFileSync('/usr/bin/xcrun', ['--find', 'notarytool'], { stdio: 'ignore', timeout: 10_000 });
    return true;
  } catch {
    return false;
  }
}

function parseEnvFile(text: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    values[match[1]] = match[2].trim().replace(/^(['"])(.*)\1$/, '$2');
  }
  return values;
}

function stagedNotaryValues(): Record<string, string> {
  try {
    return parseEnvFile(fs.readFileSync(STAGED_NOTARY_ENV, 'utf8'));
  } catch {
    return {};
  }
}

function isFile(filePath: string): boolean {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

/** Reads a user-chosen file, refusing anything but a small regular file. */
function readChosenFile(raw: unknown, label: string, maxBytes: number): { text: string; directory: string } {
  const requested = typeof raw === 'string' ? raw.trim() : '';
  if (!requested || !path.isAbsolute(requested)) throw new Error(`Choose the ${label} file.`);
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(requested);
  } catch {
    throw new Error(`The ${label} file could not be found.`);
  }
  if (stat.isSymbolicLink() || !stat.isFile()) throw new Error(`The ${label} must be a regular file.`);
  if (stat.size === 0 || stat.size > maxBytes) throw new Error(`The ${label} file is not the expected size.`);
  return { text: fs.readFileSync(requested, 'utf8'), directory: path.dirname(requested) };
}

function stageNotaryEnv(raw: unknown): { p8Hint: string | null; directory: string } {
  const { text, directory } = readChosenFile(raw, 'notary.env', MAX_NOTARY_ENV_BYTES);
  const values = parseEnvFile(text);
  const keyId = values.NOTARY_KEY_ID || '';
  const issuerId = values.NOTARY_ISSUER_ID || '';
  const missing = [!keyId && 'NOTARY_KEY_ID', !issuerId && 'NOTARY_ISSUER_ID'].filter(Boolean);
  if (missing.length) throw new Error(`That notary.env is missing ${missing.join(' and ')}.`);
  if (!SAFE_VALUE.test(keyId) || !SAFE_VALUE.test(issuerId)) {
    throw new Error('NOTARY_KEY_ID or NOTARY_ISSUER_ID has an unexpected format.');
  }
  // The staged copy always points at the staged key, wherever the original did.
  writePrivateStateFile(
    STAGED_NOTARY_ENV,
    `NOTARY_P8=AuthKey.p8\nNOTARY_KEY_ID=${keyId}\nNOTARY_ISSUER_ID=${issuerId}\n`,
  );
  return { p8Hint: values.NOTARY_P8 || null, directory };
}

function stageAuthKey(raw: unknown): void {
  const { text } = readChosenFile(raw, 'API key (.p8)', MAX_AUTH_KEY_BYTES);
  if (!/^\s*-----BEGIN PRIVATE KEY-----/.test(text)) {
    throw new Error('That file is not an App Store Connect API key (.p8).');
  }
  writePrivateStateFile(STAGED_AUTH_KEY, text.endsWith('\n') ? text : `${text}\n`);
}

/** When only notary.env was chosen, find the key it refers to next to it. */
function siblingAuthKey(p8Hint: string | null, directory: string): string | null {
  const candidates: string[] = [];
  if (p8Hint) {
    candidates.push(path.isAbsolute(p8Hint) ? p8Hint : path.join(directory, p8Hint.replace(/^signing\//, '')));
  }
  candidates.push(path.join(directory, 'AuthKey.p8'));
  try {
    const p8Files = fs.readdirSync(directory).filter((name) => name.endsWith('.p8'));
    if (p8Files.length === 1) candidates.push(path.join(directory, p8Files[0]));
  } catch {
    /* directory unreadable: no sibling key */
  }
  return candidates.find(isFile) || null;
}

export function signingStatus(): SigningStatus {
  const supported = process.platform === 'darwin';
  const folder = signingDirectoryShape();
  const identities = supported ? developerIdentities() : [];
  const notarytool = supported ? notarytoolAvailable() : false;
  const values = stagedNotaryValues();
  const files = {
    notaryEnv: isFile(STAGED_NOTARY_ENV),
    authKey: isFile(STAGED_AUTH_KEY),
    keyId: values.NOTARY_KEY_ID || null,
  };
  const missing: string[] = [];
  if (!supported) missing.push('Signing is only available on macOS');
  else {
    if (!identities.length) missing.push('a Developer ID Application certificate in your Keychain');
    if (!files.notaryEnv && !folder.configured) missing.push('your notary.env file');
    if (!files.authKey && !folder.configured) missing.push('your API key (.p8) file');
    if (!notarytool) missing.push('Xcode command line tools (notarytool)');
  }
  return {
    supported,
    folder,
    files,
    identities,
    notarytool,
    ready: supported && folder.configured && identities.length > 0 && notarytool,
    missing,
    requirements: REQUIREMENTS,
  };
}

export interface SigningSelection {
  notaryEnv?: unknown;
  authKey?: unknown;
}

/** Stages the files the user chose. Either may come first; the folder counts as
 *  configured once both are in place. */
export function selectSigningFiles(input: SigningSelection): SigningStatus {
  if (process.platform !== 'darwin') throw new Error('Developer ID signing is only available on macOS');
  const wantsEnv = input.notaryEnv !== undefined && input.notaryEnv !== null && input.notaryEnv !== '';
  const wantsKey = input.authKey !== undefined && input.authKey !== null && input.authKey !== '';
  if (!wantsEnv && !wantsKey) throw new Error('Choose your notary.env or API key (.p8) file.');
  if (wantsKey) stageAuthKey(input.authKey);
  if (wantsEnv) {
    const { p8Hint, directory } = stageNotaryEnv(input.notaryEnv);
    // The key may sit beside notary.env; save the user a second pick.
    if (!wantsKey && !isFile(STAGED_AUTH_KEY)) {
      const sibling = siblingAuthKey(p8Hint, directory);
      if (sibling) {
        try {
          stageAuthKey(sibling);
        } catch {
          /* not a usable key: the user is asked to choose one */
        }
      }
    }
  }
  updateBuilderConfig({ signingDirectory: STAGED_DIRECTORY });
  bumpRevision();
  return signingStatus();
}

export type SigningFileKind = 'notaryEnv' | 'authKey';

/** Removes Builder's copy of one signing file, or of both when no kind is
 *  given, and forgets the folder once neither copy is left. The user's
 *  originals are untouched. The Keychain certificate is not Builder's to remove. */
export function clearSigningFiles(kind?: unknown): SigningStatus {
  if (kind !== undefined && kind !== 'notaryEnv' && kind !== 'authKey') {
    throw new Error('Unknown signing file');
  }
  const targets = kind === 'notaryEnv' ? [STAGED_NOTARY_ENV] : kind === 'authKey' ? [STAGED_AUTH_KEY] : [STAGED_NOTARY_ENV, STAGED_AUTH_KEY];
  for (const staged of targets) {
    try {
      fs.rmSync(staged, { force: true });
    } catch {
      /* already gone */
    }
  }
  if (!isFile(STAGED_NOTARY_ENV) && !isFile(STAGED_AUTH_KEY)) updateBuilderConfig({ signingDirectory: '' });
  bumpRevision();
  return signingStatus();
}

export { validSigningDirectory };
