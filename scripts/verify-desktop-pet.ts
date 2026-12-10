import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { PET_ACTIVITY_FRAMES, PET_ATLAS, petLookFrame } from '../lib/pets/animation';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relativePath: string) => readFile(path.join(root, relativePath), 'utf8');
const requireText = (source: string, needle: string, label: string) => {
  assert(source.includes(needle), `${label} is missing: ${needle}`);
};

const metadataPath = path.join(root, 'public/pets/cortex-orbit/pet.json');
const spritesheetPath = path.join(root, 'public/pets/cortex-orbit/spritesheet.webp');
const petMetadata = JSON.parse(await readFile(metadataPath, 'utf8'));
assert.equal(petMetadata.id, 'cortex-orbit');
assert.equal(petMetadata.spriteVersionNumber, 2);
assert.equal(petMetadata.spritesheetPath, 'spritesheet.webp');

const atlas = sharp(spritesheetPath, { animated: false });
const imageMetadata = await atlas.metadata();
assert.equal(imageMetadata.width, PET_ATLAS.width);
assert.equal(imageMetadata.height, PET_ATLAS.height);
assert.equal(imageMetadata.format, 'webp');
assert.equal(imageMetadata.hasAlpha, true);

const { data, info } = await atlas.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
// Every cell needs real artwork and a clear perimeter. Row-only checks can
// miss blank activity frames or a misregistered sprite bleeding into its neighbor.
for (let row = 0; row < PET_ATLAS.rows; row += 1) {
  for (let column = 0; column < PET_ATLAS.columns; column += 1) {
    let visible = 0;
    for (let y = 0; y < PET_ATLAS.cellHeight; y += 1) {
      for (let x = 0; x < PET_ATLAS.cellWidth; x += 1) {
        const alpha = data[((row * PET_ATLAS.cellHeight + y) * info.width
          + column * PET_ATLAS.cellWidth + x) * info.channels + 3];
        if (alpha > 180) visible += 1;
        if (x === 0 || y === 0 || x === PET_ATLAS.cellWidth - 1 || y === PET_ATLAS.cellHeight - 1) {
          assert.equal(alpha, 0, `atlas cell ${row},${column} bleeds across its perimeter`);
        }
      }
    }
    assert(visible > 1_000, `atlas cell ${row},${column} is unexpectedly empty`);
  }
}
for (let row = 0; row < PET_ATLAS.rows; row += 1) {
  let visible = 0;
  const startY = row * PET_ATLAS.cellHeight;
  for (let y = startY; y < startY + PET_ATLAS.cellHeight; y += 1) {
    for (let x = 0; x < info.width; x += 1) {
      if (data[(y * info.width + x) * info.channels + 3] > 0) visible += 1;
    }
  }
  assert(visible > 1_000, `atlas row ${row} is unexpectedly empty`);
}

for (const [activity, frames] of Object.entries(PET_ACTIVITY_FRAMES)) {
  assert(frames.length > 0, `${activity} has no animation frames`);
  for (const frame of frames) {
    assert(frame.row >= 0 && frame.row < PET_ATLAS.rows, `${activity} row is outside the v2 atlas`);
    assert(frame.column >= 0 && frame.column < PET_ATLAS.columns, `${activity} column is outside the v2 atlas`);
    assert(frame.durationMs > 0, `${activity} frame duration must be positive`);
  }
}
assert.deepEqual(petLookFrame(200, 200, { x: 100, y: 0 }), { row: 9, column: 0, durationMs: 0 });
assert.deepEqual(petLookFrame(200, 200, { x: 200, y: 100 }), { row: 9, column: 4, durationMs: 0 });
assert.deepEqual(petLookFrame(200, 200, { x: 100, y: 200 }), { row: 10, column: 0, durationMs: 0 });
assert.deepEqual(petLookFrame(200, 200, { x: 0, y: 100 }), { row: 10, column: 4, durationMs: 0 });

