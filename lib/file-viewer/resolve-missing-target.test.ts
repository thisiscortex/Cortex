const { describe, expect, test } = require('bun:test');
import {
  bareProjectFilename,
  isMissingFileError,
  resolveMissingFileTarget,
  uniqueProjectFileTarget,
} from './resolve-missing-target';

const target = {
  path: '/repo/SessionsApp.tsx',
  projectRoot: '/repo',
  line: 42,
  column: 3,
};

describe('missing bare project file recovery', () => {
  test('opens one exact basename match and preserves source location', () => {
    expect(uniqueProjectFileTarget(target, {
      entries: [
        { path: 'components/SessionsApp.tsx', kind: 'file' },
        { path: 'plans/SessionsApp.tsx.md', kind: 'file' },
        { path: 'components', kind: 'dir' },
      ],
    })).toEqual({ ...target, path: '/repo/components/SessionsApp.tsx' });
  });

  test('never guesses among duplicates or incomplete results', () => {
    expect(() => uniqueProjectFileTarget(target, { entries: [
      { path: 'components/SessionsApp.tsx', kind: 'file' },
      { path: 'fixtures/SessionsApp.tsx', kind: 'file' },
    ] })).toThrow('Multiple project files');
    expect(() => uniqueProjectFileTarget(target, {
      entries: [{ path: 'components/SessionsApp.tsx', kind: 'file' }], truncated: true,
    })).toThrow('incomplete');
    expect(uniqueProjectFileTarget(target, { entries: [] })).toBeNull();
  });

  test('fallback is limited to a bare name directly under its project root', () => {
    expect(bareProjectFilename(target)).toBe('SessionsApp.tsx');
    expect(bareProjectFilename({ path: '/repo/components/SessionsApp.tsx', projectRoot: '/repo' })).toBeNull();
    expect(bareProjectFilename({ path: '/outside/SessionsApp.tsx', projectRoot: '/repo' })).toBeNull();
    expect(bareProjectFilename({ path: '/repo/SessionsApp.tsx' })).toBeNull();
  });

  test('Windows matching is case-insensitive and keeps Windows separators', () => {
    const windows = { path: 'C:\\repo\\sessionsapp.tsx', projectRoot: 'C:\\repo', line: 7 };
    expect(uniqueProjectFileTarget(windows, {
      entries: [{ path: 'components/SessionsApp.tsx', kind: 'file' }],
    })).toEqual({ ...windows, path: 'C:\\repo\\components\\SessionsApp.tsx' });
  });

  test('async lookup keeps the abort signal and bounded query', async () => {
    const controller = new AbortController();
    let requested = '';
    const result = await resolveMissingFileTarget(target, controller.signal, async (input, init) => {
      requested = String(input);
      expect(init?.signal).toBe(controller.signal);
      return Response.json({ entries: [{ path: 'components/SessionsApp.tsx', kind: 'file' }], truncated: false });
    });
    expect(requested).toContain('cwd=%2Frepo');
    expect(requested).toContain('q=SessionsApp.tsx');
    expect(result?.path).toBe('/repo/components/SessionsApp.tsx');
  });

  test('exact targets never search for a same-name replacement', async () => {
    let fetched = false;
    const result = await resolveMissingFileTarget(
      { ...target, exactPath: true },
      new AbortController().signal,
      async () => { fetched = true; return Response.json({ entries: [] }); },
    );
    expect(result).toBeNull();
    expect(fetched).toBe(false);
  });

  test('aborted lookups cannot publish a stale project match', async () => {
    const controller = new AbortController();
    await expect(resolveMissingFileTarget(target, controller.signal, async () => {
      controller.abort();
      return Response.json({ entries: [{ path: 'components/SessionsApp.tsx', kind: 'file' }], truncated: false });
    })).rejects.toMatchObject({ name: 'AbortError' });
  });

  test('recognizes stable and legacy missing-file errors only', () => {
    expect(isMissingFileError(new Error('This file does not exist.'))).toBe(true);
    expect(isMissingFileError(new Error("ENOENT: no such file or directory, lstat '/repo/a.ts'"))).toBe(true);
    expect(isMissingFileError(new Error('Permission denied'))).toBe(false);
  });
});
