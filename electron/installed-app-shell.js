'use strict';

const fs = require('node:fs');
const path = require('node:path');

const APP_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function installedAppShellProductId(argv = process.argv) {
  const id = argv.find((value) => typeof value === 'string' && value.startsWith('--installed-app-shell='))?.slice('--installed-app-shell='.length);
  if (!APP_ID.test(id || '')) return null;
  const product = argv.find((value) => typeof value === 'string' && value.startsWith('--installed-app-product='))?.slice('--installed-app-product='.length);
  return product === 'cortex' || product === 'w3i' ? product : null;
}

function cleanTitle(value) {
  return typeof value === 'string' ? value.replace(/[\0\r\n]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) : '';
}

function readInstalledAppShellDescriptor({ resourcesPath = process.resourcesPath, argv = process.argv } = {}) {
  const argument = (Array.isArray(argv) ? argv : []).find((value) => typeof value === 'string' && value.startsWith('--installed-app-shell='));
  const argumentId = argument?.slice('--installed-app-shell='.length) || '';
  if (argumentId) return APP_ID.test(argumentId) ? Object.freeze({ version: 1, id: argumentId, title: '' }) : null;
  try {
    const value = JSON.parse(fs.readFileSync(path.join(resourcesPath, 'installed-app-shell.json'), 'utf8'));
    if (![1, 2, 3].includes(value?.version) || !APP_ID.test(value.id || '')) return null;
    return Object.freeze({ version: value.version, id: value.id, title: cleanTitle(value.title) });
  } catch { return null; }
}

function applyInstalledAppShellIdentity({ app, profile, descriptor }) {
  if (!descriptor) return null;
  const ownerName = process.platform === 'win32'
    ? path.basename(app.getPath('userData') || profile.electronUserDataName)
    : profile.electronUserDataName;
  const root = path.join(app.getPath('appData'), `${ownerName} Installed Apps`);
  const userData = path.join(root, descriptor.id);
  app.setName(descriptor.title || `${profile.marketingName} App`);
  app.setPath('userData', userData);
  app.setPath('sessionData', userData);
  const appUserModelId = `${profile.appId}.installed-app.${descriptor.id}`;
  if (process.platform === 'win32') app.setAppUserModelId(appUserModelId);
  return Object.freeze({ userData, appUserModelId });
}

module.exports = { APP_ID, applyInstalledAppShellIdentity, installedAppShellProductId, readInstalledAppShellDescriptor };
