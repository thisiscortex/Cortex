import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  adoptConversationView,
  initialConversationView,
  replaceConversationView,
  sameConversationViewOwner,
  updateOwnedConversationView,
} from '../components/session-workspace/conversationViewOwner';

interface FixtureChat {
  title: string;
  messages: string[];
  error?: string | null;
}

const initial = initialConversationView<FixtureChat>({ title: 'Empty', messages: [] });
const firstA = replaceConversationView(initial, 'session-a', {
  title: 'Session A',
  messages: ['OLD_A_BASE'],
});
const draft = replaceConversationView(firstA, 'draft:codex:1', {
  title: 'New Codex CLI session',
  messages: [],
});

assert.equal(draft.owner.epoch, firstA.owner.epoch + 1);
assert.deepEqual(draft.value.messages, []);

const staleAWrite = updateOwnedConversationView(draft, firstA.owner, (chat) => ({
  ...chat,
  messages: [...chat.messages, 'OLD_A_LATE'],
}));
assert.equal(staleAWrite, draft);

const optimistic = updateOwnedConversationView(draft, draft.owner, (chat) => ({
  ...chat,
  messages: ['NEW_DRAFT'],
}));
assert.deepEqual(optimistic.value.messages, ['NEW_DRAFT']);

const canonical = adoptConversationView(optimistic, draft.owner, 'codex:local:fixture:new', {
  ...optimistic.value,
  title: 'New session',
  messages: ['NEW_DRAFT', 'NEW_REPLY'],
});
assert(canonical);
assert.equal(canonical.owner.epoch, draft.owner.epoch);
assert.equal(canonical.owner.key, 'codex:local:fixture:new');
assert.deepEqual(canonical.value.messages, ['NEW_DRAFT', 'NEW_REPLY']);

assert.equal(adoptConversationView(canonical, firstA.owner, 'session-a', firstA.value), null);
assert.equal(updateOwnedConversationView(canonical, draft.owner, (chat) => ({ ...chat, error: 'OLD_DRAFT_ERROR' })), canonical);

const reopenedA = replaceConversationView(canonical, 'session-a', firstA.value);
assert(reopenedA.owner.epoch > firstA.owner.epoch);
assert.equal(updateOwnedConversationView(reopenedA, firstA.owner, (chat) => ({
  ...chat,
  messages: ['OLD_A_EPOCH_ONE'],
})), reopenedA);
assert(sameConversationViewOwner(reopenedA.owner, reopenedA.owner));
assert(!sameConversationViewOwner(reopenedA.owner, firstA.owner));

const sessionsSource = fs.readFileSync(path.resolve('components/SessionsApp.tsx'), 'utf8');
const draftStart = sessionsSource.indexOf('const openDraftChat = useCallback<OpenDraftChat>');
const draftEnd = sessionsSource.indexOf('// Aborts the in-flight streaming send (local CLI) when the user switches', draftStart);
assert(draftStart >= 0 && draftEnd > draftStart, 'production draft flow source could not be isolated');
const draftSource = sessionsSource.slice(draftStart, draftEnd);
assert.match(sessionsSource, /const \[conversationView, setConversationView\] = useState\(\(\) => initialConversationView\(INITIAL_CHAT\)\)/);
assert.match(draftSource, /const draftOwner = replaceConversationView\(key, \{/);
assert.match(draftSource, /setChatForOwner\(draftOwner, \(c\) => ownsDraftView\(\)/);
assert.match(draftSource, /messages: \[draftMessage\]/);
assert.doesNotMatch(draftSource, /\.\.\.\(c\.messages \?\? \[\]\)/,
  'first draft send must not inherit ambient chat rows');
assert.equal((draftSource.match(/\}, \{ sourceOwner: draftOwner \}\)/g) || []).length, 2,
  'canonical and stranded adoption must both carry the captured draft owner');
assert.match(sessionsSource, /conversationEpoch=\{activeViewOwner\.epoch\}/,
  'workspace must bind the transcript subtree to the active owner epoch');

const shellSource = fs.readFileSync(path.resolve('components/chat/ChatShell.tsx'), 'utf8');
assert.match(shellSource, /const transcriptOwnerKey = conversationEpoch === undefined/);
assert.match(shellSource, /key=\{`history-\$\{transcriptOwnerKey \?\? 'none'\}`\}/);
assert.match(shellSource, /key=\{`tail-\$\{transcriptOwnerKey \?\? 'none'\}`\}/);

console.log('Conversation view ownership verification passed.');
