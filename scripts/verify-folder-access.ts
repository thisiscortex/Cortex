import assert from 'node:assert/strict';
import {
  FOLDER_ACCESS_DENIED_CODE,
  folderAccessSettingsPane,
  isFolderAccessDeniedError,
  isOperationNotPermittedText,
  protectedFolderArea,
} from '../lib/folder-access/area';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  checkFolderAccess,
  FOLDER_ACCESS_DENY_OVERRIDE_ENV,
  overrideDeniesFolder,
  resetFolderAccessState,
  type FolderAccessDeps,
} from '../lib/folder-access/check';
import { folderAccessDeniedPayload, folderAccessFailure, folderAccessSendBlock } from '../lib/folder-access/errors';
import { isLikelyLocalFixableError } from '../lib/fixable-error';
import en from '../messages/en.json';
import vi from '../messages/vi.json';
import fr from '../messages/fr.json';

let passed = 0;
const ok = (name: string, fn: () => void | Promise<void>) => Promise.resolve(fn()).then(() => { passed++; console.log(`ok - ${name}`); });

const HOME = '/Users/tester';
function errno(code: string): NodeJS.ErrnoException {
  return Object.assign(new Error(`${code}: fake`), { code });
}

function deps(over: Partial<FolderAccessDeps> & { probes?: string[] } = {}): Partial<FolderAccessDeps> {
  const probes = over.probes ?? [];
  return {
    platform: 'darwin',
    home: HOME,
    realpath: async (target) => target,
    probe: async (target) => { probes.push(target); },
    ...over,
  };
}

