import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

export const W3I_SOURCE_PACKAGE_NAME = 'cortex';
export const W3I_RELEASE_APP_ID = 'com.appfactory123.w3i';
export const W3I_RELEASE_PRODUCT_NAME = 'W3I';
export const W3I_PRODUCT_ID = 'w3i';

interface PackageManifest {
  name?: string;
  build?: { appId?: string; productName?: string };
}

interface W3iProfile {
  id?: string;
  packageName?: string;
  appId?: string;
  productName?: string;
  stateDirectoryName?: string;
  browserPartition?: string;
  release?: { distributionRepository?: string; macArm64Artifact?: string; macX64Artifact?: string; windowsX64Artifact?: string };
}

export function assertW3iReleaseIdentity(
  source: PackageManifest,
  profile: W3iProfile,
): void {
  assert.equal(source.name, W3I_SOURCE_PACKAGE_NAME, 'package.json must retain the shared Cortex source identity');
  assert.equal(source.build?.appId, 'com.local.cortex', 'package.json must retain the shared Cortex appId baseline');
  assert.equal(source.build?.productName, 'Cortex', 'package.json must retain the shared Cortex product baseline');
  assert.equal(profile.id, W3I_PRODUCT_ID);
  assert.equal(profile.packageName, W3I_PRODUCT_ID);
  assert.equal(profile.appId, W3I_RELEASE_APP_ID);
  assert.equal(profile.productName, W3I_RELEASE_PRODUCT_NAME);
  assert.equal(profile.stateDirectoryName, '.cortex-ai-sessions-w3i');
  assert.equal(profile.browserPartition, 'persist:w3i-internal-browser-native');
  assert.match(profile.release?.distributionRepository ?? '', /^[\w.-]+\/[\w.-]+$/);
  assert.equal(profile.release?.macArm64Artifact, 'W3I-arm64.zip');
  assert.equal(profile.release?.macX64Artifact, 'W3I-x64.zip');
  assert.equal(profile.release?.windowsX64Artifact, 'W3I-win-x64.zip');
}

/**
 * Compatibility export for existing callers. Release identity is no longer
 * written into package.json; the selected ProductProfile owns it.
 */
export function withW3iReleaseIdentity(source: PackageManifest): PackageManifest {
  const profile = JSON.parse(fs.readFileSync(path.resolve('products/w3i/profile.json'), 'utf8')) as W3iProfile;
  assertW3iReleaseIdentity(source, profile);
  return structuredClone(source);
}

export function configureW3iReleaseIdentity(packagePath = path.resolve('package.json')): void {
  const source = JSON.parse(fs.readFileSync(packagePath, 'utf8')) as PackageManifest;
  const profilePath = path.resolve(path.dirname(packagePath), 'products/w3i/profile.json');
  const profile = JSON.parse(fs.readFileSync(profilePath, 'utf8')) as W3iProfile;
  assertW3iReleaseIdentity(source, profile);
}

if (import.meta.main) {
  const packagePath = path.resolve(process.argv[2] || 'package.json');
  configureW3iReleaseIdentity(packagePath);
  console.log(`Verified APP_PRODUCT_ID=${W3I_PRODUCT_ID} release profile (${W3I_RELEASE_APP_ID})`);
}
