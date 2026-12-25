import { messengerSource } from './messenger-runtime-source.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EventEmitter } from 'node:events';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { createAccountantController } = require(path.join(root, 'electron', 'accountant-main.js'));

class FakeWebContents extends EventEmitter {
  constructor(id) {
    super();
    this.id = id;
    this.windowOpenHandler = null;
  }

  setWindowOpenHandler(handler) {
    this.windowOpenHandler = handler;
  }
}

class FakeBrowserWindow extends EventEmitter {
  static instances = [];

  constructor(options) {
    super();
    this.options = options;
    this.destroyed = false;
    this.minimized = false;
    this.visible = false;
    this.focused = false;
    this.webContents = new FakeWebContents(100 + FakeBrowserWindow.instances.length);
    FakeBrowserWindow.instances.push(this);
  }

  isDestroyed() { return this.destroyed; }
  isMinimized() { return this.minimized; }
  restore() { this.minimized = false; }
  show() { this.visible = true; }
  focus() { this.focused = true; }
  setMenu() {}
  setTitle() {}
  async loadURL(url) {
    this.url = url;
    this.webContents.mainFrame = { url };
    this.emit('ready-to-show');
  }
  destroy() {
    this.destroyed = true;
    this.emit('closed');
  }
}

const handlers = new Map();
const ipcMain = {
  handle(channel, handler) { handlers.set(channel, handler); },
  removeHandler(channel) { handlers.delete(channel); },
};
const mainMessages = [];
const mainWindow = {
  minimized: true,
  visible: false,
  focused: false,
  isDestroyed: () => false,
  isMinimized() { return this.minimized; },
  restore() { this.minimized = false; },
  show() { this.visible = true; },
  focus() { this.focused = true; },
  webContents: { id: 7, send: (...args) => mainMessages.push(args) },
};
let entitlementActive = true;
const controller = createAccountantController({
  BrowserWindow: FakeBrowserWindow,
  ipcMain,
  shell: { openExternal() {} },
  getAppUrl: () => 'http://127.0.0.1:3100',
  getMainWindow: () => mainWindow,
  requireAppStoreSubscription: async () => {
    if (!entitlementActive) throw new Error('An active Whop subscription is required to open this App Store product.');
  },
});

assert.equal(controller.status().open, false, 'Accountant must begin closed.');
const opener = handlers.get('accountant-open');
assert.equal(typeof opener, 'function', 'Accountant Open IPC handler is missing.');
await opener({ sender: { id: 7 } });
assert.equal(FakeBrowserWindow.instances.length, 1, 'First Open must create one Accountant window.');
const window = FakeBrowserWindow.instances[0];
assert.equal(window.url, 'http://127.0.0.1:3100/accountant?accountId=legacy-default', 'Accountant must load its dedicated Next route with the Personal compatibility scope.');
assert.equal(window.options.parent, undefined, 'Accountant must be a top-level window so Cortex remains reachable.');
assert.equal(window.options.webPreferences.nodeIntegration, false, 'Accountant window must not enable Node integration.');
assert.equal(window.options.webPreferences.contextIsolation, true, 'Accountant window must keep context isolation.');
assert.equal(window.options.webPreferences.sandbox, true, 'Accountant window must remain sandboxed.');
assert.equal(controller.status().open, true, 'Accountant must report open after first Open.');
const accountantEvent = { sender: window.webContents, senderFrame: window.webContents.mainFrame };
assert.equal(controller.isSender(accountantEvent), true, 'Accountant must recognize only its own top-frame sender.');
const openGoogleConsent = handlers.get('accountant-open-google-consent');
const consentUrl = 'https://accounts.google.com/o/oauth2/v2/auth?client_id=x';
await openGoogleConsent(accountantEvent, { url: consentUrl });
assert.equal(mainWindow.minimized, false, 'Google consent handoff must restore the main Cortex window.');
assert.equal(mainWindow.visible, true, 'Google consent handoff must show the main Cortex window.');
assert.equal(mainWindow.focused, true, 'Google consent handoff must focus the main Cortex window.');
assert.deepEqual(mainMessages, [['accountant:google-consent', { url: consentUrl }]], 'Google consent handoff must forward only the Google OAuth URL to the main Internal Browser.');
await assert.rejects(
  () => openGoogleConsent(accountantEvent, { url: 'https://evil.example/o/oauth2/v2/auth' }),
  /google_consent_unavailable/,
  'Google consent handoff must reject non-Google URLs.',
);
await assert.rejects(
  () => openGoogleConsent({ sender: { id: 99 }, senderFrame: { url: window.url } }, { url: consentUrl }),
  /ACCOUNTANT_UI_FORBIDDEN/,
  'Google consent handoff must reject a foreign renderer.',
);

