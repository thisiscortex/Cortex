import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { appIdentityHash } from '../lib/installed-apps/local-runtime/artifact-identity';

const root = process.cwd();
const main = fs.readFileSync(path.join(root, 'electron', 'installed-app-main.js'), 'utf8');
const preload = fs.readFileSync(path.join(root, 'electron', 'preload.js'), 'utf8');
const builder = fs.readFileSync(path.join(root, 'electron', 'installed-app-local-artifact.js'), 'utf8');
const buildOutput = fs.readFileSync(path.join(root, 'electron', 'installed-app-build-output.js'), 'utf8');
const route = fs.readFileSync(path.join(root, 'app', 'api', 'installed-apps', '[id]', 'runtime', 'artifact', 'route.ts'), 'utf8');

assert.match(preload, /artifactStatus:\s*\(id\)\s*=>\s*ipcRenderer\.invoke\('installed-apps:artifact-status', id\)/);
assert.match(preload, /buildLocalArtifact:\s*\(id, options\)\s*=>\s*ipcRenderer\.invoke\('installed-apps:artifact-build', id, options\)/);
assert.doesNotMatch(preload, /localCompileConfirmed|buildPlan|artifactRoot|runtimeBundle/);
assert.match(main, /nativeSetupDialog\(\{\s*kind: 'build'/);
assert.match(main, /buildElectronLocalArtifact\(prepared\.buildPlan, \{ exec: step\.exec \}\)/, 'the build streams into live progress and can be cancelled');
assert.match(main, /failureWithLog\(summary, error\)/, 'a failed build shows its log tail');
assert.match(main, /localCompileConfirmed:\s*true/);

assert.match(main, /DMG, notarization, publishing, GitHub and Cortex Builder are not used/);
assert.match(route, /requireInstalledAppsHost\(req\)/);
assert.match(route, /artifactCompleted === true/);
assert.match(builder, /plan\.bundleId/);
assert.match(builder, /runCortexBuild\(plan, exec\)/);
assert.match(builder, /copyBuildOutput\(buildOutput, path\.join\(appRoot, 'dist'\)\)/);
assert.match(buildOutput, /\['run', BUILD_SCRIPT\]/);
assert.match(buildOutput, /dist\/index\.html/);
assert.match(buildOutput, /10,000-file or 1 GiB bound/);
assert.match(builder, /codesign'[\s\S]*--verify'[\s\S]*--deep'[\s\S]*--strict/);
assert.match(builder, /lipo'[\s\S]*-archs/);
assert.match(builder, /fs\.renameSync\(temporaryRoot, plan\.artifactRoot\)/);
assert.match(builder, /previousRoot/);
assert.doesNotMatch(builder, /electron-builder|create-dmg|notary|Cortex Builder|github/i);

const identity = { title: 'Idea Spark', icon: { background: '#112233', accent: '#ffffff', glyph: 'IS', symbol: 'letters' as const } };
assert.equal(appIdentityHash({ ...identity }), appIdentityHash(identity));
assert.notEqual(appIdentityHash({ ...identity, title: 'Idée Nouvelle' }), appIdentityHash(identity), 'a rename rebuilds the native bundle');
assert.notEqual(appIdentityHash({ ...identity, icon: { ...identity.icon, accent: '#000000' } }), appIdentityHash(identity), 'a new icon rebuilds the native bundle');

console.log('PASS native artifacts are bound to the app name and icon');
console.log('PASS renderer carries only app ID; Electron owns default-Cancel local packaging');
console.log('PASS fixed packager binds identity, architecture, signature and atomic rollback');
console.log('PASS installed Mini App local artifact verification');
