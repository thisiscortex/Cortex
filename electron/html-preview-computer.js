'use strict';

// Native services for computer control from a hosted HTML preview (see the
// `computer` option of html-preview-cli.js). Every decision is made here, in the
// main process, through native dialogs: the previewed page never chooses apps,
// never sees a consent and can only press Stop.

const appLocale = require('./app-locale');
const path = require('node:path');
const { execFile } = require('node:child_process');

function readBundleId(appPath) {
  return new Promise((resolve, reject) => {
    execFile('/usr/bin/plutil', ['-extract', 'CFBundleIdentifier', 'raw', '-o', '-', path.join(appPath, 'Contents', 'Info.plist')], { timeout: 5000 }, (error, stdout) => {
      const id = String(stdout || '').trim();
      return error || !/^[A-Za-z0-9][A-Za-z0-9.-]{0,127}$/.test(id) ? reject(new Error('That is not an application.')) : resolve(id);
    });
  });
}

function createPreviewComputerServices({ dialog, BrowserWindow, driverExecutable, app = null, platform = process.platform, bundleIdOf = readBundleId }) {
  const windowOf = (sender) => BrowserWindow.fromWebContents?.(sender) ?? undefined;
  const names = (apps) => apps.map((item) => item.name || item.bundleId || item.executable);
  return {
    driverExecutable,
    async pickApps(sender) {
      const mac = platform === 'darwin';
      const picked = await dialog.showOpenDialog(windowOf(sender), {
        title: appLocale.t('previewPickTitle'),
        properties: ['openFile', 'multiSelections', ...(mac ? ['openDirectory'] : [])],
        defaultPath: mac ? '/Applications' : undefined,
        filters: mac ? [{ name: appLocale.t('previewFilterApps'), extensions: ['app'] }] : [{ name: appLocale.t('previewFilterApps'), extensions: ['exe'] }],
      });
      if (picked.canceled || !picked.filePaths.length) return null;
      const apps = [];
      for (const file of picked.filePaths.slice(0, 16)) {
        const name = path.basename(file).replace(/\.(app|exe)$/i, '');
        apps.push(mac ? { bundleId: await bundleIdOf(file), name } : { executable: file, name });
      }
      return apps;
    },
    async confirm(sender, { apps }) {
      const answer = await dialog.showMessageBox(windowOf(sender), {
        type: 'warning', buttons: [appLocale.t('btnCancel'), appLocale.t('btnAllow')], defaultId: 0, cancelId: 0,
        message: appLocale.t('previewConfirmTitle'),
        detail: `${names(apps).join('\n')}\n\n${appLocale.t('previewConfirmDetail')}`,
        checkboxLabel: appLocale.t('previewConfirmCheck'), checkboxChecked: false,
      });
      return answer.response === 1 ? { mutation: answer.checkboxChecked === true } : null;
    },
    async confirmMutation(sender, { apps }) {
      const answer = await dialog.showMessageBox(windowOf(sender), {
        type: 'warning', buttons: [appLocale.t('btnDenyTask'), appLocale.t('btnAllowTask')], defaultId: 0, cancelId: 0,
        message: appLocale.t('previewMutTitle'),
        detail: `${names(apps).join(', ')}\n\n${appLocale.t('previewMutDetail')}`,
      });
      return answer.response === 1;
    },
    onActiveChange(_sender, active) {
      if (platform === 'darwin') app?.dock?.setBadge(active ? 'AI' : '');
    },
  };
}

module.exports = { createPreviewComputerServices };