const [main, mainWindowRecovery, petMain, petPreload, overlay, page, layout, renderer, settings, sessions, css, copyAssets, runningRoute, turnRegistry] = await Promise.all([
  read('electron/main.js'),
  read('electron/main-window-recovery.js'),
  read('electron/pet-main.js'),
  read('electron/pet-preload.js'),
  read('electron/desktop-overlay-arbitration.js'),
  read('app/page.tsx'),
  read('app/layout.tsx'),
  read('components/pets/DesktopPetWindow.tsx'),
  read('components/SettingsModal.tsx'),
  read('components/SessionsApp.tsx'),
  read('app/globals.css'),
  read('electron/copy-assets.mjs'),
  read('app/api/session/running/route.ts'),
  read('lib/turn-control-registry.ts'),
]);

requireText(main, 'createDesktopPetController', 'Electron composition root');
requireText(main, 'createDesktopOverlayArbitration', 'Electron composition root');
requireText(main, 'await petController.start()', 'desktop pet startup');
requireText(main, 'restoreMainWindow: restoreCortexWorkspace', 'desktop pet workspace recovery composition');
requireText(main, 'restoreCortexWorkspace()', 'workspace recovery lifecycle');
requireText(mainWindowRecovery, 'ensureMainWindowVisible', 'single-flight workspace recovery helper');
requireText(petMain, "win.setAlwaysOnTop(true, 'floating')", 'macOS floating level');
requireText(petMain, 'skipTransformProcessType: true', 'macOS Dock-safe all-spaces behavior');
requireText(petMain, 'visibleOnFullScreen: true', 'full-screen-space behavior');
requireText(petMain, 'setIgnoreMouseEvents', 'native click-through');
requireText(petMain, "path.join(userDataDir, 'cortex-pet-state.json')", 'pet persistence owner');
requireText(petMain, "desktop-pet:open-main-window", 'pet workspace recovery IPC');
requireText(petMain, 'pointerMovedPastThreshold', 'press versus drag arbitration');
requireText(petMain, 'attachPetContextMenu', 'native pet context menu');
requireText(petMain, "spritesheetUrl: '/pets/cortex-orbit/spritesheet.webp'", 'native default pet artwork');
requireText(renderer, "spritesheetUrl: '/pets/cortex-orbit/spritesheet.webp'", 'renderer fallback artwork');
requireText(renderer, 'event.ctrlKey', 'Control-click must not open the workspace');
requireText(overlay, 'prepareCapture', 'overlay capture bracket');
requireText(overlay, 'beginClickArbitration', 'overlay click arbitration');
requireText(page, "params.cortexWindow === 'pet'", 'isolated pet route');
requireText(layout, "w==='chat-hud'||w==='pet'", 'transparent pre-paint marker');
requireText(renderer, 'getDesktopPetWindowBridge', 'restricted pet renderer bridge');
requireText(renderer, 'ProviderMark', 'running provider identity');
requireText(renderer, 'desktop-pet-running-list', 'running task panel');
requireText(renderer, 'onPointerDown={handlePointerDown}', 'pet press handler');
requireText(settings, '<DesktopPetSection t={t} />', 'desktop pet settings');
requireText(settings, '<DotsSettingsSection />', 'shared desktop companion settings');
requireText(sessions, "outcome: 'stopped'", 'Stop-aware pet activity');
requireText(css, 'background-size: 800% 1100%', 'v2 atlas CSS layout');
requireText(css, 'desktop-pet-running-row', 'running task panel styling');
requireText(css, '-webkit-app-region: no-drag', 'interactive pet press surface');
requireText(copyAssets, "path.join('pets', 'cortex-orbit', 'spritesheet.webp')", 'packaged pet asset assertion');
requireText(petMain, "new URL('/api/session/running', getAppUrl())", 'running task polling');
requireText(runningRoute, 'activeRunningTurnSnapshot()', 'metadata-only running task route');
requireText(turnRegistry, 'omits', 'running task privacy boundary');

const invokedChannels = Array.from(petPreload.matchAll(/ipcRenderer\.invoke\('([^']+)'/g), (match) => match[1]);
assert.deepEqual(new Set(invokedChannels), new Set([
  'observability:status',
  'observability:event',
  'desktop-pet:ready',
  'desktop-pet:set-ignore-mouse',
  'desktop-pet:begin-drag',
  'desktop-pet:end-drag',
  'desktop-pet:open-main-window',
]));
assert(!petPreload.includes('claudeSessions'), 'pet preload must not expose the workspace bridge');

console.log('Desktop pet verification passed.');
