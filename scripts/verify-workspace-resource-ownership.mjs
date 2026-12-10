import assert from 'node:assert/strict';
import { createStore } from 'zustand/vanilla';
import { createFileViewerSlice } from '../lib/stores/slices/file-viewer-slice.ts';
import { createSessionSideChatSlice } from '../lib/stores/slices/session-side-chat-slice.ts';
import { createWorkspaceLayoutSlice } from '../lib/stores/slices/workspace-layout-slice.ts';

const fixture = () => createStore()((...args) => ({
  ...createFileViewerSlice(...args),
  ...createWorkspaceLayoutSlice(...args),
  ...createSessionSideChatSlice(...args),
}));

{
  const store = fixture();
  store.getState().setFileViewerOwner('draft:a');
  store.getState().setFileViewerTarget({ path: '/tmp/a.ts', line: 4 });
  store.getState().setOwnedFileViewerTarget('session:b', { path: '/tmp/b.py' });
  store.getState().setFileViewerOwner('session:b');
  assert.equal(store.getState().fileViewerTarget?.path, '/tmp/b.py');
  store.getState().setFileViewerOwner('draft:a');
  assert.deepEqual(store.getState().fileViewerTarget, { path: '/tmp/a.ts', line: 4 });
  store.getState().adoptFileViewerOwner('draft:a', 'session:a');
  assert.equal(store.getState().fileViewerOwner, 'session:a');
  assert.equal(store.getState().fileViewerTargetsByOwner['draft:a'], undefined);
  assert.equal(store.getState().fileViewerTarget?.path, '/tmp/a.ts');
  store.getState().clearFileViewerOwner('session:a');
  assert.equal(store.getState().fileViewerTarget, null);
}

{
  const store = fixture();
  const a = { provider: 'claude', slug: 'project-a', sessionId: 'session-a' };
  const b = { provider: 'codex', slug: 'project-b', sessionId: 'session-b' };
  store.getState().setSessionSideChatTarget(a);
  store.getState().openSessionSideChat('ask A');
  const aPrefill = store.getState().sessionSideChatPrefill;
  assert.equal(store.getState().sessionSideChatOpen, true);
  store.getState().setSessionSideChatTarget(b);
  assert.equal(store.getState().sessionSideChatOpen, false);
  assert.equal(store.getState().sessionSideChatPrefill, null);
  store.getState().openSessionSideChat('ask B');
  assert.equal(store.getState().sessionSideChatPrefill?.text, 'ask B');
  store.getState().setSessionSideChatTarget(a);
  assert.equal(store.getState().sessionSideChatOpen, true);
  assert.deepEqual(store.getState().sessionSideChatPrefill, aPrefill);
  store.getState().closeSessionSideChat();
  store.getState().setSessionSideChatTarget(b);
  assert.equal(store.getState().sessionSideChatOpen, true);
  assert.equal(store.getState().sessionSideChatPrefill?.text, 'ask B');
}

console.log('Workspace resource ownership verification passed.');
