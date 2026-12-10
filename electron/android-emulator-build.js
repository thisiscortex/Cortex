'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const MAX_SCAN = 5_000;
const MAX_DEPTH = 4;
const MAX_OUTPUT = 8 * 1024 * 1024;
const BUILD_TIMEOUT_MS = 10 * 60_000;
const SKIP = new Set(['.git', '.gradle', '.next', 'build', 'dist', 'dist-electron', 'node_modules', 'vendor']);

function coded(message, code, status = 400) { return Object.assign(new Error(message), { code, status }); }
function regular(candidate, platform, executable = false) {
  try {
    const resolved = fs.realpathSync.native(candidate);
    const stat = fs.statSync(resolved);
    if (!stat.isFile() || (executable && platform !== 'win32' && (stat.mode & 0o111) === 0)) return null;
    return resolved;
  } catch { return null; }
}
function canonicalRoot(value) {
  if (typeof value !== 'string' || !path.isAbsolute(value) || value.length > 4096) throw coded('The Android build workspace is unavailable.', 'android_emulator_workspace_invalid', 403);
  try { const root = fs.realpathSync.native(value); if (fs.statSync(root).isDirectory()) return root; } catch {}
  throw coded('The Android build workspace no longer exists.', 'android_emulator_workspace_missing', 409);
}

function discoverGradleProjects(workspaceRoot) {
  const root = canonicalRoot(workspaceRoot);
  const queue = [{ directory: root, depth: 0 }];
  const projects = [];
  let scanned = 0;
  while (queue.length) {
    const current = queue.shift();
    const jar = path.join(current.directory, 'gradle', 'wrapper', 'gradle-wrapper.jar');
    const settings = ['settings.gradle.kts', 'settings.gradle'].find((name) => fs.existsSync(path.join(current.directory, name)));
    if (settings && regular(jar, process.platform)) {
      const relative = path.relative(root, current.directory) || '.';
      projects.push(Object.freeze({ id: relative.replaceAll(path.sep, '/'), directory: current.directory, wrapperJar: fs.realpathSync.native(jar) }));
      continue;
    }
    if (current.depth >= MAX_DEPTH) continue;
    let entries;
    try { entries = fs.readdirSync(current.directory, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      scanned += 1;
      if (scanned > MAX_SCAN) throw coded('The Gradle project search exceeded its bounded workspace scan.', 'android_emulator_workspace_too_large');
      if (!entry.isDirectory() || entry.isSymbolicLink() || SKIP.has(entry.name)) continue;
      queue.push({ directory: path.join(current.directory, entry.name), depth: current.depth + 1 });
    }
  }
  return projects;
}

function resolveJava({ platform, env, home, explicit }) {
  const suffix = platform === 'win32' ? '.exe' : '';
  const candidates = [
    explicit,
    env.CORTEX_ANDROID_JAVA,
    env.JAVA_HOME ? path.join(env.JAVA_HOME, 'bin', `java${suffix}`) : null,
    platform === 'darwin' ? '/Applications/Android Studio.app/Contents/jbr/Contents/Home/bin/java' : null,
    platform === 'win32' && env.ProgramFiles ? path.join(env.ProgramFiles, 'Android', 'Android Studio', 'jbr', 'bin', 'java.exe') : null,
    platform === 'win32' ? path.join(home, 'AppData', 'Local', 'Programs', 'Android Studio', 'jbr', 'bin', 'java.exe') : null,
  ].filter(Boolean);
  for (const candidate of candidates) { const found = regular(candidate, platform, true); if (found) return found; }
  throw coded('Android build requires the Java runtime bundled with Android Studio or JAVA_HOME.', 'android_emulator_java_missing', 409);
}

function resolveAapt(sdkRoot, platform) {
  const root = path.join(sdkRoot, 'build-tools');
  let versions;
  try { versions = fs.readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory() && !entry.isSymbolicLink()).map((entry) => entry.name); } catch { versions = []; }
  versions.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  for (const version of versions) {
    const found = regular(path.join(root, version, platform === 'win32' ? 'aapt.exe' : 'aapt'), platform, true);
    if (found) return found;
  }
  throw coded('Android SDK Build-Tools with aapt are required to launch an APK.', 'android_emulator_aapt_missing', 409);
}

function findApks(root) {
  const queue = [{ directory: root, depth: 0 }];
  const result = [];
  let scanned = 0;
  while (queue.length) {
    const current = queue.shift();
    let entries;
    try { entries = fs.readdirSync(current.directory, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      scanned += 1;
      if (scanned > MAX_SCAN) throw coded('The Android build output scan exceeded its bound.', 'android_emulator_output_too_large', 502);
      const absolute = path.join(current.directory, entry.name);
      if (entry.isFile() && !entry.isSymbolicLink() && entry.name.endsWith('.apk')) result.push(absolute);
      else if (entry.isDirectory() && !entry.isSymbolicLink() && current.depth < 8) queue.push({ directory: absolute, depth: current.depth + 1 });
    }
  }
  return result.sort();
}

function parseBadging(raw) {
  const text = String(raw || '');
  const packageName = /^package:\s+name='([A-Za-z0-9._]+)'/m.exec(text)?.[1] || '';
  const activity = /^launchable-activity:\s+name='([^']+)'/m.exec(text)?.[1] || '';
  if (!/^[A-Za-z][A-Za-z0-9._]{1,254}$/.test(packageName) || !/^[A-Za-z0-9_.$]+$/.test(activity)) {
    throw coded('The debug APK has no valid launchable activity.', 'android_emulator_apk_invalid', 502);
  }
  return { packageName, activity };
}