async function main() {
  await ok('classifies protected areas from the home directory', () => {
    assert.equal(protectedFolderArea(`${HOME}/Downloads/Cortex utility questions`, HOME), 'downloads');
    assert.equal(protectedFolderArea(`${HOME}/Downloads`, HOME), 'downloads');
    assert.equal(protectedFolderArea(`${HOME}/desktop/x`, HOME), 'desktop');
    assert.equal(protectedFolderArea(`${HOME}/Documents/`, HOME), 'documents');
    assert.equal(protectedFolderArea(`${HOME}/Library/Mobile Documents/com~apple~CloudDocs/p`, HOME), 'icloud');
    assert.equal(protectedFolderArea(`${HOME}/Library/CloudStorage/Dropbox/p`, HOME), 'cloud-storage');
    assert.equal(protectedFolderArea('/Volumes/USB/p', HOME), 'volume');
  });

  await ok('leaves ordinary folders unclassified', () => {
    assert.equal(protectedFolderArea(`${HOME}/w3i-custom`, HOME), null);
    assert.equal(protectedFolderArea(`${HOME}/DownloadsArchive/p`, HOME), null);
    assert.equal(protectedFolderArea(HOME, HOME), null);
    assert.equal(protectedFolderArea('/tmp/x', HOME), null);
    assert.equal(protectedFolderArea('relative/Downloads', HOME), null);
    assert.equal(protectedFolderArea(undefined, HOME), null);
  });

  await ok('renderer classification works without the home directory', () => {
    assert.equal(protectedFolderArea('/Users/someone/Downloads/p'), 'downloads');
    assert.equal(protectedFolderArea('/Users/someone/projects/p'), null);
  });

  await ok('maps areas to the right settings pane', () => {
    assert.equal(folderAccessSettingsPane('downloads'), 'files-and-folders');
    assert.equal(folderAccessSettingsPane('volume'), 'full-disk-access');
    assert.equal(folderAccessSettingsPane('icloud'), 'full-disk-access');
  });

  await ok('recognizes a refused send by its code only', () => {
    assert.ok(isFolderAccessDeniedError(Object.assign(new Error('x'), { code: FOLDER_ACCESS_DENIED_CODE })));
    assert.ok(!isFolderAccessDeniedError(new Error('Operation not permitted (os error 1)')));
    assert.ok(!isFolderAccessDeniedError(null));
  });

  await ok('recognizes the bare EPERM a CLI reports', () => {
    assert.ok(isOperationNotPermittedText('Operation not permitted (os error 1)'));
    assert.ok(isOperationNotPermittedText('EPERM: operation not permitted, open x'));
    assert.ok(!isOperationNotPermittedText('Permission denied (os error 13)'));
    assert.ok(!isOperationNotPermittedText('No such file (os error 2)'));
  });

  await ok('does not probe outside protected areas or off macOS', async () => {
    resetFolderAccessState();
    const probes: string[] = [];
    assert.equal((await checkFolderAccess(`${HOME}/w3i-custom`, { deps: deps({ probes }) })).status, 'ok');
    assert.equal((await checkFolderAccess(`${HOME}/Downloads/p`, { deps: deps({ probes, platform: 'linux' }) })).status, 'ok');
    assert.equal((await checkFolderAccess('', { deps: deps({ probes }) })).status, 'ok');
    assert.deepEqual(probes, []);
  });

  await ok('reports EPERM and EACCES as denied, ENOENT as missing', async () => {
    resetFolderAccessState();
    const denied = await checkFolderAccess(`${HOME}/Downloads/p`, { deps: deps({ probe: async () => { throw errno('EPERM'); } }) });
    assert.deepEqual(denied, { status: 'denied', area: 'downloads', path: `${HOME}/Downloads/p` });
    assert.equal((await checkFolderAccess(`${HOME}/Desktop/p`, { deps: deps({ probe: async () => { throw errno('EACCES'); } }) })).status, 'denied');
    assert.equal((await checkFolderAccess(`${HOME}/Desktop/q`, { deps: deps({ probe: async () => { throw errno('ENOENT'); } }) })).status, 'missing');
    assert.equal((await checkFolderAccess(`${HOME}/Desktop/r`, { deps: deps({ probe: async () => { throw errno('EIO'); } }) })).status, 'unknown');
  });

  await ok('classifies the symlink target, not the link', async () => {
    resetFolderAccessState();
    const result = await checkFolderAccess(`${HOME}/projects/link`, {
      deps: deps({ realpath: async () => `${HOME}/Documents/real`, probe: async () => { throw errno('EPERM'); } }),
    });
    assert.equal(result.status, 'denied');
    assert.equal(result.area, 'documents');
    assert.equal(result.path, `${HOME}/Documents/real`);
  });

  await ok('never caches: a grant or revocation shows on the next check', async () => {
    resetFolderAccessState();
    let allow = false;
    const probes: string[] = [];
    const d = deps({ probes, probe: async (t) => { probes.push(t); if (!allow) throw errno('EPERM'); } });
    assert.equal((await checkFolderAccess(`${HOME}/Downloads/p`, { deps: d })).status, 'denied');
    allow = true;
    assert.equal((await checkFolderAccess(`${HOME}/Downloads/p`, { deps: d })).status, 'ok');
    allow = false;
    assert.equal((await checkFolderAccess(`${HOME}/Downloads/p`, { deps: d })).status, 'denied', 'revocation right after ok');
    assert.equal(probes.length, 3);
  });

  await ok('shares one probe between concurrent checks and times out to pending', async () => {
    resetFolderAccessState();
    let release!: () => void;
    let calls = 0;
    const d = deps({ probe: () => { calls++; return new Promise<void>((resolve) => { release = resolve; }); } });
    const passive = checkFolderAccess(`${HOME}/Documents/p`, { deps: d, timeoutMs: 10 });
    const send = checkFolderAccess(`${HOME}/Documents/p`, { deps: d, timeoutMs: 5_000 });
    assert.equal((await passive).status, 'pending', 'a passive check does not wait on the macOS prompt');
    release();
    assert.equal((await send).status, 'ok', 'the send sees the answered prompt');
    assert.equal(calls, 1, 'one probe for both checks');
  });

  await ok('builds the actionable payload', () => {
    const payload = folderAccessDeniedPayload({ path: `${HOME}/Downloads/Cortex utility questions`, area: 'downloads' }, 'W3I');
    assert.equal(payload.code, FOLDER_ACCESS_DENIED_CODE);
    assert.deepEqual(payload.folderAccess, { path: `${HOME}/Downloads/Cortex utility questions`, area: 'downloads' });
    assert.match(payload.error, /blocking W3I from reading the session folder "Cortex utility questions" in your Downloads folder/);
    assert.match(payload.error, /Files and Folders, open W3I and turn on Downloads Folder/);
    assert.match(folderAccessDeniedPayload({ path: '/Volumes/USB/p', area: 'volume' }, 'W3I').error, /Full Disk Access, turn on W3I/);
  });

  await ok('send preflight blocks only a denied protected folder', async () => {
    resetFolderAccessState();
    assert.equal((await folderAccessSendBlock(`${HOME}/Downloads/p`, deps({ probe: async () => { throw errno('EPERM'); } })))?.code, FOLDER_ACCESS_DENIED_CODE);
    assert.equal(await folderAccessSendBlock(`${HOME}/Downloads/q`, deps()), null);
    assert.equal(await folderAccessSendBlock(`${HOME}/Downloads/r`, deps({ probe: async () => { throw errno('ENOENT'); } })), null);
  });

  await ok('maps a late bare EPERM only when macOS is the cause', async () => {
    resetFolderAccessState();
    const failing = deps({ probe: async () => { throw errno('EPERM'); } });
    const late = new Error('Operation not permitted (os error 1)');
    assert.equal((await folderAccessFailure(late, `${HOME}/Downloads/p`, failing))?.code, FOLDER_ACCESS_DENIED_CODE);
    assert.equal(await folderAccessFailure(new Error('model overloaded'), `${HOME}/Downloads/p`, failing), null);
    assert.equal(await folderAccessFailure(late, `${HOME}/w3i-custom`, failing), null, 'not a protected folder');
    assert.equal(await folderAccessFailure(late, `${HOME}/Downloads/ok`, deps()), null, 'folder is readable: not a TCC failure');
    assert.equal(await folderAccessFailure(late, null, failing), null);
  });

  await ok('a blocked folder is not offered to the AI repair flow', () => {
    assert.equal(isLikelyLocalFixableError({ code: FOLDER_ACCESS_DENIED_CODE, message: 'macOS is blocking W3I (EPERM)' }), false);
    assert.equal(isLikelyLocalFixableError({ code: 'EPERM', message: 'EPERM: operation not permitted' }), true, 'other EPERMs keep their repair offer');
  });

  await ok('the deny override is dev-only and matches folder prefixes', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'folder-access-'));
    const file = path.join(dir, 'deny.txt');
    fs.writeFileSync(file, `${HOME}/Documents/blocked/\n\n`);
    const env = { NODE_ENV: 'development', [FOLDER_ACCESS_DENY_OVERRIDE_ENV]: file };
    assert.ok(overrideDeniesFolder(`${HOME}/Documents/blocked`, env));
    assert.ok(overrideDeniesFolder(`${HOME}/Documents/blocked/sub`, env));
    assert.ok(!overrideDeniesFolder(`${HOME}/Documents/blockedness`, env));
    assert.ok(!overrideDeniesFolder(`${HOME}/Documents/blocked`, { ...env, NODE_ENV: 'production' }), 'ignored in production');
    assert.ok(!overrideDeniesFolder(`${HOME}/Documents/blocked`, { NODE_ENV: 'development' }));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  await ok('every locale has the folder access strings', () => {
    const keys = Object.keys(en.folderAccess).sort();
    assert.ok(keys.length > 0);
    assert.deepEqual(Object.keys(vi.folderAccess).sort(), keys);
    assert.deepEqual(Object.keys(fr.folderAccess).sort(), keys);
  });

  console.log(`\n${passed} folder access checks passed`);
}

main().catch((error) => { console.error(error); process.exit(1); });
