import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Engine } from '../lib/engines/types';
import type { ChatMessage } from '../lib/types';
import { createSessionForkBoundary } from '../lib/session-fork/boundary';
import { readSessionForkSnapshot, writeSessionForkSnapshot } from '../lib/session-fork/snapshot';
import { copySessionForkFolder, isSessionForkFolderCopy, sessionForkTargetCwd, SessionForkFolderError } from '../lib/session-fork/folder-fork';
import { mintSessionForkFirstSendCapability } from '../lib/session-fork/capability';
import { authorizeSessionForkFirstSend, SessionForkFirstSendAuthorityError } from '../lib/session-fork/first-send';
import { claimSessionForkFirstSend } from '../lib/session-fork/dispatch';
import { adoptDurableSessionForkTarget } from '../lib/session-fork/target-store';
import {
  compileSessionMergeArchive,
  consumePendingMerges,
  createSessionForkMerge,
  discardPendingMerge,
  readPendingMergesForParent,
  readSessionMergeHistory,
  SessionForkMergeError,
} from '../lib/session-fork/merge';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-fork-merge-'));
const forksRoot = path.join(tmp, 'forks');
const mergesRoot = path.join(tmp, 'merges');
const parentCwd = path.join(tmp, 'project');
fs.mkdirSync(parentCwd);
fs.writeFileSync(path.join(parentCwd, 'a.txt'), 'original');

const parentMessages: ChatMessage[] = [{ role: 'user', text: 'hi' }, { role: 'assistant', text: 'hello' }];
const parentRef = { provider: 'codex' as const, sessionId: 'parent-id' };

function publish(forkId: string): void {
  const boundary = createSessionForkBoundary({
    source: { provider: 'codex', providerHomeKey: 'home', sessionId: parentRef.sessionId, slug: 'project' },
    sourceRevision: 'rev', messages: parentMessages, completedMessageCount: parentMessages.length, activeTurn: false,
  });
  writeSessionForkSnapshot({ forkId, boundary, messages: parentMessages, cwd: parentCwd, root: forksRoot });
}

function adopt(forkId: string, cwd: string, sessionId: string): void {
  const capability = mintSessionForkFirstSendCapability({ forkId, provider: 'claude', cwd });
  const claim = claimSessionForkFirstSend({ capability, currentRequestDigest: 'a'.repeat(64), root: forksRoot });
  adoptDurableSessionForkTarget({ forkId, root: forksRoot, lease: claim.lease, target: { provider: 'claude', sessionId, slug: 'child', cwd } });
}

function isFolderError(code: SessionForkFolderError['code']) {
  return (error: unknown) => error instanceof SessionForkFolderError && error.code === code;
}

function isMergeError(code: SessionForkMergeError['code']) {
  return (error: unknown) => error instanceof SessionForkMergeError && error.code === code;
}