window.focused = false;
await opener({ sender: { id: 7 } });
assert.equal(FakeBrowserWindow.instances.length, 1, 'Second Open must focus the existing window, not create a worker/window duplicate.');
assert.equal(window.focused, true, 'Second Open must focus the existing Accountant window.');
await opener({ sender: { id: 7 } }, { accountId: 'wa_0123456789abcdef01234567' });
assert.equal(window.url, 'http://127.0.0.1:3100/accountant?accountId=wa_0123456789abcdef01234567', 'Open from an account row must select that account in the existing window.');
entitlementActive = false;
await assert.rejects(
  () => opener({ sender: { id: 7 } }),
  /active Whop subscription/,
  'Accountant Open must recheck entitlement before refocusing an existing window.',
);
await assert.rejects(
  () => opener({ sender: { id: 99 } }),
  /only be opened from the Cortex workspace/,
  'Accountant Open must reject a non-workspace renderer.',
);

controller.dispose();
assert.equal(handlers.has('accountant-open'), false, 'Disposal must remove Accountant IPC handlers.');

const [
  controllerSource,
  rendererSource,
  pageSource,
  preloadSource,
  accountantPreloadSource,
  mainSource,
  appStoreSource,
  botSource,
  botManagerSource,
  accountantConfigSource,
  groupRefreshRouteSource,
  settingsSource,
  workspaceSource,
] = await Promise.all([
  readFile(path.join(root, 'electron', 'accountant-main.js'), 'utf8'),
  readFile(path.join(root, 'components', 'accountant', 'AccountantApp.tsx'), 'utf8'),
  readFile(path.join(root, 'app', 'accountant', 'page.tsx'), 'utf8'),
  readFile(path.join(root, 'electron', 'preload.js'), 'utf8'),
  readFile(path.join(root, 'electron', 'accountant-preload.js'), 'utf8'),
  readFile(path.join(root, 'electron', 'main.js'), 'utf8'),
  readFile(path.join(root, 'lib', 'appstore.ts'), 'utf8'),
  readFile(messengerSource('bot', 'index.js'), 'utf8'),
  readFile(path.join(root, 'lib', 'bot-manager.ts'), 'utf8'),
  readFile(path.join(root, 'lib', 'accountant-config.ts'), 'utf8'),
  readFile(path.join(root, 'app', 'api', 'accountant', 'groups', 'route.ts'), 'utf8'),
  readFile(path.join(root, 'components', 'AccountantSettingsModal.tsx'), 'utf8'),
  readFile(path.join(root, 'components', 'SessionsApp.tsx'), 'utf8'),
]);