function safeEnv({ home, tmp, gradleHome, sdkRoot, javaPath }) {
  const env = {};
  for (const key of ['LANG', 'LC_ALL', 'LC_CTYPE', 'LOGNAME', 'PATH', 'SHELL', 'USER', 'SystemRoot', 'WINDIR']) {
    if (typeof process.env[key] === 'string' && process.env[key]) env[key] = process.env[key];
  }
  env.HOME = home;
  env.TMPDIR = tmp;
  env.TEMP = tmp;
  env.TMP = tmp;
  env.GRADLE_USER_HOME = gradleHome;
  env.ANDROID_HOME = sdkRoot;
  env.ANDROID_SDK_ROOT = sdkRoot;
  env.JAVA_HOME = path.dirname(path.dirname(javaPath));
  return env;
}

async function run(exec, command, args, options) {
  try {
    return await exec(command, args, { cwd: options.cwd, timeout: options.timeout, signal: options.signal, maxBuffer: MAX_OUTPUT, env: options.env, windowsHide: true });
  } catch (error) {
    if (options.signal?.aborted || error?.name === 'AbortError' || error?.code === 'ABORT_ERR') throw coded('The Android build was stopped.', 'android_emulator_build_cancelled', 409);
    throw coded(options.failure, options.code, 502);
  }
}

async function buildInstallLaunchAndroid({ workspaceRoot, project: selectedId, serial, sdkRoot, adbPath, platform = process.platform, env = process.env, home = os.homedir(), javaPath, exec, signal, onPhase = () => {} }) {
  const root = canonicalRoot(workspaceRoot);
  const projects = discoverGradleProjects(root);
  if (!projects.length) throw coded('No Gradle wrapper project was found under this session folder.', 'android_emulator_gradle_missing', 409);
  let project;
  if (selectedId) project = projects.find((entry) => entry.id === selectedId);
  else if (projects.length === 1) project = projects[0];
  if (!project) throw coded(`Choose one Gradle project: ${projects.map((entry) => entry.id).slice(0, 20).join(', ')}`, 'android_emulator_gradle_project_required', 409);
  const java = resolveJava({ platform, env, home, explicit: javaPath });
  const aapt = resolveAapt(sdkRoot, platform);
  const operation = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-android-emulator-build-'));
  const buildHome = path.join(operation, 'home');
  const tmp = path.join(operation, 'tmp');
  const gradleHome = path.join(operation, 'gradle-home');
  const outputs = path.join(operation, 'outputs');
  for (const directory of [buildHome, tmp, gradleHome, outputs]) fs.mkdirSync(directory, { mode: 0o700 });
  const initScript = path.join(operation, 'cortex-output.gradle');
  fs.writeFileSync(initScript, `allprojects { p -> def n = p.path == ':' ? 'root' : p.path.substring(1).replace(':','/'); p.layout.buildDirectory.set(new File(${JSON.stringify(outputs)}, n)) }\n`, { mode: 0o600 });
  const childEnv = safeEnv({ home: buildHome, tmp, gradleHome, sdkRoot, javaPath: java });
  try {
    onPhase('building');
    await run(exec, java, ['-Dorg.gradle.appname=gradlew', '-classpath', project.wrapperJar, 'org.gradle.wrapper.GradleWrapperMain', '--no-daemon', '--console=plain', '--init-script', initScript, 'assembleDebug'], {
      cwd: project.directory, timeout: BUILD_TIMEOUT_MS, signal, env: childEnv,
      failure: 'The Android Gradle debug build failed.', code: 'android_emulator_gradle_build_failed',
    });
    const apks = findApks(outputs);
    if (apks.length !== 1) throw coded(apks.length ? 'The Gradle build produced multiple APKs; choose a more specific project.' : 'The Gradle build produced no debug APK.', 'android_emulator_apk_ambiguous', 409);
    const apk = apks[0];
    const badging = await run(exec, aapt, ['dump', 'badging', apk], {
      cwd: project.directory, timeout: 15_000, signal, env: childEnv,
      failure: 'The Android APK manifest could not be read.', code: 'android_emulator_apk_invalid',
    });
    const identity = parseBadging(badging.stdout);
    onPhase('installing');
    await run(exec, adbPath, ['-s', serial, 'install', '-r', '-t', apk], {
      cwd: project.directory, timeout: 120_000, signal, env: childEnv,
      failure: 'The APK could not be installed on the attached emulator.', code: 'android_emulator_install_failed',
    });
    onPhase('launching');
    await run(exec, adbPath, ['-s', serial, 'shell', 'am', 'start', '-n', `${identity.packageName}/${identity.activity}`], {
      cwd: project.directory, timeout: 30_000, signal, env: childEnv,
      failure: 'The Android app could not be launched.', code: 'android_emulator_launch_failed',
    });
    await run(exec, adbPath, ['-s', serial, 'shell', 'pidof', identity.packageName], {
      cwd: project.directory, timeout: 15_000, signal, env: childEnv,
      failure: 'The launched Android app could not be read back.', code: 'android_emulator_launch_readback_failed',
    });
    onPhase('completed');
    return { project: project.id, packageName: identity.packageName, activity: identity.activity, launched: true };
  } finally {
    fs.rmSync(operation, { recursive: true, force: true });
  }
}

module.exports = { buildInstallLaunchAndroid, discoverGradleProjects, parseBadging, resolveAapt, resolveJava };
