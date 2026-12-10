const path = require('node:path');
const { productUserDataDirectory } = require('./product-profile');
const { APP_ID } = require('./installed-app-shell');

const DEVELOPMENT_INSTANCE_FLAG = 'CORTEX_ELECTRON_DEV_INSTANCE';

/**
 * Give `electron:dev` its own native profile and singleton lock. The launcher
 * separately isolates Cortex mutable state while provider homes stay shared.
 */
function applyDevelopmentInstanceIdentity(app, profile, env = process.env, argv = process.argv) {
  const shellId = argv.find((value) => typeof value === 'string' && value.startsWith('--installed-app-shell='))?.slice('--installed-app-shell='.length);
  const developmentShell = process.platform === 'win32' && argv.includes('--installed-app-development') && APP_ID.test(shellId || '');
  const enabled = app.isPackaged !== true && (env[DEVELOPMENT_INSTANCE_FLAG] === '1' || developmentShell);
  const name = enabled ? `${profile.marketingName} Development` : profile.marketingName;
  const userData = enabled
    ? path.join(app.getPath('appData'), `${profile.electronUserDataName} Development`)
    : productUserDataDirectory(profile, app.getPath('appData'));
  const appUserModelId = enabled ? `${profile.appId}.development` : profile.appId;

  app.setName(name);
  app.setPath('userData', userData);
  app.setPath('sessionData', userData);

  return Object.freeze({ development: enabled, name, userData, appUserModelId });
}

module.exports = {
  DEVELOPMENT_INSTANCE_FLAG,
  applyDevelopmentInstanceIdentity,
};
