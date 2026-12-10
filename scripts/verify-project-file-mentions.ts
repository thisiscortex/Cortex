import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GET as getProjectFiles } from '../app/api/project-files/route';
import { applyMention, findMentionQuery } from '../lib/composer-mentions';
import {
  __projectFilesTestUtils,
  listProjectFiles,
  resolveAllowedProjectCwd,
  type ProjectFileDependencies,
  type ProjectFileListing,
} from '../lib/project-files';

const cleanupRoots: string[] = [];

function homeTemp(prefix: string): string {
  const directory = fs.mkdtempSync(path.join(os.homedir(), prefix));
  cleanupRoots.push(directory);
  return directory;
}

function write(root: string, relativePath: string, contents = relativePath): void {
  const target = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, contents);
}

function git(cwd: string, args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
}

async function requestProjectFiles(options: {
  cwd?: string;
  q?: string;
  limit?: number;
}): Promise<{ response: Response; body: any }> {
  const params = new URLSearchParams();
  if (options.cwd !== undefined) params.set('cwd', options.cwd);
  if (options.q !== undefined) params.set('q', options.q);
  if (options.limit !== undefined) params.set('limit', String(options.limit));
  const response = await getProjectFiles(new Request(`http://127.0.0.1/api/project-files?${params}`));
  return { response, body: await response.json() };
}

