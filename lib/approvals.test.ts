// @ts-expect-error Bun supplies this module only to the fixture runner.
import { afterAll, afterEach, beforeEach, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  adoptRememberedApprovals,
  approvalsStoreReadsForTests,
  clearRememberedApprovals,
  isAllowed,
  remember,
  resetApprovalsCacheForTests,
  setApprovalsFileForTests,
} from './approvals';
import { SETTINGS_FILE } from './paths';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-approvals-test-'));
const approvalsFile = path.join(dir, 'approvals.json');

beforeEach(() => {
  fs.rmSync(approvalsFile, { force: true });
  setApprovalsFileForTests(approvalsFile);
});

afterEach(() => {
  resetApprovalsCacheForTests();
  fs.rmSync(approvalsFile, { force: true });
});

afterAll(() => {
  setApprovalsFileForTests(path.join(path.dirname(SETTINGS_FILE), 'approvals.json'));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('remember then isAllowed round-trips', () => {
  expect(isAllowed('s1', 'sig-a')).toBe(false);
  remember('s1', 'sig-a');
  expect(isAllowed('s1', 'sig-a')).toBe(true);
  expect(isAllowed('s1', 'sig-b')).toBe(false);
  expect(isAllowed('s2', 'sig-a')).toBe(false);
});

test('external edits are picked up without a restart', () => {
  remember('s1', 'sig-a');
  expect(isAllowed('s1', 'sig-a')).toBe(true);
  fs.writeFileSync(approvalsFile, JSON.stringify({ s1: ['sig-b'] }));
  expect(isAllowed('s1', 'sig-a')).toBe(false);
  expect(isAllowed('s1', 'sig-b')).toBe(true);
});

test('missing, corrupt, and mistyped stores fail closed', () => {
  expect(isAllowed('s1', 'x')).toBe(false);
  fs.writeFileSync(approvalsFile, 'not-json{{{');
  expect(isAllowed('s1', 'x')).toBe(false);
  fs.writeFileSync(approvalsFile, JSON.stringify(['not-an-object']));
  expect(isAllowed('s1', 'x')).toBe(false);
  fs.writeFileSync(approvalsFile, JSON.stringify({ s1: 'not-an-array' }));
  expect(isAllowed('s1', 'x')).toBe(false);
});

test('clear and adopt keep working through the cache', () => {
  remember('s1', 'sig-a');
  adoptRememberedApprovals('s1', 's2');
  expect(isAllowed('s1', 'sig-a')).toBe(false);
  expect(isAllowed('s2', 'sig-a')).toBe(true);
  clearRememberedApprovals('s2');
  expect(isAllowed('s2', 'sig-a')).toBe(false);
});

test('repeat reads hit the cache instead of the filesystem', () => {
  remember('s1', 'sig-a');
  const before = approvalsStoreReadsForTests();
  for (let i = 0; i < 20; i += 1) {
    expect(isAllowed('s1', 'sig-a')).toBe(true);
  }
  expect(approvalsStoreReadsForTests()).toBe(before);
});