assert(controllerSource.includes("new URL('/accountant', getAppUrl())"), 'Controller must load the dedicated Accountant page.');
assert(!controllerSource.includes("require('child_process')") && !controllerSource.includes("bot/index.js"), 'Window controller must not start a second bot worker.');
assert(!controllerSource.includes('{ parent }'), 'Controller must not make Accountant a child window that obscures Cortex.');
assert(rendererSource.includes('/api/bot?accountId=') && rendererSource.includes('whatsappAccounts.selectedId'), 'Dashboard must scope the existing bot lifecycle route to the selected account.');
assert(rendererSource.includes('/api/accountant?accountId='), 'Dashboard must scope Accountant configuration to the selected account.');
assert(rendererSource.includes('/api/bot/qr?accountId='), 'Dashboard must render the selected account QR lifecycle.');
assert(/<WhatsAppAccountRoles[\s\S]*?onSelect=\{whatsappAccounts\.select\}/.test(rendererSource), 'Dashboard must expose a keyboard-accessible WhatsApp account picker.');
assert(rendererSource.includes('Log in to WhatsApp'), 'Dashboard must describe the required WhatsApp login before group configuration.');
assert(rendererSource.includes('AccountantSettingsModal'), 'Dashboard must retain the existing company/connector settings flow.');
assert(pageSource.includes('NativeViewOcclusionProvider'), 'Dedicated page must support the reused settings overlay.');
assert(preloadSource.includes("ipcRenderer.invoke('accountant-open', { accountId })"), 'Main workspace preload must expose account-scoped Accountant Open.');
assert(preloadSource.includes("ipcRenderer.on('accountant:google-consent'"), 'Main preload must deliver Accountant Google consent URLs to the workspace Internal Browser.');
assert(accountantPreloadSource.includes("accountant-open-google-consent") && accountantPreloadSource.includes("google-account-setup:start"), 'Accountant preload must expose Google setup and the fixed consent handoff so Connect works inline.');
{
  // Every method the shared Google setup UI calls must exist in both windows.
  const methods = [...preloadSource.matchAll(/ipcRenderer\.invoke\('google-account-setup:([a-z-]+)'/g)].map((m) => m[1]);
  for (const method of new Set(methods)) {
    assert(accountantPreloadSource.includes(`google-account-setup:${method}`), `Accountant preload must expose google-account-setup:${method} like the main preload.`);
  }
}
assert(!accountantPreloadSource.includes('webFrame'), 'Accountant preload must not inject into the main world.');
assert(!accountantPreloadSource.includes('fs') && !accountantPreloadSource.includes('child_process'), 'Accountant preload must not expose filesystem or process access.');
assert(mainSource.includes("require('./accountant-main')"), 'Electron main must construct the Accountant controller.');
assert(controllerSource.includes("webContents.send('accountant:google-consent', { url })"), 'Accountant Google consent must open in the main workspace Internal Browser.');
assert(workspaceSource.includes('onGoogleConsent?.('), 'Main workspace must open Accountant Google consent in its Internal Browser.');
assert(appStoreSource.includes("name: 'WhatsApp Accountant'"), 'App Store must label the integrated feature as WhatsApp Accountant.');
assert(appStoreSource.includes('installer: \'script\''), 'App Store must install the separate runtime.');
assert(appStoreSource.includes('WHATSAPP_AUTOREPLY_PRODUCT,'), 'WhatsApp Accountant must remain in the bundled App Store catalog.');
assert(botSource.includes("window.require('WAWebCollections')") && botSource.includes('Chat.getModelsArray()'), 'Connected WhatsApp must scan its already-cached chats for groups.');
assert(botSource.includes('process.env.CORTEX_PROJECT_DIR'), 'Development bot source must retain the configured Cortex state root.');
assert(botSource.includes("'cortex-stop'") && botSource.includes('await client.destroy()'), 'Bot stop must close the WhatsApp Web client before exiting.');
assert(botSource.includes("logEvent('group_observed'"), 'Observed groups must be persisted for the Accountant settings UI.');
assert(botSource.includes('members: group.members'), 'Observed group events must persist cached member details.');
assert(botSource.includes("'accountant-refresh-groups'"), 'Bot must accept the fixed group-refresh command.');
assert(botManagerSource.includes("'ipc'"), 'Bot manager must create an IPC channel for the fixed group-refresh command.');
assert(botManagerSource.includes('resolveMessengerRuntime'), 'Manager must execute an installed App Store runtime.');
assert(botManagerSource.includes("state: 'stopping'") && botManagerSource.includes('detached: true'), 'Bot manager must keep stopping visible and isolate the browser process group.');
assert(accountantConfigSource.includes('observedMembers(event.members)'), 'Accountant snapshots must retain observed member details.');
assert(botManagerSource.includes('refreshBotGroups'), 'Bot manager must wait for the existing bot to return group results.');
assert(groupRefreshRouteSource.includes('refreshBotGroups'), 'Group refresh route must delegate only to the existing bot manager.');
assert(settingsSource.includes("fetch('/api/accountant/groups'") && settingsSource.includes('accountId'), 'Settings refresh must fetch groups from the selected account rather than merely rereading the event log.');
assert(settingsSource.includes('accountant-member-picker'), 'Settings must render discovered members as selectable employees.');
assert(settingsSource.includes('<GoogleAccountSection onOpenInternalBrowser={openConsentInMainWindow} />'), 'Accountant Google view must show connection state and connect inline.');

console.log('Accountant native-window flow verified.');
