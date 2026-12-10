/**
 * Deterministic checks for the Call Assistant App Store product.
 *
 * These cover the closed dependency policy, the catalog registration, the exact
 * gate set an install grants, and the two appliers that carry it into the Next
 * server and Electron main. They never probe CoreAudio, install anything, place
 * a call, or request an administrator approval.
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import './verify-call-assistant-windows-dependencies';
import './verify-call-assistant-windows-reboot';
import {
  CALL_ASSISTANT_ELEVATED_HELPER_SCRIPT,
  callAssistantInstallScript,
  callAssistantRestartNotice,
  resolveCallAssistantGuardBuildSource,
  windowsCallAssistantCommand,
} from '../lib/call-assistant-installer';
import {
  BUNDLED_APP_STORE_PRODUCTS,
  CALL_ASSISTANT_PRODUCT,
  CALL_ASSISTANT_PRODUCT_ID,
  KNOWN_PRODUCT_IDS,
} from '../lib/appstore';
import {
  callAssistantPlanBlockError,
  countAudioEndpoint,
  planCallAssistantDependencies,
  type CallAssistantDependencyProbe,
} from '../lib/call-assistant/dependencies';
import {
  CALL_ASSISTANT_GRANTED_FLAGS,
  CALL_ASSISTANT_WINDOWS_GRANTED_FLAGS,
  CALL_ASSISTANT_GUARD_PATH_KEY,
  CALL_ASSISTANT_NEVER_GRANTED_FLAG_KEYS,
} from '../lib/call-assistant/grant';

let checks = 0;
function check(name: string, run: () => void) {
  run();
  checks += 1;
  console.log(`ok ${name}`);
}

const READY_INVENTORY = [
  'Audio:',
  '    Devices:',
  '        BlackHole 2ch:',
  '        BlackHole 16ch:',
  '        Mac mini Speakers:',
].join('\n');

function probe(overrides: Partial<CallAssistantDependencyProbe> = {}): CallAssistantDependencyProbe {
  return {
    platform: 'darwin',
    audioInventory: READY_INVENTORY,
    homebrewPath: '/opt/homebrew/bin/brew',
    switchAudioSourcePath: '/opt/homebrew/bin/SwitchAudioSource',
    ...overrides,
  };
}

check('an exact device heading is counted once', () => {
  assert.equal(countAudioEndpoint('BlackHole 2ch', READY_INVENTORY), 1);
});

check('a similarly named device is never adopted', () => {
  const inventory = [READY_INVENTORY, '        WA Bot Mic 2ch:', '        Cortex BlackHole 2ch:'].join('\n');
  assert.equal(countAudioEndpoint('BlackHole 2ch', inventory), 1);
});

check('a satisfied host needs no install', () => {
  const plan = planCallAssistantDependencies(probe());
  assert.equal(plan.ready, true);
  assert.deepEqual(plan.install, []);
  assert.deepEqual(plan.blocked, []);
  assert.equal(callAssistantPlanBlockError(plan), null);
});

check('Windows reports both reviewed audio prerequisites', () => {
  const plan = planCallAssistantDependencies(probe({
    platform: 'win32',
    audioInventory: '',
    homebrewPath: null,
    switchAudioSourcePath: null,
    voiceMeeterInstalled: false,
    vbCableInstalled: false,
  }));
  assert.equal(plan.supported, true);
  assert.equal(plan.ready, false);
  assert.deepEqual(plan.install, ['voicemeeter-banana', 'vb-cable']);
  assert.deepEqual(plan.blocked, []);
});

check('Windows becomes ready when VoiceMeeter and VB-CABLE are present', () => {
  const plan = planCallAssistantDependencies(probe({
    platform: 'win32',
    audioInventory: '',
    homebrewPath: null,
    switchAudioSourcePath: null,
    voiceMeeterInstalled: true,
    vbCableInstalled: true,
  }));
  assert.equal(plan.supported, true);
  assert.equal(plan.ready, true);
  assert.deepEqual(plan.install, []);
  assert.deepEqual(plan.blocked, []);
});

check('Windows installs only the missing prerequisite', () => {
  const plan = planCallAssistantDependencies(probe({
    platform: 'win32',
    audioInventory: '',
    homebrewPath: null,
    switchAudioSourcePath: null,
    voiceMeeterInstalled: true,
    vbCableInstalled: false,
  }));
  assert.equal(plan.ready, false);
  assert.deepEqual(plan.install, ['vb-cable']);
  assert.equal(plan.dependencies.find((dependency) => dependency.id === 'voicemeeter-banana')?.state, 'satisfied');
});

check('a missing endpoint is repairable through Homebrew', () => {
  const plan = planCallAssistantDependencies(probe({
    audioInventory: ['Audio:', '    Devices:', '        BlackHole 2ch:'].join('\n'),
  }));
  assert.equal(plan.ready, false);
  assert.deepEqual(plan.install, ['blackhole-16ch']);
  assert.deepEqual(plan.blocked, []);
  assert.equal(callAssistantPlanBlockError(plan), null);
});

check('a missing SwitchAudioSource is repairable', () => {
  const plan = planCallAssistantDependencies(probe({ switchAudioSourcePath: null }));
  assert.deepEqual(plan.install, ['switchaudio-osx']);
});

check('duplicate endpoints block instead of installing again', () => {
  const plan = planCallAssistantDependencies(probe({
    audioInventory: [READY_INVENTORY, '        BlackHole 16ch:'].join('\n'),
  }));
  assert.equal(plan.ready, false);
  assert.deepEqual(plan.install, []);
  assert.equal(plan.blocked.length, 1);
  assert.equal(plan.blocked[0].id, 'blackhole-16ch');
  assert.match(callAssistantPlanBlockError(plan) || '', /Remove the duplicates/);
});

check('an absent Homebrew blocks and is never installed for the user', () => {
  const plan = planCallAssistantDependencies(probe({
    homebrewPath: null,
    audioInventory: 'Audio:\n    Devices:\n',
    switchAudioSourcePath: null,
  }));
  assert.deepEqual(plan.install, []);
  assert.equal(plan.blocked.length, 4);
  assert.equal(plan.dependencies.every((dependency) => !dependency.repairable), true);
});

check('an unsupported host is rejected without a setup path', () => {
  const plan = planCallAssistantDependencies(probe({ platform: 'linux' }));
  assert.equal(plan.supported, false);
  assert.equal(plan.ready, false);
  assert.equal(callAssistantPlanBlockError(plan), 'The Call Assistant requires macOS or Windows.');
});

check('the product is a bundled, script-installed add-on', () => {
  assert.equal(CALL_ASSISTANT_PRODUCT.installer, 'script');
  assert.equal(CALL_ASSISTANT_PRODUCT.kind, 'addon');
  assert.match(CALL_ASSISTANT_PRODUCT.description, /Phone Link\/VoiceMeeter development path/i);
  assert.match(CALL_ASSISTANT_PRODUCT.description, /VB-CABLE/i);
  assert.match(CALL_ASSISTANT_PRODUCT.description, /pinned official VB-Audio.*archives/i);
  assert.match(CALL_ASSISTANT_PRODUCT.description, /SHA-256 and Authenticode/i);
  assert.equal(KNOWN_PRODUCT_IDS.has(CALL_ASSISTANT_PRODUCT_ID), true);
  assert.equal(
    BUNDLED_APP_STORE_PRODUCTS.some((product) => product.id === CALL_ASSISTANT_PRODUCT_ID),
    true,
  );
});

check('the install status gives an agent an explicit restart notice', () => {
  const development = callAssistantRestartNotice({
    op: 'install',
    state: 'success',
    platform: 'win32',
    nodeEnv: 'development',
  });
  assert.equal(development.required, true);
  assert.match(development.message || '', /Restart Cortex/);
  assert.match(development.message || '', /Phone Link/);
  const pending = callAssistantRestartNotice({
    op: 'install', state: 'success', platform: 'win32', nodeEnv: 'development', machineRestartRequired: true,
  });
  assert.match(pending.message || '', /Restart Windows/);

  const packaged = callAssistantRestartNotice({
    op: 'install',
    state: 'success',
    platform: 'win32',
    nodeEnv: 'production',
  });
  assert.equal(packaged.required, false);
  assert.match(packaged.message || '', /signed Phone Link audio route/);
  assert.match(callAssistantRestartNotice({
    op: 'install', state: 'success', platform: 'win32', nodeEnv: 'production', machineRestartRequired: true,
  }).message || '', /Restart Windows/);

  assert.deepEqual(callAssistantRestartNotice({ op: 'install', state: 'error' }), {
    required: false,
    message: null,
  });
});

check('the install route accepts the product for script operations', () => {
  const route = fs.readFileSync(
    path.join(process.cwd(), 'app', 'api', 'appstore', 'install', 'route.ts'),
    'utf8',
  ).replace(/\r\n/g, '\n');
  const scriptProducts = route.match(/const SCRIPT_PRODUCT_IDS = new Set\(\[([\s\S]*?)\]\);/)?.[1];
  assert.match(scriptProducts || '', /\bCALL_ASSISTANT_PRODUCT_ID\b/);
  assert.match(route.replace(/\r\n/g, '\n'), /startCallAssistantInstall\(\);/);
  assert.equal(route.includes('voiceMeeterInstaller'), false);
  assert.equal(route.includes('vbCableInstaller'), false);
  assert.match(route, /startCallAssistantUninstall\(\)/);
});

check('the grant opens the call path it promises', () => {
  for (const required of [
    'CORTEX_LOCAL_CONCIERGE_ENABLED',
    'CORTEX_LOCAL_CONCIERGE_UI',
    'CORTEX_LOCAL_CONCIERGE_MCP',
    'CORTEX_LOCAL_CONCIERGE_DIRECT_CALL',
    'CORTEX_LOCAL_CONCIERGE_AUTOMATIC_DIAL',
    'CORTEX_LOCAL_CONCIERGE_PHONE_AUTOMATION',
    'CORTEX_LOCAL_CONCIERGE_BUSINESS_CALL_REALTIME',
  ]) {
    assert.equal(CALL_ASSISTANT_GRANTED_FLAGS[required], '1', `${required} must be granted`);
  }
  // Two gates carry a fixed value rather than an on/off flag.
  assert.equal(CALL_ASSISTANT_GRANTED_FLAGS.CORTEX_LOCAL_CONCIERGE_DEV_PHONE_DIAL_STRATEGY, 'keypad');
  assert.equal(
    CALL_ASSISTANT_GRANTED_FLAGS.CORTEX_LOCAL_CONCIERGE_DEV_CALL_AUDIO_PROFILE,
    'blackhole-dual-development-v1',
  );
  assert.equal(Object.values(CALL_ASSISTANT_GRANTED_FLAGS).every((value) => value !== ''), true);
});

check('the Windows grant selects the development VoiceMeeter profile', () => {
  assert.equal(CALL_ASSISTANT_WINDOWS_GRANTED_FLAGS.CORTEX_LOCAL_CONCIERGE_WINDOWS_CALL_AUDIO, '1');
  assert.equal(CALL_ASSISTANT_WINDOWS_GRANTED_FLAGS.CORTEX_LOCAL_CONCIERGE_WINDOWS_VOICEMEETER, '1');
  assert.equal(
    CALL_ASSISTANT_WINDOWS_GRANTED_FLAGS.CORTEX_LOCAL_CONCIERGE_DEV_CALL_AUDIO_PROFILE,
    'voicemeeter-banana-development-v1',
  );
  assert.equal('CORTEX_LOCAL_CONCIERGE_UNATTENDED' in CALL_ASSISTANT_WINDOWS_GRANTED_FLAGS, false);
  assert.equal('CORTEX_LOCAL_CONCIERGE_PLACES_SEARCH' in CALL_ASSISTANT_WINDOWS_GRANTED_FLAGS, false);
});

check('unattended campaigns and Places discovery are never granted', () => {
  assert.deepEqual([...CALL_ASSISTANT_NEVER_GRANTED_FLAG_KEYS].sort(), [
    'CORTEX_LOCAL_CONCIERGE_PLACES_SEARCH',
    'CORTEX_LOCAL_CONCIERGE_UNATTENDED',
  ]);
  for (const forbidden of CALL_ASSISTANT_NEVER_GRANTED_FLAG_KEYS) {
    assert.equal(forbidden in CALL_ASSISTANT_GRANTED_FLAGS, false, `${forbidden} must never be granted`);
  }
  // The guard path is resolved from install state, never a fixed grant value.
  assert.equal(CALL_ASSISTANT_GUARD_PATH_KEY in CALL_ASSISTANT_GRANTED_FLAGS, false);
});

// Electron main and the Next server each apply the grant in their own process.
// They must read the same list, or dialing and the MCP could disagree.
check('both grant appliers read the one shared flag list', () => {
  const electronApplier = fs.readFileSync(
    path.join(process.cwd(), 'electron', 'call-assistant-grant.js'),
    'utf8',
  );
  assert.match(electronApplier, /granted-flags\.json/);
  assert.equal(electronApplier.includes('CORTEX_LOCAL_CONCIERGE_AUTOMATIC_DIAL'), false);
  const tsApplier = fs.readFileSync(path.join(process.cwd(), 'lib', 'call-assistant', 'grant.ts'), 'utf8');
  assert.match(tsApplier, /granted-flags\.json/);
  assert.equal(tsApplier.includes('CORTEX_LOCAL_CONCIERGE_AUTOMATIC_DIAL'), false);
  // Electron main must apply it before the concierge host and audio guard exist.
  const main = fs.readFileSync(path.join(process.cwd(), 'electron', 'main.js'), 'utf8');
  const grantAt = main.indexOf("require('./call-assistant-grant')");
  assert.ok(grantAt > 0, 'main.js must apply the grant');
  assert.ok(grantAt < main.indexOf('createMacosBlackHoleUsageGuard({'), 'grant must precede the audio guard');
  assert.ok(grantAt < main.indexOf('startLocalConciergeHost('), 'grant must precede the concierge host');
});

check('the packaged Call Assistant resource set is fixed, regular, and signed before Electron starts', () => {
  const copyAssets = fs.readFileSync(path.join(process.cwd(), 'electron', 'copy-assets.mjs'), 'utf8');
  const afterPack = fs.readFileSync(path.join(process.cwd(), 'electron', 'after-pack.js'), 'utf8');
  for (const asset of [
    'granted-flags.json',
    'macos-blackhole-usage-guard',
    "'build.sh'",
    "'main.c'",
  ]) {
    assert.equal(copyAssets.includes(asset), true, `copy-assets must include ${asset}`);
    assert.equal(afterPack.includes(asset), true, `afterPack must verify ${asset}`);
  }
  assert.match(copyAssets, /call-assistant-assets/);
  assert.match(afterPack, /assertPackagedCallAssistantAssets\(dest, \{ requireExecutable: packager\.platform\.name === 'mac' \}\)/);
  assert.match(afterPack, /after external symlink materialization/);

  const { assertPackagedCallAssistantAssets } = require('../electron/after-pack') as {
    assertPackagedCallAssistantAssets: (standaloneDir: string, options?: { requireExecutable?: boolean }) => void;
  };
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-call-assistant-assets-'));
  try {
    const assetRoot = path.join(root, 'call-assistant-assets');
    const assets = [
      ['lib', 'call-assistant', 'granted-flags.json'],
      ['native', 'macos-blackhole-usage-guard', 'scripts', 'build.sh'],
      ['native', 'macos-blackhole-usage-guard', 'src', 'main.c'],
    ] as const;
    for (const sourceParts of assets) {
      const source = path.join(process.cwd(), ...sourceParts);
      const destination = path.join(assetRoot, ...sourceParts.slice(sourceParts[0] === 'lib' ? 2 : 1));
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.copyFileSync(source, destination);
    }
    const buildScript = path.join(assetRoot, 'macos-blackhole-usage-guard', 'scripts', 'build.sh');
    fs.chmodSync(buildScript, 0o555);
    assert.doesNotThrow(() => assertPackagedCallAssistantAssets(root));

    fs.chmodSync(buildScript, 0o444);
    if (process.platform === 'win32') {
      // Windows does not preserve POSIX executable mode bits, so the package
      // hook intentionally does not require them on this platform.
      assert.doesNotThrow(() => assertPackagedCallAssistantAssets(root, { requireExecutable: false }));
    } else {
      assert.throws(() => assertPackagedCallAssistantAssets(root), /not executable/);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

check('Electron resolves a packaged grant only from the fixed signed standalone asset', () => {
  const {
    applyCallAssistantGrant,
    resolveGrantedFlagsFile,
  } = require('../electron/call-assistant-grant') as {
    applyCallAssistantGrant: (input: {
      projectDir: string;
      env: Record<string, string | undefined>;
      platform?: NodeJS.Platform;
      resourcesPath?: string;
      defaultApp?: boolean;
      isPackaged?: boolean;
    }) => string[];
    resolveGrantedFlagsFile: (input: { resourcesPath?: string; defaultApp?: boolean }) => string;
  };
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-call-assistant-packaged-grant-'));
  try {
    const resourcesPath = path.join(root, 'Resources');
    const flagsPath = path.join(resourcesPath, 'standalone', 'call-assistant-assets', 'granted-flags.json');
    fs.mkdirSync(path.dirname(flagsPath), { recursive: true });
    fs.copyFileSync(path.join(process.cwd(), 'lib', 'call-assistant', 'granted-flags.json'), flagsPath);
    const projectDir = path.join(root, 'project');
    fs.mkdirSync(projectDir);
    fs.writeFileSync(
      path.join(projectDir, 'settings.json'),
      JSON.stringify({ installedProducts: { [CALL_ASSISTANT_PRODUCT_ID]: true } }),
    );
    const guard = path.join(projectDir, 'packaged-guard');
    fs.writeFileSync(guard, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    const runDir = path.join(projectDir, '.cortex-run', 'call-assistant');
    fs.mkdirSync(runDir, { recursive: true });
    fs.writeFileSync(path.join(runDir, 'state.json'), JSON.stringify({ blackHoleUsageGuardPath: guard }));
    assert.equal(
      resolveGrantedFlagsFile({ resourcesPath, defaultApp: false }),
      flagsPath,
      'a packaged process must not look inside app.asar for lib/call-assistant',
    );
    const env: Record<string, string | undefined> = {};
    assert.deepEqual(
      applyCallAssistantGrant({ projectDir, env, platform: 'darwin', resourcesPath, defaultApp: false }).sort(),
      [...Object.keys(CALL_ASSISTANT_GRANTED_FLAGS), CALL_ASSISTANT_GUARD_PATH_KEY].sort(),
    );

    fs.unlinkSync(flagsPath);
    assert.deepEqual(
      applyCallAssistantGrant({ projectDir, env: {}, platform: 'darwin', resourcesPath, defaultApp: false }),
      [],
      'a missing packaged resource must fail closed instead of falling back to mutable state',
    );
    assert.match(
      resolveGrantedFlagsFile({ resourcesPath, defaultApp: true }),
      /lib[\\/]call-assistant[\\/]granted-flags\.json$/,
      'Electron development must keep reading the checkout source',
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

check('the packaged installer resolves its guard source only from the signed standalone assets', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-call-assistant-packaged-guard-'));
  try {
    const dataDir = path.join(root, 'Resources', 'standalone');
    const stateDir = path.join(root, 'mutable-state');
    const writeGuardSource = (base: string, mode = 0o555) => {
      const buildScript = path.join(base, 'scripts', 'build.sh');
      const sourceFile = path.join(base, 'src', 'main.c');
      fs.mkdirSync(path.dirname(buildScript), { recursive: true });
      fs.mkdirSync(path.dirname(sourceFile), { recursive: true });
      fs.writeFileSync(buildScript, '#!/bin/sh\nexit 0\n', { mode });
      fs.writeFileSync(sourceFile, 'int main(void) { return 0; }\n', { mode: 0o444 });
      return { buildScript, sourceFile };
    };
    const packaged = writeGuardSource(path.join(
      dataDir,
      'call-assistant-assets',
      'macos-blackhole-usage-guard',
    ));
    const development = writeGuardSource(path.join(stateDir, 'native', 'macos-blackhole-usage-guard'));

    assert.deepEqual(
      resolveCallAssistantGuardBuildSource({
        environment: { NODE_ENV: 'production' },
        dataDir,
        stateDir,
      }),
      packaged,
      'a packaged installer must use its signed standalone source, not mutable state',
    );
    assert.deepEqual(
      resolveCallAssistantGuardBuildSource({
        environment: { NODE_ENV: 'development' },
        dataDir,
        stateDir,
      }),
      development,
      'development retains the checked-out source path',
    );

    if (process.platform !== 'win32') {
      fs.rmSync(packaged.sourceFile);
      fs.symlinkSync(development.sourceFile, packaged.sourceFile);
      assert.equal(
        resolveCallAssistantGuardBuildSource({
          environment: { NODE_ENV: 'production' },
          dataDir,
          stateDir,
        }),
        null,
        'a missing or symlinked packaged source must fail closed without mutable-state fallback',
      );
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The behaviour that actually unblocks dialing, exercised end to end against a
// throwaway project dir. Nothing here touches the real settings or environment.
check('the Electron applier grants only for an installed product', () => {
  const { applyCallAssistantGrant } = require('../electron/call-assistant-grant') as {
    applyCallAssistantGrant: (input: {
      projectDir: string;
      env: Record<string, string | undefined>;
      platform?: NodeJS.Platform;
      resourcesPath?: string;
      defaultApp?: boolean;
      isPackaged?: boolean;
    }) => string[];
  };
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-call-assistant-verify-'));
  try {
    fs.writeFileSync(path.join(projectDir, 'settings.json'), JSON.stringify({ installedProducts: {} }));
    assert.deepEqual(
      applyCallAssistantGrant({ projectDir, env: {}, platform: 'darwin' }),
      [],
      'an uninstalled product must grant nothing',
    );

    fs.writeFileSync(
      path.join(projectDir, 'settings.json'),
      JSON.stringify({ installedProducts: { [CALL_ASSISTANT_PRODUCT_ID]: true } }),
    );
    assert.deepEqual(
      applyCallAssistantGrant({ projectDir, env: {}, platform: 'darwin' }),
      [],
      'a stale installed flag without setup evidence must grant nothing',
    );
    const runDir = path.join(projectDir, '.cortex-run', 'call-assistant');
    fs.mkdirSync(runDir, { recursive: true });
    const realGuard = path.join(projectDir, 'guard-real');
    fs.writeFileSync(realGuard, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    fs.writeFileSync(
      path.join(runDir, 'state.json'),
      JSON.stringify({ blackHoleUsageGuardPath: realGuard }),
    );
    const env: Record<string, string | undefined> = {};
    const applied = applyCallAssistantGrant({ projectDir, env, platform: 'darwin' });
    assert.deepEqual(
      applied.sort(),
      [...Object.keys(CALL_ASSISTANT_GRANTED_FLAGS), CALL_ASSISTANT_GUARD_PATH_KEY].sort(),
    );
    assert.equal(env.CORTEX_LOCAL_CONCIERGE_PHONE_AUTOMATION, '1');
    assert.equal(env.CORTEX_LOCAL_CONCIERGE_DEV_PHONE_DIAL_STRATEGY, 'keypad');
    assert.equal(
      env[CALL_ASSISTANT_GUARD_PATH_KEY],
      realGuard,
      'a backed install exports only its verified guard path',
    );

    fs.writeFileSync(
      path.join(runDir, 'windows-reboot.json'),
      JSON.stringify({ version: 1, bootAtSetup: null, recordedAt: new Date().toISOString() }),
    );
    const windowsEnv: Record<string, string | undefined> = {};
    const windowsApplied = applyCallAssistantGrant({
      projectDir,
      env: windowsEnv,
      platform: 'win32',
      isPackaged: false,
    });
    assert.deepEqual(windowsApplied.sort(), Object.keys(CALL_ASSISTANT_WINDOWS_GRANTED_FLAGS).sort());
    assert.equal(windowsEnv.CORTEX_LOCAL_CONCIERGE_WINDOWS_CALL_AUDIO, '1');
    assert.equal(windowsEnv.CORTEX_LOCAL_CONCIERGE_DEV_CALL_AUDIO_PROFILE, 'voicemeeter-banana-development-v1');

    const packagedWindowsEnv: Record<string, string | undefined> = {};
    assert.deepEqual(
      applyCallAssistantGrant({ projectDir, env: packagedWindowsEnv, platform: 'win32', isPackaged: true }),
      [],
      'packaged Windows must remain fail-closed while the route is development-only',
    );

    // A symlinked guard is refused, matching the development launcher's check.
    // Creating symlinks requires an elevated/developer-mode Windows host, so
    // this filesystem-specific branch is covered on POSIX only.
    if (process.platform !== 'win32') {
      const linkedGuard = path.join(projectDir, 'guard-link');
      fs.symlinkSync(realGuard, linkedGuard);
      fs.writeFileSync(
        path.join(runDir, 'state.json'),
        JSON.stringify({ blackHoleUsageGuardPath: linkedGuard }),
      );
      const linkEnv: Record<string, string | undefined> = {};
      applyCallAssistantGrant({ projectDir, env: linkEnv, platform: 'darwin' });
      assert.equal(linkEnv[CALL_ASSISTANT_GUARD_PATH_KEY], undefined, 'a symlinked guard must be refused');
    }

    fs.writeFileSync(
      path.join(runDir, 'state.json'),
      JSON.stringify({ blackHoleUsageGuardPath: realGuard }),
    );
    const guardEnv: Record<string, string | undefined> = {};
    applyCallAssistantGrant({ projectDir, env: guardEnv, platform: 'darwin' });
    assert.equal(guardEnv[CALL_ASSISTANT_GUARD_PATH_KEY], realGuard);

    // A launcher-set value is never overridden.
    const operatorEnv: Record<string, string | undefined> = { CORTEX_LOCAL_CONCIERGE_DEV_CALL_AUDIO_PROFILE: 'cortex-driver-v1' };
    applyCallAssistantGrant({ projectDir, env: operatorEnv, platform: 'darwin' });
    assert.equal(operatorEnv.CORTEX_LOCAL_CONCIERGE_DEV_CALL_AUDIO_PROFILE, 'cortex-driver-v1');

    assert.deepEqual(
      applyCallAssistantGrant({ projectDir, env: {}, platform: 'linux' }),
      [],
      'an unsupported host must grant nothing',
    );
  } finally {
    fs.rmSync(projectDir, { recursive: true, force: true });
  }
});

// In development the launcher script — not electron/main.js — mints the native
// concierge host URL/token for the Next/Electron sibling pair, from its own
// environment. Without the grant applied there, an installed product gets the
// flags but no native host and every dial fails its preflight.
check('the development launcher grants before it decides on the native host', () => {
  const launcher = fs.readFileSync(path.join(process.cwd(), 'scripts', 'electron-dev.js'), 'utf8');
  const grantAt = launcher.indexOf("require('../electron/call-assistant-grant')");
  assert.ok(grantAt > 0, 'electron-dev.js must apply the grant');
  const profileApplicationAt = launcher.indexOf('localConciergeLaunchEnvironment = applyCheckoutLocalLaunchProfile');
  assert.ok(
    profileApplicationAt > 0 && grantAt < profileApplicationAt,
    'the grant must precede the local launch-profile environment snapshot',
  );
  assert.ok(
    grantAt < launcher.indexOf('const launchEnvironment'),
    'the grant must precede the child launch-environment snapshot',
  );
  assert.ok(
    grantAt < launcher.indexOf('const LOCAL_CONCIERGE_PHONE_HANDOFF_DEV'),
    'the grant must precede the native-host gate',
  );
  assert.ok(grantAt < launcher.indexOf('const baseEnv'), 'the grant must precede the child environment');

  // The six gates that launcher reads must all be in the grant, or the host is
  // never minted no matter what else an install turns on.
  for (const required of [
    'CORTEX_LOCAL_CONCIERGE_ENABLED',
    'CORTEX_LOCAL_CONCIERGE_UI',
    'CORTEX_LOCAL_CONCIERGE_DIRECT_CALL',
    'CORTEX_LOCAL_CONCIERGE_ASSISTED_DIAL',
    'CORTEX_LOCAL_CONCIERGE_MACOS_CONTINUITY_HANDOFF',
    'CORTEX_LOCAL_CONCIERGE_DEV_ASSISTED_HANDOFF',
  ]) {
    assert.equal(CALL_ASSISTANT_GRANTED_FLAGS[required], '1', `${required} gates the dev native host`);
  }
});

// Calling is armed once per launch, so finishing the install is not enough. The
// restart offer is the last step of the flow; keep its three properties honest.
check('the post-install restart is offered without weakening the launch pairing', () => {
  const main = fs.readFileSync(path.join(process.cwd(), 'electron', 'main.js'), 'utf8');
  const handlerAt = main.indexOf("ipcMain.handle('call-assistant:restart'");
  assert.ok(handlerAt > 0, 'electron/main.js must expose the restart handler');
  const body = main.slice(handlerAt, handlerAt + 1_200);
  const handlerEnd = body.indexOf('\n});');
  assert.ok(handlerEnd > 0, 'expected a bounded restart handler');
  // Comments in here discuss app.exit by name, so read code lines only.
  const handler = body
    .slice(0, handlerEnd)
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n');
  // Only the live Cortex top frame may ask, and only with no arguments.
  assert.match(handler, /args\.length !== 0 \|\| !isExactTrustedTopFrame\(event, mainWindow, APP_URL\)/);
  // A development run's loopback pair belongs to the launcher, so relaunching
  // Electron alone cannot enable calling. It must refuse instead of pretending.
  assert.match(handler, /if \(isDev\) return \{ ok: false, reason: 'dev_launcher' \}/);
  assert.match(handler, /process\.platform === 'win32'.*windows_packaged/);
  // app.exit would skip the before-quit drain of the native host and any
  // process-global audio lease.
  assert.match(handler, /app\.relaunch\(\);/);
  assert.match(handler, /app\.quit\(\);/);
  assert.equal(handler.includes('app.exit('), false, 'the restart must not bypass before-quit');

  const preload = fs.readFileSync(path.join(process.cwd(), 'electron', 'preload.js'), 'utf8');
  assert.match(preload, /restart: \(\) => ipcRenderer\.invoke\('call-assistant:restart'\)/);

  // The renderer must offer it only after a successful install of this product.
  const ui = fs.readFileSync(path.join(process.cwd(), 'components', 'appstore', 'AppStorePanel.tsx'), 'utf8');
  assert.match(ui, /CALL_ASSISTANT_PRODUCT_ID \? <CallAssistantSetupNotice installed=\{installed\} busy=\{busy\}/);
  const notice = fs.readFileSync(path.join(process.cwd(), 'components', 'appstore', 'CallAssistantSetupNotice.tsx'), 'utf8');
  assert.match(notice, /window\.claudeSessions\?\.callAssistant\?\.restart/);
  assert.match(notice, /status\?\.restartRequired && !reboot\?\.required/);
});

check('an operator value always wins over the grant', () => {
  const tsApplier = fs.readFileSync(path.join(process.cwd(), 'lib', 'call-assistant', 'grant.ts'), 'utf8');
  const electronApplier = fs.readFileSync(
    path.join(process.cwd(), 'electron', 'call-assistant-grant.js'),
    'utf8',
  );
  for (const source of [tsApplier, electronApplier]) {
    assert.match(source, /if \(typeof env\[key\] === 'string' && env\[key\] !== ''\) continue;/);
  }
});

const GUARD = {
  buildScript: '/tmp/cortex-call-assistant/native/macos-blackhole-usage-guard/scripts/build.sh',
  outDir: '/tmp/cortex-call-assistant/.cortex-run/local-concierge-native',
  pathFile: '/tmp/cortex-call-assistant/.cortex-run/call-assistant/guard-path.txt',
};

const HELPER = {
  runDir: '/tmp/cortex-call-assistant/run-test',
  scriptPath: '/tmp/cortex-call-assistant/run-test/install-drivers.sh',
  pkgListPath: '/tmp/cortex-call-assistant/run-test/packages.txt',
};

check('every generated install script is valid bash', () => {
  const variants = [
    callAssistantInstallScript({ casks: [], needsSwitchAudio: false, helper: null, guard: null }),
    callAssistantInstallScript({ casks: [], needsSwitchAudio: false, helper: null, guard: GUARD }),
    callAssistantInstallScript({ casks: [], needsSwitchAudio: true, helper: null, guard: GUARD }),
    callAssistantInstallScript({
      casks: ['blackhole-16ch'], needsSwitchAudio: false, helper: HELPER, guard: GUARD,
    }),
    callAssistantInstallScript({
      casks: ['blackhole-2ch', 'blackhole-16ch'],
      needsSwitchAudio: true,
      helper: HELPER,
      guard: GUARD,
    }),
  ];
  for (const script of variants) {
    const syntax = spawnSync('bash', ['-n'], { input: script, encoding: 'utf8' });
    assert.equal(syntax.status, 0, `bash -n rejected a generated script:\n${syntax.stderr}`);
  }
});

check('a script with nothing to install still verifies and builds the guard', () => {
  const script = callAssistantInstallScript({ casks: [], needsSwitchAudio: false, helper: null, guard: GUARD });
  assert.equal(script.includes('osascript'), false);
  assert.equal(script.includes('brew '), false);
  assert.match(script, /verify_endpoint "BlackHole 16ch"/);
  assert.match(script, /Building the BlackHole contention guard/);
  // A guard that is missing, non-executable, or a symlink must fail the install.
  assert.match(script, /if \[ ! -x "\$GUARD" \] \|\| \[ -L "\$GUARD" \]; then/);
  assert.match(script, /Restart Cortex to finish enabling calling/);
});

// This installer once granted the call gates on a Mac whose CoreAudio had lost
// `BlackHole 2ch`: the check ran, printed its refusal, and the script continued
// because it has no `set -e`. Dialing then failed with
// `automatic_phone_start_failed`. Prove the abort, not just the message.
check('a missing CoreAudio endpoint aborts the install before anything is granted', () => {
  const script = callAssistantInstallScript({
    casks: [], needsSwitchAudio: false, helper: null, guard: GUARD,
  });
  for (const endpoint of ['BlackHole 2ch', 'BlackHole 16ch']) {
    assert.match(script, new RegExp(`verify_endpoint "${endpoint}" \\|\\| exit 1`));
  }
  if (process.platform === 'win32') return;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-call-assistant-endpoint-'));
  try {
    // A stub inventory that exposes 16ch and never 2ch. Only the absolute
    // system_profiler path is substituted, so the control flow under test is
    // exactly what a real install runs. `sleep` resolves through PATH, so the
    // stub also keeps the bounded 15-attempt wait instant.
    const profiler = path.join(dir, 'system_profiler');
    fs.writeFileSync(profiler, '#!/bin/sh\nprintf "        BlackHole 16ch:\\n"\n', { mode: 0o755 });
    fs.writeFileSync(path.join(dir, 'sleep'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    const run = spawnSync('bash', ['-c', script.split('/usr/sbin/system_profiler').join(profiler)], {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${dir}:${process.env.PATH || ''}` },
    });
    assert.notEqual(run.status, 0, 'a missing endpoint must fail the install');
    assert.match(run.stderr, /never exposed "BlackHole 2ch"/);
    for (const later of ['Building the BlackHole contention guard', 'Call audio dependencies are ready']) {
      assert.equal(
        String(run.stdout).includes(later),
        false,
        `the install must stop before "${later}"`,
      );
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

check('driver installation asks macOS for one administrator approval', () => {
  const script = callAssistantInstallScript({
    casks: ['blackhole-2ch', 'blackhole-16ch'],
    needsSwitchAudio: false,
    helper: HELPER,
    guard: GUARD,
  });
  assert.equal(script.split('osascript').length - 1, 1);
  assert.match(script, /with administrator privileges/);
  // Homebrew, not Cortex, resolves and verifies the download.
  assert.match(script, /brew fetch --cask 'blackhole-2ch'/);
  assert.match(script, /brew --cache --cask 'blackhole-16ch'/);
  assert.equal(script.includes('curl'), false);
});

check('the elevated helper is valid sh and reads only its own package list', () => {
  if (process.platform !== 'win32') {
    const syntax = spawnSync('sh', ['-n'], { input: CALL_ASSISTANT_ELEVATED_HELPER_SCRIPT, encoding: 'utf8' });
    assert.equal(syntax.status, 0, `sh -n rejected the elevated helper:\n${syntax.stderr}`);
  }
  assert.match(CALL_ASSISTANT_ELEVATED_HELPER_SCRIPT, /done < "\$DIR\/packages\.txt"/);
  for (const forbidden of ['curl', 'ssh', '$1', 'eval']) {
    assert.equal(
      CALL_ASSISTANT_ELEVATED_HELPER_SCRIPT.includes(forbidden),
      false,
      `the root helper must not use ${forbidden}`,
    );
  }
});

// AppleScript compiles without executing, so this proves the elevation call is
// well-formed without ever raising an authentication dialog.
check('the elevation call is well-formed AppleScript', () => {
  if (process.platform !== 'darwin') return;
  const script = callAssistantInstallScript({
    casks: ['blackhole-2ch'],
    needsSwitchAudio: false,
    helper: HELPER,
    guard: GUARD,
  });
  const line = script.split('\n').find((candidate) => candidate.startsWith('osascript -e '));
  assert.ok(line, 'expected an osascript line');
  const source = line.slice("osascript -e '".length, -1).split("'\\''").join("'");
  const compiled = spawnSync('osacompile', ['-o', '/dev/null'], { input: source, encoding: 'utf8' });
  assert.equal(compiled.status, 0, `osacompile rejected the elevation call:\n${compiled.stderr}`);
});

check('the installer never handles an administrator password itself', () => {
  const source = fs.readFileSync(path.join(process.cwd(), 'lib', 'call-assistant-installer.ts'), 'utf8');
  assert.equal(source.includes('SUDO_ASKPASS'), false);
  assert.equal(source.includes('hidden answer'), false);
  assert.match(source, /with administrator privileges/);
});

check('the Windows setup uses only the bundled PowerShell installer and reviewed basenames', () => {
  const source = fs.readFileSync(path.join(process.cwd(), 'lib', 'call-assistant-installer.ts'), 'utf8');
  if (process.platform !== 'win32') {
    assert.throws(() => windowsCallAssistantCommand(), /available only on Windows/);
  }
  assert.match(source, /install-local-concierge-windows-call-audio\.ps1/);
  assert.match(source, /powershell\.exe/);
  assert.match(source, /-ExecutionPolicy/);
  assert.match(source, /assertWindowsDependenciesReady/);
  assert.equal(source.includes('voiceMeeterInstaller'), false);
  assert.equal(source.includes('vbCableInstaller'), false);
  const script = fs.readFileSync(
    path.join(process.cwd(), 'scripts', 'install-local-concierge-windows-call-audio.ps1'),
    'utf8',
  );
  assert.match(script, /voiceMeeterInstalled/);
  assert.match(script, /voicemeeterprosetup\.exe/);
  assert.match(script, /VBCABLE_Setup_x64\.exe/);
  assert.match(script, /already installed; skipping its download and installer/);
  assert.match(script, /expected dependency is present; continuing/);
  assert.match(script, /expected dependency was not found/);
  assert.match(script, /dependencies are still missing after installation/);
  assert.match(script, /Invoke-VendorInstaller[\s\S]*\{ \(Get-VbCableInstallState\)\.installed \}/);
  assert.match(script, /Invoke-VendorInstaller[\s\S]*\$voiceMeeterDllPaths/);
  assert.match(script, /download\.vb-audio\.com\/Download_CABLE\/VoicemeeterSetup_v2122\.zip/);
  assert.match(script, /download\.vb-audio\.com\/Download_CABLE\/VBCABLE_Driver_Pack45\.zip/);
  assert.match(script, /FDA1C82522B4A8C87A89C5C50A56E7E25E3519B9E1F1A8E63475B8590FF09EE5/);
  assert.match(script, /B950E39F01AF1D04EA623C8F6D8EB9B6EA5C477C637295FABF20631C85116BFB/);
  assert.match(script, /Invoke-WebRequest/);
  assert.match(script, /Get-FileHash/);
  assert.match(script, /Expand-Archive/);
  assert.match(script, /Get-AuthenticodeSignature/);
  assert.match(script, /BUREL VINCENT/);
  assert.match(script, /Arguments = @\('-i', '-h'\)/);
  assert.match(script, /vbaudio_cable64_win7\.sys/);
  assert.match(script, /vbaudio_cable64_win10\.sys/);
  assert.match(script, /vbaudio_cable64arm_win10\.sys/);
  assert.match(script, /\[Console\]::WriteLine/);
  assert.equal(script.includes('Write-Output'), false);
  assert.match(script, /Start-Process[\s\S]*-Verb RunAs/);
  assert.equal(script.includes('curl'), false);
  assert.equal(script.includes('VoiceMeeterInstaller'), false);
  assert.equal(script.includes('VbCableInstaller'), false);
  assert.equal(script.includes('AllowVendorSilentInstall'), false);
});

check('the macOS and Windows installer paths remain separate', () => {
  const source = fs.readFileSync(path.join(process.cwd(), 'lib', 'call-assistant-installer.ts'), 'utf8');
  assert.match(source, /if \(process\.platform === 'win32'\)/);
  assert.match(source, /command: 'powershell\.exe'/);
  assert.match(source, /command: 'bash'/);
  const macScript = callAssistantInstallScript({ casks: [], needsSwitchAudio: false, helper: null, guard: GUARD });
  assert.equal(macScript.includes('powershell.exe'), false);
  assert.match(macScript, /system_profiler SPAudioDataType/);
  assert.match(macScript, /BlackHole 2ch/);
  assert.match(macScript, /BlackHole 16ch/);
});

console.log(`\nverify:call-assistant — ${checks} checks passed`);
