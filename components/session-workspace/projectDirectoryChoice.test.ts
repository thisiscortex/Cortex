// @ts-expect-error bun:test has no types in the Node/Electron build environment
import { describe, expect, test } from 'bun:test';
import { projectDirectoryConflictCandidates } from './projectDirectoryChoice';

describe('project directory conflict response', () => {
  test('keeps unique valid candidates for the explicit chooser', () => {
    expect(projectDirectoryConflictCandidates({
      reason: 'conflict',
      candidates: ['C:\\one', 'C:\\two', 'C:\\one', '', null],
    })).toEqual(['C:\\one', 'C:\\two']);
  });

  test('does not turn ordinary errors into a directory chooser', () => {
    expect(projectDirectoryConflictCandidates({ reason: 'missing', candidates: ['C:\\wrong'] })).toEqual([]);
    expect(projectDirectoryConflictCandidates(null)).toEqual([]);
  });
});