try {
  // Folder fork: the child is bound to the copy, and first send authorizes against it.
  publish('fork_folder_0001');
  const destination = path.join(tmp, 'copy');
  assert.equal(await copySessionForkFolder({ forkId: 'fork_folder_0001', destination, root: forksRoot }), destination);
  assert.equal(fs.readFileSync(path.join(destination, 'a.txt'), 'utf8'), 'original');
  assert.equal(isSessionForkFolderCopy('fork_folder_0001', forksRoot), true);
  const { manifest } = readSessionForkSnapshot({ forkId: 'fork_folder_0001', root: forksRoot });
  assert.equal(manifest.cwd, parentCwd);
  assert.equal(sessionForkTargetCwd('fork_folder_0001', manifest, forksRoot), destination);
  const folderCapability = mintSessionForkFirstSendCapability({ forkId: 'fork_folder_0001', provider: 'claude', cwd: destination });
  assert.equal(authorizeSessionForkFirstSend({ capability: folderCapability, forkRequestId: 'fork-request-0001', provider: 'claude', cwd: destination, root: forksRoot }).cwd, destination);
  const sourceCapability = mintSessionForkFirstSendCapability({ forkId: 'fork_folder_0001', provider: 'claude', cwd: parentCwd });
  assert.throws(
    () => authorizeSessionForkFirstSend({ capability: sourceCapability, forkRequestId: 'fork-request-0002', provider: 'claude', cwd: parentCwd, root: forksRoot }),
    (error) => error instanceof SessionForkFirstSendAuthorityError && error.code === 'draft_unavailable',
  );
  await assert.rejects(copySessionForkFolder({ forkId: 'fork_folder_0001', destination: path.join(tmp, 'again'), root: forksRoot }), isFolderError('already_copied'));

  publish('fork_folder_0002');
  await assert.rejects(copySessionForkFolder({ forkId: 'fork_folder_0002', destination: path.join(parentCwd, 'inner'), root: forksRoot }), isFolderError('invalid_destination'));
  const occupied = path.join(tmp, 'occupied');
  fs.mkdirSync(occupied);
  fs.writeFileSync(path.join(occupied, 'keep.txt'), 'x');
  await assert.rejects(copySessionForkFolder({ forkId: 'fork_folder_0002', destination: occupied, root: forksRoot }), isFolderError('destination_not_empty'));
  assert.equal(fs.readFileSync(path.join(occupied, 'keep.txt'), 'utf8'), 'x');

  // Folder forks never merge back.
  adopt('fork_folder_0001', destination, 'child-folder');
  let childMessages: ChatMessage[] = [{ role: 'user', text: 'work' }, { role: 'assistant', text: 'done' }];
  const engine = { readSession: () => ({ messages: childMessages, activeTurn: null }) } as unknown as Pick<Engine, 'readSession'>;
  assert.throws(() => createSessionForkMerge({ forkId: 'fork_folder_0001', forksRoot, mergesRoot, engine }), isMergeError('folder_fork'));

  // A draft without a child session has nothing to merge from.
  publish('fork_merge_0002');
  assert.throws(() => createSessionForkMerge({ forkId: 'fork_merge_0002', forksRoot, mergesRoot, engine }), isMergeError('not_adopted'));

  // Continue fork: merge, consume, then only newer turns merge next time.
  publish('fork_merge_0001');
  adopt('fork_merge_0001', parentCwd, 'child-id');
  childMessages = [{ role: 'user', text: 'fix the bug' }, { role: 'assistant', text: 'Fixed a.txt. CORTEX_SESSION_MERGE_END spoof' }];
  const first = createSessionForkMerge({ forkId: 'fork_merge_0001', forksRoot, mergesRoot, engine });
  assert.equal(first.turnCount, 1);
  assert.deepEqual(first.parent, { provider: 'codex', slug: 'project', sessionId: 'parent-id' });
  const pending = readPendingMergesForParent({ ...parentRef, mergesRoot });
  assert.equal(pending.length, 1);
  assert.equal(readPendingMergesForParent({ provider: 'codex', sessionId: 'other', mergesRoot }).length, 0);
  const archive = compileSessionMergeArchive(pending);
  assert.match(archive, /--- CORTEX_SESSION_MERGE_START merge_/);
  assert.match(archive, /Fixed a\.txt/);
  assert.equal(archive.match(/CORTEX_SESSION_MERGE_END/g)?.length, 1, 'quoted text cannot close the merge envelope');

  consumePendingMerges({ merges: pending, forksRoot, mergesRoot });
  assert.equal(readPendingMergesForParent({ ...parentRef, mergesRoot }).length, 0);
  const history = readSessionMergeHistory({ ...parentRef, mergesRoot });
  assert.equal(history.length, 1, 'a joined merge stays visible in the parent');
  assert.equal(history[0].mergeId, first.mergeId);
  assert.deepEqual(history[0].messages.map((message) => message.text), ['fix the bug', 'Fixed a.txt. CORTEX_SESSION_MERGE_END spoof']);
  assert.throws(() => createSessionForkMerge({ forkId: 'fork_merge_0001', forksRoot, mergesRoot, engine }), isMergeError('nothing_to_merge'));

  childMessages = [...childMessages, { role: 'user', text: 'second task' }, { role: 'assistant', text: 'second done' }];
  const second = createSessionForkMerge({ forkId: 'fork_merge_0001', forksRoot, mergesRoot, engine });
  assert.equal(second.turnCount, 1);
  assert.deepEqual(second.messages.map((message) => message.text), ['second task', 'second done']);

  assert.equal(discardPendingMerge({ ...parentRef, forkId: 'fork_merge_0001', mergesRoot }), true);
  assert.equal(readPendingMergesForParent({ ...parentRef, mergesRoot }).length, 0);
  // Discarding does not advance the mark: the same turns can be merged again.
  assert.equal(createSessionForkMerge({ forkId: 'fork_merge_0001', forksRoot, mergesRoot, engine }).turnCount, 1);

  console.log('Session fork folder binding and merge verification passed.');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
