import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  movePinnedPerspective,
  parsePerspectivePreferences,
  parsePerspectiveLibraryView,
  pinnedPerspectives,
} from '../components/perspectives/preferences';
import { perspectiveAtTurn } from '../components/perspectives/avatarTimeline';
import type { PerspectiveManifest } from '../lib/perspectives/types';

assert.equal(parsePerspectivePreferences(null), null);
assert.equal(parsePerspectivePreferences('{broken'), null);
assert.deepEqual(parsePerspectivePreferences(JSON.stringify({ version: 1, pinnedIds: ['brain-b', 'brain-a', 'brain-b', '../bad'] })), ['brain-b', 'brain-a']);

const library = [
  { id: 'brain-a', name: 'A' },
  { id: 'brain-b', name: 'B' },
  { id: 'brain-c', name: 'C' },
] as never[];
assert.deepEqual(pinnedPerspectives(library, ['brain-c', 'missing', 'brain-a']).map((item) => item.id), ['brain-c', 'brain-a']);
assert.deepEqual(movePinnedPerspective(['brain-a', 'brain-b', 'brain-c'], 'brain-c', 'brain-a'), ['brain-c', 'brain-a', 'brain-b']);
assert.deepEqual(movePinnedPerspective(['brain-a', 'brain-b'], 'missing', 'brain-a'), ['brain-a', 'brain-b']);
assert.equal(parsePerspectiveLibraryView(null), 'list');
assert.equal(parsePerspectiveLibraryView('broken'), 'list');
assert.equal(parsePerspectiveLibraryView('categories'), 'categories');

const battlecry = { id: 'battlecry' } as PerspectiveManifest;
const turnTimeline = [
  { selectedAt: 300, perspective: battlecry },
  { selectedAt: 500, perspective: null },
];
assert.equal(perspectiveAtTurn(turnTimeline, 299), null, 'Codex turns before selection keep the provider avatar');
assert.equal(perspectiveAtTurn(turnTimeline, 300)?.id, 'battlecry', 'the first turn after selection uses the persona avatar');
assert.equal(perspectiveAtTurn(turnTimeline, 499)?.id, 'battlecry');
assert.equal(perspectiveAtTurn(turnTimeline, 500), null, 'turns after selecting Normal restore the provider avatar');
assert.equal(perspectiveAtTurn(turnTimeline, 'not-a-date'), null);

const managerSource = fs.readFileSync(path.join(process.cwd(), 'components', 'perspectives', 'PerspectiveManager.tsx'), 'utf8');
const pickerSource = fs.readFileSync(path.join(process.cwd(), 'components', 'perspectives', 'PerspectivePicker.tsx'), 'utf8');
const controllerSource = fs.readFileSync(path.join(process.cwd(), 'components', 'perspectives', 'PerspectiveController.tsx'), 'utf8');
const markSource = fs.readFileSync(path.join(process.cwd(), 'components', 'perspectives', 'PerspectiveMark.tsx'), 'utf8');
const avatarSource = fs.readFileSync(path.join(process.cwd(), 'components', 'chat', 'primitives', 'AssistantAvatar.tsx'), 'utf8');
const chatBodySource = fs.readFileSync(path.join(process.cwd(), 'components', 'chat', 'ChatBody.tsx'), 'utf8');
const selectionRouteSource = fs.readFileSync(path.join(process.cwd(), 'app', 'api', 'session', '[slug]', '[sessionId]', 'perspective', 'route.ts'), 'utf8');
assert.match(managerSource, /parentElement/);
assert.match(managerSource, /cloneNode\(true\)/);
assert.match(managerSource, /setDragImage\(preview/);
assert.match(managerSource, /event\.target !== event\.currentTarget/);
assert.match(managerSource, /getBoundingClientRect\(\)/);
assert.match(managerSource, /PerspectiveMark perspective=/);
assert.match(pickerSource, /PerspectiveMark perspective=/);
// Persistent history behavior is exercised by verify:brain-history and its
// mounted Electron fixture; the removed floating-toast implementation is not
// a compatibility requirement.
assert.match(controllerSource, /await state\.select/);
assert.match(markSource, /avatarFile/);
assert.match(markSource, /avatarVersion/);
assert.match(markSource, /monogramImage/);
assert.match(managerSource, /Change avatar for/);
assert.match(managerSource, /image\/jpeg,image\/png,image\/webp/);
assert.match(managerSource, /setTimeout\(\(\) => \{/);
assert.match(managerSource, /}, 500\)/);
assert.match(managerSource, /role="tooltip"/);
assert.match(managerSource, /<AppOverlay>/);
assert.match(managerSource, /Brain library view/);
assert.match(managerSource, /YoutubeSourcePane/);
const youtubePaneSource = fs.readFileSync('components/perspectives/YoutubeSourcePane.tsx', 'utf8');
const youtubeStateSource = fs.readFileSync('components/perspectives/useYoutubeSource.ts', 'utf8');
assert.match(youtubePaneSource, /Confirm channel and category/);
assert.match(youtubeStateSource, /setConfirmed\(false\)/);
assert.match(managerSource, /categoryStack/);
assert.match(managerSource, /Uncategorized/);
assert.match(avatarSource, /appearanceAt\(turnStartedAt\)/);
assert.match(chatBodySource, /turnStartedAt=\{turnStartedAt\}/);
assert.match(selectionRouteSource, /setBrainSelection/);

console.log('Perspective pin and ordering verification passed.');