function isWithin(child: string, parent: string): boolean {
  const relative = path.relative(parent, child);
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

try {
  __projectFilesTestUtils.clearCache();

  const missing = await requestProjectFiles({});
  assert.equal(missing.response.status, 400);
  assert.equal(missing.body.error, 'Missing cwd');

  const relative = await requestProjectFiles({ cwd: 'relative/project' });
  assert.equal(relative.response.status, 400);

  const outsideCandidate = process.platform === 'win32' ? path.parse(os.homedir()).root : '/etc';
  const outside = await requestProjectFiles({ cwd: outsideCandidate });
  assert.equal(outside.response.status, 403);

  const currentWorkspace = fs.realpathSync(process.cwd());
  if (!isWithin(currentWorkspace, fs.realpathSync(os.homedir()))) {
    assert.equal(
      resolveAllowedProjectCwd(currentWorkspace, [currentWorkspace]),
      currentWorkspace,
      'a provider-known project outside home must be accepted',
    );
    assert.throws(
      () => resolveAllowedProjectCwd(currentWorkspace),
      (error: unknown) => error instanceof Error && 'status' in error && error.status === 403,
      'the same project must remain denied without provider ownership',
    );
  }

  const symlinkRoot = homeTemp('.cortex-project-files-symlink-');
  const outsideTarget = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-project-files-outside-'));
  cleanupRoots.push(outsideTarget);
  if (!isWithin(fs.realpathSync(outsideTarget), fs.realpathSync(os.homedir()))) {
    const escapeLink = path.join(symlinkRoot, 'escape');
    fs.symlinkSync(outsideTarget, escapeLink, 'dir');
    const escaped = await requestProjectFiles({ cwd: escapeLink });
    assert.equal(escaped.response.status, 403, 'a symlink resolving outside home must not be enumerable');
  }

  const missingRoot = path.join(symlinkRoot, 'missing');
  const missingRootResponse = await requestProjectFiles({ cwd: missingRoot });
  assert.equal(missingRootResponse.response.status, 200);
  assert.equal(missingRootResponse.body.error?.code, 'not_found');

  const fileRoot = path.join(symlinkRoot, 'not-a-directory.txt');
  fs.writeFileSync(fileRoot, 'file');
  const fileRootResponse = await requestProjectFiles({ cwd: fileRoot });
  assert.equal(fileRootResponse.response.status, 200);
  assert.equal(fileRootResponse.body.error?.code, 'not_a_directory');

  const repo = homeTemp('.cortex-project-files-git-');
  git(repo, ['init', '-q']);
  write(repo, '.gitignore', 'ignored.txt\n');
  write(repo, 'README.md');
  write(repo, 'src/tracked.ts');
  write(repo, 'src/deep/nested.ts');
  write(repo, 'file with space.txt');
  write(repo, 'Café menu.md');
  write(repo, 'untracked.txt');
  write(repo, 'ignored.txt');
  write(repo, 'node_modules/flood.txt');
  git(repo, ['add', '.gitignore', 'README.md', 'src/tracked.ts', 'src/deep/nested.ts', 'file with space.txt', 'Café menu.md']);

  __projectFilesTestUtils.clearCache();
  const gitListingResponse = await requestProjectFiles({ cwd: repo, q: '', limit: 200 });
  assert.equal(gitListingResponse.response.status, 200);
  const gitListing = gitListingResponse.body as ProjectFileListing;
  assert.equal(gitListing.source, 'git');
  const gitPaths = new Map(gitListing.entries.map((entry) => [entry.path, entry.kind]));
  assert.equal(gitPaths.get('README.md'), 'file');
  assert.equal(gitPaths.get('untracked.txt'), 'file');
  assert.equal(gitPaths.get('file with space.txt'), 'file');
  assert.equal(gitPaths.get('Café menu.md'), 'file');
  assert.equal(gitPaths.get('src'), 'dir');
  assert.equal(gitPaths.get('src/tracked.ts'), 'file');
  assert.equal(gitPaths.has('ignored.txt'), false);
  assert.equal(Array.from(gitPaths.keys()).some((entry) => entry.startsWith('node_modules')), false);

  __projectFilesTestUtils.clearCache();
  const nestedResponse = await requestProjectFiles({ cwd: path.join(repo, 'src'), q: '', limit: 200 });
  const nestedListing = nestedResponse.body as ProjectFileListing;
  assert.equal(nestedListing.source, 'git');
  assert.ok(nestedListing.entries.some((entry) => entry.path === 'tracked.ts'));
  assert.ok(nestedListing.entries.some((entry) => entry.path === 'deep/nested.ts'));
  assert.equal(nestedListing.entries.some((entry) => entry.path.startsWith('src/')), false);

  const traversalQuery = await requestProjectFiles({ cwd: repo, q: '../../etc/passwd', limit: 200 });
  assert.equal(traversalQuery.response.status, 200);
  assert.deepEqual(traversalQuery.body.entries, []);

  const defaultLimit = await requestProjectFiles({ cwd: repo, q: '' });
  assert.ok(defaultLimit.body.entries.length > 1, 'omitting limit must use the 200-entry default');

  const limited = await requestProjectFiles({ cwd: repo, q: '', limit: 1 });
  assert.equal(limited.body.entries.length, 1);
  assert.equal(limited.body.truncated, true);

  const walkRoot = homeTemp('.cortex-project-files-walk-');
  write(walkRoot, 'visible.txt');
  write(walkRoot, 'actual/inside.txt');
  write(walkRoot, 'node_modules/hidden.txt');
  write(walkRoot, '.git/hidden.txt');
  let symlinkCreated = false;
  try {
    fs.symlinkSync(path.join(walkRoot, 'actual'), path.join(walkRoot, 'linked'), 'dir');
    symlinkCreated = true;
  } catch {
    // Windows may require Developer Mode or elevation to create symlinks.
  }

  __projectFilesTestUtils.clearCache();
  const walkResponse = await requestProjectFiles({ cwd: walkRoot, q: '', limit: 200 });
  const walkListing = walkResponse.body as ProjectFileListing;
  assert.equal(walkListing.source, 'walk');
  assert.ok(walkListing.entries.some((entry) => entry.path === 'visible.txt'));
  assert.equal(walkListing.entries.some((entry) => entry.path.startsWith('node_modules')), false);
  assert.equal(walkListing.entries.some((entry) => entry.path.startsWith('.git')), false);
  if (symlinkCreated) {
    assert.ok(walkListing.entries.some((entry) => entry.path === 'linked'));
    assert.equal(walkListing.entries.some((entry) => entry.path.startsWith('linked/')), false);
  }

  if (process.getuid?.() !== 0 && process.platform !== 'win32') {
    const lockedSubdirectory = path.join(walkRoot, 'locked');
    write(walkRoot, 'locked/secret.txt');
    fs.chmodSync(lockedSubdirectory, 0o000);
    try {
      __projectFilesTestUtils.clearCache();
      const partialResponse = await requestProjectFiles({ cwd: walkRoot, q: '', limit: 200 });
      assert.equal(partialResponse.response.status, 200);
      assert.equal(partialResponse.body.warning?.code, 'partial');
      assert.ok(partialResponse.body.warning?.skipped >= 1);
      assert.ok(partialResponse.body.entries.some((entry: { path: string }) => entry.path === 'visible.txt'));
    } finally {
      fs.chmodSync(lockedSubdirectory, 0o700);
    }

    const lockedRoot = homeTemp('.cortex-project-files-locked-');
    write(lockedRoot, 'secret.txt');
    fs.chmodSync(lockedRoot, 0o000);
    try {
      __projectFilesTestUtils.clearCache();
      const deniedResponse = await requestProjectFiles({ cwd: lockedRoot, q: '', limit: 200 });
      assert.equal(deniedResponse.response.status, 200);
      assert.equal(deniedResponse.body.error?.code, 'permission_denied');
    } finally {
      fs.chmodSync(lockedRoot, 0o700);
    }
  }

  const gitRunner = (cwd: string) => git(cwd, [
    '-c', 'core.quotePath=false',
    'ls-files', '--cached', '--others', '--exclude-standard', '-z',
  ]);
  let gitCalls = 0;
  const cacheDependencies: ProjectFileDependencies = {
    runGit: (cwd) => {
      gitCalls += 1;
      return gitRunner(cwd);
    },
  };
  __projectFilesTestUtils.clearCache();
  await listProjectFiles(repo, '', 200, cacheDependencies);
  await listProjectFiles(repo, 'src', 200, cacheDependencies);
  assert.equal(gitCalls, 1, 'successive filters inside the TTL must share one git enumeration');

  gitCalls = 0;
  __projectFilesTestUtils.clearCache();
  await Promise.all(Array.from({ length: 5 }, () => listProjectFiles(repo, '', 200, cacheDependencies)));
  assert.equal(gitCalls, 1, 'concurrent listings must share one in-flight enumeration');

  const failureRoot = homeTemp('.cortex-project-files-failure-cache-');
  let now = 1_000;
  let readCalls = 0;
  const denied = Object.assign(new Error('denied'), { code: 'EPERM' });
  const failureDependencies: ProjectFileDependencies = {
    now: () => now,
    runGit: () => { throw new Error('not a repository'); },
    readDirectory: () => {
      readCalls += 1;
      throw denied;
    },
  };
  __projectFilesTestUtils.clearCache();
  const firstFailure = await listProjectFiles(failureRoot, '', 200, failureDependencies);
  const cachedFailure = await listProjectFiles(failureRoot, 'next', 200, failureDependencies);
  assert.equal(firstFailure.error?.code, 'permission_denied');
  assert.equal(cachedFailure.error?.code, 'permission_denied');
  assert.equal(readCalls, 1, 'permission failures must be cached briefly');
  now += 2_001;
  await listProjectFiles(failureRoot, '', 200, failureDependencies);
  assert.equal(readCalls, 2, 'permission failures must be retried after the short failure TTL');

  let timeoutClock = 0;
  __projectFilesTestUtils.clearCache();
  const timeoutListing = await listProjectFiles(failureRoot, '', 200, {
    runGit: () => { throw new Error('not a repository'); },
    now: () => {
      timeoutClock += 2_100;
      return timeoutClock;
    },
  });
  assert.equal(timeoutListing.error?.code, 'timeout');

  assert.deepEqual(findMentionQuery('@', 1), { start: 0, end: 1, query: '' });
  assert.deepEqual(findMentionQuery('hello @li', 9), { start: 6, end: 9, query: 'li' });
  assert.equal(findMentionQuery('me@example.com', 'me@example.com'.length), null);
  assert.equal(findMentionQuery('left-pad@2', 'left-pad@2'.length), null);
  const beforeMore = '@lib/goals.ts more text'.indexOf(' more');
  assert.deepEqual(findMentionQuery('@lib/goals.ts more text', beforeMore), {
    start: 0,
    end: beforeMore,
    query: 'lib/goals.ts',
  });
  assert.deepEqual(findMentionQuery('hello @lib/goals.ts', 'hello @lib'.length), {
    start: 6,
    end: 'hello @lib'.length,
    query: 'lib',
  });

  const fileMention = applyMention('@li', { start: 0, end: 3, query: 'li' }, { path: 'lib/goals.ts', kind: 'file' });
  assert.deepEqual(fileMention, { text: '@lib/goals.ts ', caret: 14 });
  const folderMention = applyMention('@li', { start: 0, end: 3, query: 'li' }, { path: 'lib', kind: 'dir' });
  assert.deepEqual(folderMention, { text: '@lib/', caret: 5 });
  const middleMention = applyMention(
    'Please inspect @li before send',
    { start: 15, end: 18, query: 'li' },
    { path: 'lib/goals.ts', kind: 'file' },
  );
  assert.equal(middleMention.text, 'Please inspect @lib/goals.ts before send');
  assert.equal(middleMention.caret, 'Please inspect @lib/goals.ts'.length);

  const chatSource = fs.readFileSync(path.join(process.cwd(), 'components', 'chat', 'composer', 'ChatComposer.tsx'), 'utf8');
  assert.match(chatSource, /if \(e\.nativeEvent\.isComposing\) return;/);
  assert.ok(
    chatSource.indexOf('if (e.nativeEvent.isComposing) return;') < chatSource.indexOf("if (showSlashMenu && (e.key === 'ArrowDown'"),
    'IME composition must be guarded before every menu/send keyboard branch',
  );
  assert.match(chatSource, /mentionRequestSeqRef/);
  assert.match(chatSource, /new AbortController\(\)/);
  assert.match(chatSource, /openFilesAndFoldersSettings/);
  assert.match(chatSource, /const showMentionCwdPrompt = !!mentionRange && !composerCwd && !!onCwdChange;/);
  assert.match(chatSource, /t\('chooseAWorkingDirectory'\)/);
  const englishMessages = fs.readFileSync(path.join(process.cwd(), 'messages', 'en.json'), 'utf8');
  assert.match(englishMessages, /"chooseAWorkingDirectory"\s*:\s*"Choose a working directory"/);
  assert.match(chatSource, /showMentionMenu && showMentionCwdPrompt && \(e\.key === 'Tab' \|\| e\.key === 'Enter'\)/);

  const preloadSource = fs.readFileSync(path.join(process.cwd(), 'electron', 'preload.js'), 'utf8');
  const mainSource = fs.readFileSync(path.join(process.cwd(), 'electron', 'main.js'), 'utf8');
  const packageSource = fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf8');
  assert.match(preloadSource, /openFilesAndFoldersSettings/);
  assert.match(mainSource, /Privacy_FilesAndFolders/);
  for (const usageKey of [
    'NSDesktopFolderUsageDescription',
    'NSDocumentsFolderUsageDescription',
    'NSDownloadsFolderUsageDescription',
    'NSRemovableVolumesUsageDescription',
    'NSNetworkVolumesUsageDescription',
    'NSFileProviderDomainUsageDescription',
  ]) {
    assert.ok(packageSource.includes(usageKey), `packaging metadata is missing ${usageKey}`);
  }

  console.log('project file mention verification passed');
} finally {
  __projectFilesTestUtils.clearCache();
  for (const root of cleanupRoots.reverse()) {
    try { fs.chmodSync(root, 0o700); } catch {}
    fs.rmSync(root, { recursive: true, force: true });
  }
}
