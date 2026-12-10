import assert from 'node:assert/strict';
import { create } from 'zustand';
import {
  composerDraftKey,
  createComposerDraftSlice,
  type ComposerDraftSlice,
} from '../lib/stores/slices/composer-draft-slice';

// New chats share a slot per provider and source, whatever their timestamp.
assert.equal(composerDraftKey('draft:claude:local:1700000000000'), composerDraftKey('draft:claude:local:1800000000000'));
assert.notEqual(composerDraftKey('draft:claude:local:1'), composerDraftKey('draft:codex:local:1'));
// A web new chat must not share the slot of the same provider's CLI new chat.
assert.notEqual(composerDraftKey('draft:claude:1'), composerDraftKey('draft:claude:local:1'));
// Sessions and isolated drafts keep their exact key.
for (const key of ['claude:local:proj:abc', 'pending:1700000000000', 'draft:claude:local:fork-1700000000000']) {
  assert.equal(composerDraftKey(key), key);
}

const store = create<ComposerDraftSlice>()(createComposerDraftSlice);
const { setComposerDraft, moveComposerDraft, clearComposerDrafts } = store.getState();
const drafts = () => store.getState().composerDrafts;

setComposerDraft('a', 'hello');
setComposerDraft('b', 'world');
assert.deepEqual(drafts(), { a: 'hello', b: 'world' });

// Writing the same text does not notify subscribers.
const before = drafts();
setComposerDraft('a', 'hello');
assert.equal(drafts(), before);

// Sending clears the entry instead of holding an empty string.
setComposerDraft('b', '');
assert.deepEqual(drafts(), { a: 'hello' });

// Adoption moves the text, and an empty source cannot erase the target's text.
moveComposerDraft('a', 'canonical');
assert.deepEqual(drafts(), { canonical: 'hello' });
moveComposerDraft('missing', 'canonical');
assert.deepEqual(drafts(), { canonical: 'hello' });
moveComposerDraft('canonical', 'canonical');
assert.deepEqual(drafts(), { canonical: 'hello' });

// Deleting a session drops its draft and nothing else.
setComposerDraft('other', 'kept');
clearComposerDrafts((key) => key === 'canonical');
assert.deepEqual(drafts(), { other: 'kept' });

console.log('verify-composer-drafts: ok');
