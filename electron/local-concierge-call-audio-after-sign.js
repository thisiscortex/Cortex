const path = require('node:path');
const {
  assertSignedNotarizedCallAudioApp,
  preflightCallAudioAppRelease,
} = require('./local-concierge-call-audio-app-release');

exports.default = async function afterCallAudioAppSign(context) {
  if (context.electronPlatformName !== 'darwin' || context.packager.platform.name !== 'mac') {
    throw new Error('Call Audio production afterSign ran outside macOS.');
  }
  const release = preflightCallAudioAppRelease();
  const productName = context.packager.appInfo.productFilename;
  const appPath = path.join(context.appOutDir, `${productName}.app`);
  const resourcesPath = path.join(appPath, 'Contents', 'Resources');
  const result = assertSignedNotarizedCallAudioApp({ appPath, resourcesPath, release });
  console.log(`afterSign: verified notarized Cortex app with embedded Call Audio ${result.releaseVersion}`);
};
