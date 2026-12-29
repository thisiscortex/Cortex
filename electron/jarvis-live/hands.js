'use strict';

// Turns a permitted tool call into real input through CuaDriver. Coordinates arrive in pixels of the shared video.
const { execFile } = require('child_process');
const { promisify } = require('util');
const appLauncher = require('./apps');
const { parseKey } = require('./keys');
const { videoLayout, describeDisplay } = require('./screens');

const run = promisify(execFile);
// Sign-in, permission and system settings surfaces are never driven.
const PROTECTED_APPS = new Set([
  'com.apple.SecurityAgent', 'com.apple.loginwindow', 'com.apple.systempreferences',
  'com.apple.coreservices.uiagent', 'com.apple.LocalAuthentication.UIAgent', 'com.apple.Passwords',
]);
const TYPE_CHUNK = 16;
const MAX_SCROLL_STEPS = 20;
const DRAG = { duration_ms: 400, steps: 20 };
const APP_WAIT_MS = 4000;
const APP_POLL_MS = 100;

async function frontmostBundleId(platform = process.platform) {
  if (platform !== 'darwin') return '';
  const front = (await run('/usr/bin/lsappinfo', ['front'])).stdout.trim();
  const info = (await run('/usr/bin/lsappinfo', ['info', '-only', 'bundleid', front])).stdout;
  return /="([^"]+)"/.exec(info)?.[1] || '';
}

const inside = (point, rect) => point.x >= rect.x && point.y >= rect.y
  && point.x < rect.x + rect.width && point.y < rect.y + rect.height;
