const { expect, test } = require('bun:test');
import { projectRootForFileRead, resolveFileTarget } from './targets';

test('file locations preserve spaces, Unicode, Windows drives and line/column', () => {
  expect(resolveFileTarget('file:///tmp/my%20report.ts:12:4')).toEqual({ path: '/tmp/my report.ts', line: 12, column: 4 });
  expect(resolveFileTarget('file:///C:/Users/me/hello%20world.cpp:3')).toEqual({ path: 'C:/Users/me/hello world.cpp', line: 3 });
  expect(resolveFileTarget('C:\\work\\src\\main.rs:4:2')).toEqual({ path: 'C:\\work\\src\\main.rs', line: 4, column: 2 });
  expect(resolveFileTarget('~/notes/Café.md')).toEqual({ path: '~/notes/Café.md' });
  expect(resolveFileTarget('../docs/report.md', '/tmp/project')).toEqual({ path: '/tmp/project/../docs/report.md' });
  expect(resolveFileTarget('Dockerfile', '/tmp/project')).toEqual({ path: '/tmp/project/Dockerfile' });
});

test('relative inline code requires an explicit file-like name and a cwd', () => {
  expect(resolveFileTarget('src/main.cpp:42', '/tmp/project', { inline: true })).toEqual({ path: '/tmp/project/src/main.cpp', line: 42 });
  expect(resolveFileTarget('SessionsApp.tsx:42:3', '/tmp/project', { inline: true, projectRoot: '/tmp/project' })).toEqual({
    path: '/tmp/project/SessionsApp.tsx', line: 42, column: 3, projectRoot: '/tmp/project',
  });
  expect(resolveFileTarget('.gitignore', '/tmp/project', { inline: true })).toEqual({ path: '/tmp/project/.gitignore' });
  expect(resolveFileTarget('archive.2026', '/tmp/project', { inline: true })).toEqual({ path: '/tmp/project/archive.2026' });
  for (const text of [
    'npm install', 'const x = 1', '/review', 'README', '#heading',
    'aee89688..1b6e7bb1', 'aee89688...1b6e7bb1', 'main..feature',
  ]) {
    expect(resolveFileTarget(text, '/tmp/project', { inline: true })).toBeNull();
  }
  expect(resolveFileTarget('aee89688..1b6e7bb1', '/tmp/project')).toEqual({
    path: '/tmp/project/aee89688..1b6e7bb1',
  });
  expect(resolveFileTarget('src/main.cpp')).toBeNull();
});

test('nested Markdown keeps document links relative and inline paths project-relative', () => {
  expect(resolveFileTarget('baseline/README.md', '/repo/plans/file-viewer', { projectRoot: '/repo' })).toEqual({
    path: '/repo/plans/file-viewer/baseline/README.md', projectRoot: '/repo',
  });
  expect(resolveFileTarget('docs/FEATURES.md', '/repo', { inline: true, projectRoot: '/repo' })).toEqual({
    path: '/repo/docs/FEATURES.md', projectRoot: '/repo',
  });
  expect(resolveFileTarget('docs/', '/repo/plans/file-viewer', { projectRoot: '/repo' })).toBeNull();
  expect(resolveFileTarget('README.md', '/', { projectRoot: '/' })).toEqual({ path: '/README.md', projectRoot: '/' });
  expect(resolveFileTarget('README.md', 'C:\\', { projectRoot: 'C:\\' })).toEqual({ path: 'C:\\README.md', projectRoot: 'C:\\' });
  expect(projectRootForFileRead('C:\\Projects\\repo\\components\\App.tsx', 'C:\\Projects\\repo')).toBe('C:\\Projects\\repo');
  expect(projectRootForFileRead('c:/projects/repo/App.tsx', 'C:\\Projects\\repo')).toBe('C:\\Projects\\repo');
  expect(projectRootForFileRead('C:\\Projects\\repo-other\\App.tsx', 'C:\\Projects\\repo')).toBeUndefined();
  expect(projectRootForFileRead('C:\\Users\\me\\outside.tsx', 'C:\\Projects\\repo')).toBeUndefined();
});

test('remote, malformed and unsafe file targets remain inert', () => {
  for (const text of ['https://example.com/a.ts', 'mailto:me@example.com', 'javascript:alert(1)', 'file://remote/tmp/file.ts', 'file://%zz', '/tmp/%00file', '/tmp/bad\nfile', '//server/share.ts', '/api/local-file?path=x', '/tmp/code.ts:0']) {
    expect(resolveFileTarget(text, '/tmp/project')).toBeNull();
  }
});
