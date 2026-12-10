import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const read = (file: string) => fs.readFileSync(path.resolve(file), 'utf8');
const hook = read('components/task-notifications/useNotificationPreferences.ts');
const picker = read('components/task-notifications/SoundPicker.tsx');
const section = read('components/task-notifications/NotificationSettingsSection.tsx');
assert(hook.includes('const saveSeq = useRef(0)'), 'preference saves must ignore stale responses');
assert(hook.includes('preferencesRef.current'), 'updates must build from the latest optimistic preferences');
assert(hook.includes('onChange: (event: { target: { value: string } }) => setVolumeDraft'), 'volume drag must stay local');
assert(hook.includes('onPointerUp: () => { draggingVolume.current = false; commitVolume(); }'));
assert(hook.includes('setPointerCapture(event.pointerId)'));
assert(hook.includes("window.addEventListener('pointerup', finishOutside)"));
assert(hook.includes('onKeyUp: commitVolume'));
assert(hook.includes('onBlur: () => { draggingVolume.current = false; commitVolume(); }'));
assert(picker.includes("disabled={preferences.sound.id === 'none'}"), 'saving must not disable the volume drag');
assert(picker.includes('{...volumeHandlers}'), 'the volume slider must use the hook-owned handlers');
assert(section.includes('useNotificationPreferences()'), 'the section must delegate preference state to the hook');
assert(!/useState|useEffect/.test(section), 'the section stays presentational; state belongs in hooks');

const regression = fs.readFileSync(path.resolve('scripts/session-transcripts/notification-popup-regression.tsx'), 'utf8');
assert(regression.includes('preferenceWrites === 1'), 'mounted regression must require one write per drag');

const localeKeys = ['en', 'fr', 'vi'].map((locale) => {
  const messages = JSON.parse(fs.readFileSync(path.resolve('messages', `${locale}.json`), 'utf8'));
  return Object.keys(messages.taskNotifications || {}).sort();
});
assert.deepEqual(localeKeys[1], localeKeys[0]);
assert.deepEqual(localeKeys[2], localeKeys[0]);
for (const locale of ['en', 'fr', 'vi']) {
  const messages = JSON.parse(fs.readFileSync(path.resolve('messages', `${locale}.json`), 'utf8'));
  const value = messages.taskNotifications.toastTaskBodyIn;
  assert.equal(typeof value, 'string');
  assert(value.includes('{provider}') && value.includes('{label}'), `${locale} toastTaskBodyIn must keep both placeholders`);
}
console.log('notification settings: ok');

// Toasts must not sit under the internal browser's native page, which paints
// over the whole DOM.
const { toastPlacement } = await import('../components/task-notifications/toastPlacement');
assert.deepEqual(toastPlacement(1600, 860, []), {}, 'no native view: the default corner');
assert.deepEqual(toastPlacement(1600, 860, [{ left: 200, right: 700, top: 0, bottom: 860 }]), {}, 'a native view away from the corner changes nothing');
assert.deepEqual(toastPlacement(1600, 860, [{ left: 760, right: 1600, top: 40, bottom: 860 }]), { right: 1600 - 760 + 18 }, 'the stack moves just left of the browser pane');
assert.deepEqual(toastPlacement(1600, 860, [{ left: 300, right: 1600, top: 40, bottom: 860 }]), { right: 'auto', left: 18, width: 264 }, 'no room beside it: the stack goes to the left edge, narrowed to the clear strip');
const composer = { left: 0, right: 740, top: 700, bottom: 846 };
const pane = { left: 760, right: 1600, top: 40, bottom: 860 };
assert.deepEqual(toastPlacement(1600, 860, [pane], [composer]), { right: 1600 - 760 + 18, bottom: 860 - 700 + 18 }, 'beside the browser pane the stack rises above the composer');
assert.deepEqual(toastPlacement(1600, 860, [pane], [{ ...composer, top: 120 }]), { right: 1600 - 760 + 18, bottom: 'auto', top: 18 }, 'no room above the composer: the stack flips to the top');
assert.deepEqual(toastPlacement(1600, 860, [], [composer]), {}, 'a composer outside the stack column changes nothing');
assert.deepEqual(toastPlacement(1600, 860, [], [], 'top-right'), { bottom: 'auto', top: 18 }, 'top-right corner');
assert.deepEqual(toastPlacement(1600, 860, [], [composer], 'bottom-left'), { right: 'auto', left: 18, bottom: 860 - 700 + 18 }, 'bottom-left rises above the composer');
assert.deepEqual(toastPlacement(1600, 860, [pane], [], 'top-left'), { right: 'auto', left: 18, bottom: 'auto', top: 18 }, 'top-left is clear of a right-side pane');
const toast = read('components/task-notifications/NotificationToast.tsx');
assert(toast.includes("visibleRects('[data-toast-avoid]')"), 'the toast must avoid marked regions');
assert(toast.includes('corners.map((stackCorner)'), 'each corner gets its own stack, so a placed app alert is not moved by the next toast');
assert(read('components/chat/composer/ChatComposer.tsx').includes('<div id="chat-input" data-toast-avoid="">'), 'the composer must be marked as a region toasts avoid');
assert(toast.includes("visibleRects('[data-native-view-host]')"), 'the toast must look for native view hosts');
assert(read('components/InternalBrowser.tsx').includes('data-native-view-host=""'), 'the internal browser must mark its native host');
for (const locale of ['en', 'fr', 'vi']) {
  const messages = JSON.parse(fs.readFileSync(path.resolve('messages', `${locale}.json`), 'utf8'));
  const value = messages.taskNotifications.toastAppAlertTitle;
  assert(value.includes('{app}') && value.includes('{title}'), `${locale} toastAppAlertTitle must keep both placeholders`);
}
console.log('notification toast placement: ok');