const centre = ({ x, y, width, height }) => ({ x: x + width / 2, y: y + height / 2 });
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function createHands({
  perform, getDisplays, toScreenPoint = (point) => point, getCursor, getFocusedOwnBounds,
  getOwnBounds = () => [], ownPid = process.pid,
  getFrontmost = frontmostBundleId, apps = appLauncher, platform = process.platform,
}) {
  /** `frame` is the size of the video being sent; the layout says which display each part shows. */
  function screenPoint({ x, y }, frame) {
    if (!frame) throw new Error('The screen video is not ready yet.');
    const displays = getDisplays();
    const layout = videoLayout(displays);
    const spot = { x: (x * layout.width) / frame.width, y: (y * layout.height) / frame.height };
    const index = layout.screens.findIndex((rect) => inside(spot, rect));
    if (index < 0) throw new Error(`(${x}, ${y}) is not on any screen in the ${frame.width}x${frame.height} video.`);
    const rect = layout.screens[index];
    const { bounds } = displays[index];
    return {
      x: Math.round(bounds.x + ((spot.x - rect.x) * bounds.width) / rect.width),
      y: Math.round(bounds.y + ((spot.y - rect.y) * bounds.height) / rect.height),
    };
  }

  /**
   * A click on a Cortex window that is not focused only focuses it, and would
   * reach the controls kept for the user. Refused when Cortex is what is on top there.
   */
  async function onCortex(point) {
    if (platform !== 'darwin') return false;
    const own = getOwnBounds();
    if (!own.some((rect) => inside(point, rect))) return false;
    const listed = (await perform('list_windows', {}).catch(() => null))?.windows;
    if (!listed) return true;
    const same = (a, b) => ['x', 'y', 'width', 'height'].every((key) => Math.abs(a[key] - b[key]) <= 2);
    // Cortex's other windows over the point (the Jarvis HUD) are moved away before the input.
    const top = listed.find((window) => inside(point, window.bounds) && (window.pid !== ownPid || own.some((rect) => same(rect, window.bounds))));
    return top?.pid === ownPid;
  }

  /** `ownWindow: false` for actions that do not touch whatever is focused. */
  async function guard(point, { ownWindow = true } = {}) {
    const cursor = getCursor();
    const { bounds } = getDisplays()[0];
    // Pushing the mouse into the top-left corner stops control.
    if (cursor.x >= bounds.x && cursor.y >= bounds.y && cursor.x <= bounds.x + 2 && cursor.y <= bounds.y + 2) {
      throw Object.assign(new Error('The user stopped computer control.'), { code: 'emergency_stop' });
    }
    // Cortex holds the consent and approval buttons, so it takes no raw input; app-ui.js
    // operates the rest of it and leaves those to the user.
    const own = ownWindow && getFocusedOwnBounds();
    if ((own && (!point || inside(point, own))) || (ownWindow && point && await onCortex(point))) throw new Error('Refused: Cortex takes no screen clicks or keys in its own window. Use read_ui and the ui_ tools (where "cortex" or "browser"), cortex_menu for its menu bar, or cortex_full_screen / cortex_exit_full_screen.');
    // Unknown frontmost app means no input.
    if (platform === 'win32') {
      const front = (await perform('list_windows', {}).catch(() => null))?.windows?.[0];
      if (front && apps.isProtectedWindowsApp?.({ name: front.app, id: front.app })) {
        throw new Error('Refused: a password or system settings window is in front.');
      }
    } else {
      const front = await getFrontmost();
      if (PROTECTED_APPS.has(front)) throw new Error('Refused: a password or system settings window is in front.');
    }
  }

  /**
   * macOS spends the first click on an unfocused window on focusing it. When the
   * focus is on another screen, raise the window under the point first. Only
   * then: on the same screen this could close an open menu.
   */
  async function focusAcrossScreens(point) {
    const displays = getDisplays();
    if (displays.length < 2) return false;
    const { windows = [] } = await perform('list_windows', {}) || {};
    const front = windows[0];
    const under = windows.find((window) => inside(point, window.bounds));
    const screenOf = (spot) => displays.findIndex((display) => inside(spot, display.bounds));
    if (!under || under === front || screenOf(centre(front.bounds)) === screenOf(point)) return false;
    await perform('bring_to_front', { pid: under.pid, window_id: under.window_id });
    return true;
  }

  async function openApp(name, { signal }) {
    if (platform !== 'darwin' && platform !== 'win32') throw new Error('Opening apps by name is not available on this operating system.');
    const isWindows = platform === 'win32';
    const installed = isWindows ? await apps.listWindowsApps() : apps.listApps();
    const app = apps.matchApp(name, installed);
    if (!app) throw new Error(`No installed app is called "${name}".`);
    const identity = isWindows ? app.id : await apps.bundleIdOf(app.path);
    if ((isWindows ? apps.isProtectedWindowsApp(app) : PROTECTED_APPS.has(identity) || /cortex/i.test(identity))) {
      throw new Error(`Refused: ${app.name} cannot be opened this way.`);
    }
    await guard(null, { ownWindow: false });
    signal.throwIfAborted();
    if (isWindows) await apps.launchWindowsApp(app.id);
    else await apps.launchApp(app.path);

    if (isWindows) {
      let window;
      for (let waited = 0; waited < APP_WAIT_MS && !window; waited += APP_POLL_MS) {
        await pause(APP_POLL_MS);
        signal.throwIfAborted();
        const listed = (await perform('list_windows', {}).catch(() => null))?.windows || [];
        window = listed.find((item) => apps.matchesWindowsWindow(app, item));
      }
      if (!window) return `${app.name} is opening; its window is not ready yet. Check the screen before the next step.`;
      await perform('bring_to_front', { pid: window.pid, window_id: window.window_id });
      const displays = getDisplays();
      const index = displays.findIndex((display) => inside(centre(window.bounds), display.bounds));
      const where = index < 0 ? '' : `, on screen ${index + 1} (${describeDisplay(displays[index], displays[0])})`;
      return `${app.name} is open and in front${where}.`;
    }

    let front = '';
    for (let waited = 0; waited < APP_WAIT_MS && front !== identity; waited += APP_POLL_MS) {
      await pause(APP_POLL_MS);
      signal.throwIfAborted();
      front = await getFrontmost();
    }
    if (front !== identity) return `${app.name} is opening; it is not in front yet. Check the screen before the next step.`;
    const displays = getDisplays();
    const windows = displays.length > 1 ? (await perform('list_windows', {}).catch(() => null))?.windows || [] : [];
    const window = windows.find((item) => item.app === app.name);
    const index = window ? displays.findIndex((display) => inside(centre(window.bounds), display.bounds)) : -1;
    const where = index < 0 ? '' : `, on screen ${index + 1} (${describeDisplay(displays[index], displays[0])})`;
    return `${app.name} is open and in front${where}.`;
  }

  return async function execute(name, args, context) {
    const { signal, frame } = context;
    if (name === 'open_app') return openApp(args.name, context);

    const point = args.x === undefined ? null : screenPoint(args, frame);
    const end = args.to_x === undefined ? null : screenPoint({ x: args.to_x, y: args.to_y }, frame);
    // Parsed before anything is sent, so a bad key does nothing.
    const combo = name === 'press_key' ? parseKey(args.key, platform) : null;
    const check = async () => { await guard(point); if (end) await guard(end); signal.throwIfAborted(); };
    await check();
    // Best effort: without it the click still goes through, it may only focus.
    if ((name === 'click' || name === 'drag') && await focusAcrossScreens(point).catch(() => false)) await check();
    const target = point && toScreenPoint(point);
    const act = async (tool, input) => {
      let result = await perform(tool, input, point);
      if (result?.behind) {
        await perform('bring_to_front', result.behind);
        // What just came forward may be something that is never driven.
        await check();
        result = await perform(tool, input, point);
      }
      if (result?.behind) throw new Error('Another app covers that point and could not be passed.');
    };
    if (name === 'click') {
      await act('click', { ...target, ...(args.button === 'right' ? { button: 'right' } : {}), ...(args.double ? { count: 2 } : {}) });
    } else if (name === 'drag') {
      const to = toScreenPoint(end);
      await act('drag', { from_x: target.x, from_y: target.y, to_x: to.x, to_y: to.y, ...DRAG });
    } else if (name === 'scroll') {
      const amount = Math.min(MAX_SCROLL_STEPS, Math.abs(args.dy));
      if (amount) await act('scroll', { ...target, direction: args.dy > 0 ? 'down' : 'up', amount });
    } else if (name === 'press_key') {
      if (combo.modifiers.length) await act('hotkey', { keys: [...combo.modifiers, combo.key] });
      else await act('press_key', { key: combo.key });
    } else if (name === 'type_text') {
      // In pieces, so Stop interrupts a long text.
      const characters = Array.from(args.text);
      for (let start = 0; start < characters.length; start += TYPE_CHUNK) {
        signal.throwIfAborted();
        await act('type_text', { text: characters.slice(start, start + TYPE_CHUNK).join(''), literal: true });
      }
      if (args.submit) { await check(); await act('press_key', { key: 'return' }); }
    } else throw new Error(`Unknown tool: ${name}`);
    // The product wants short speech, and no narration between the steps of one task.
    return `${name}: done. If the task needs more steps, do the next one now without speaking. When it is all done, say so in a few words and do not say you still need to confirm it.`;
  };
}

module.exports = { createHands, frontmostBundleId, PROTECTED_APPS };
