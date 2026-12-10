/**
 * Pure dependency policy for the Call Assistant App Store product.
 *
 * The macOS call route needs a fixed set of host resources that Cortex does not
 * ship: the two BlackHole virtual audio endpoints and `SwitchAudioSource`. The
 * development launcher (`scripts/run-local-concierge-macos-dev.sh`) already
 * refuses to start without them; this module is the same closed rule expressed
 * as an installable plan so the Store card can report — and then repair — what
 * is missing.
 *
 * Keep this file free of process spawning and filesystem access: the installer
 * collects read-only probe text and hands it here. That keeps the exact-one
 * endpoint rule testable without touching CoreAudio.
 */

export type CallAssistantDependencyId =
  | 'homebrew'
  | 'blackhole-2ch'
  | 'blackhole-16ch'
  | 'switchaudio-osx'
  | 'voicemeeter-banana'
  | 'vb-cable';

/**
 * `satisfied` needs nothing. `missing` is repairable by the installer.
 * `ambiguous` means the host has more than one instance of a fixed endpoint —
 * the launcher's exact-one rule cannot be satisfied by installing anything, so
 * it is reported for the user instead of being "fixed" by guessing.
 */
export type CallAssistantDependencyState = 'satisfied' | 'missing' | 'ambiguous';

export interface CallAssistantDependency {
  id: CallAssistantDependencyId;
  label: string;
  state: CallAssistantDependencyState;
  /** Short, user-facing explanation of the observed state. */
  detail: string;
  /** Whether this installer can repair the dependency without the user. */
  repairable: boolean;
}

export interface CallAssistantBlocker {
  id: CallAssistantDependencyId | 'platform';
  reason: string;
}

export interface CallAssistantDependencyPlan {
  /** False on hosts without a reviewed Call Assistant setup path. */
  supported: boolean;
  dependencies: CallAssistantDependency[];
  /** Repairable ids in install order. Empty when nothing is missing. */
  install: CallAssistantDependencyId[];
  /** Everything the user must resolve by hand before install can proceed. */
  blocked: CallAssistantBlocker[];
  /** True when the host already satisfies every dependency. */
  ready: boolean;
}

export interface CallAssistantDependencyProbe {
  platform: NodeJS.Platform;
  /** Raw `system_profiler SPAudioDataType -detailLevel mini` text. */
  audioInventory: string;
  /** Resolved `brew` path, or null when Homebrew is absent. */
  homebrewPath: string | null;
  /** Resolved `SwitchAudioSource` path, or null when absent. */
  switchAudioSourcePath: string | null;
  /** Windows-only read-only proof that the reviewed VoiceMeeter engine exists. */
  voiceMeeterInstalled?: boolean;
  /** Windows-only proof of the exact device and signed driver binding, plus artifacts. */
  vbCableInstalled?: boolean;
  /** Provisioned means registered; ready additionally requires a normal running driver. */
  vbCableStatus?: 'missing' | 'provisioned' | 'ready' | 'unknown';
}

/** Homebrew names used to repair each missing dependency. */
export const CALL_ASSISTANT_BREW_CASKS: Readonly<Record<'blackhole-2ch' | 'blackhole-16ch', string>> = {
  'blackhole-2ch': 'blackhole-2ch',
  'blackhole-16ch': 'blackhole-16ch',
};
export const CALL_ASSISTANT_BREW_FORMULA = 'switchaudio-osx';

/** The fixed CoreAudio endpoints the dual-BlackHole development profile uses. */
const AUDIO_ENDPOINTS: Readonly<Record<'blackhole-2ch' | 'blackhole-16ch', string>> = {
  'blackhole-2ch': 'BlackHole 2ch',
  'blackhole-16ch': 'BlackHole 16ch',
};

function windowsDependency(
  id: 'voicemeeter-banana' | 'vb-cable',
  installed: boolean,
): CallAssistantDependency {
  const label = id === 'voicemeeter-banana' ? 'VoiceMeeter Banana' : 'VB-CABLE';
  return {
    id,
    label,
    state: installed ? 'satisfied' : 'missing',
    detail: installed
      ? `${label} is present.`
      : `${label} is not installed. Cortex can download and verify the pinned official package automatically.`,
    repairable: true,
  };
}

/**
 * Count exact device headings in `system_profiler` output.
 *
 * This mirrors the launcher's awk rule deliberately: a device heading is an
 * indented, exact `<name>:` line. A substring match would adopt a similarly
 * named endpoint (`WA Bot Mic 2ch`) and let the wrong device carry a call.
 */
export function countAudioEndpoint(name: string, inventory: string): number {
  const target = `${name}:`;
  let count = 0;
  for (const line of inventory.split(/\r?\n/)) {
    if (line.trim() === target) count += 1;
  }
  return count;
}

function endpointDependency(
  id: 'blackhole-2ch' | 'blackhole-16ch',
  inventory: string,
  homebrewPresent: boolean,
): CallAssistantDependency {
  const label = AUDIO_ENDPOINTS[id];
  const count = countAudioEndpoint(label, inventory);
  if (count === 1) {
    return { id, label, state: 'satisfied', detail: `${label} is present.`, repairable: false };
  }
  if (count === 0) {
    return {
      id,
      label,
      state: 'missing',
      detail: homebrewPresent
        ? `${label} is not installed. Cortex can install it for you.`
        : `${label} is not installed and Homebrew is unavailable to install it.`,
      repairable: homebrewPresent,
    };
  }
  return {
    id,
    label,
    state: 'ambiguous',
    detail: `CoreAudio exposes ${count} devices named ${label}. Remove the duplicates so exactly one remains.`,
    repairable: false,
  };
}

/** Turn read-only host probes into an install plan. Pure. */
export function planCallAssistantDependencies(
  probe: CallAssistantDependencyProbe,
): CallAssistantDependencyPlan {
  if (probe.platform === 'win32') {
    const dependencies = [
      windowsDependency('voicemeeter-banana', probe.voiceMeeterInstalled === true),
      windowsDependency('vb-cable', probe.vbCableInstalled === true),
    ];
    const cable = dependencies[1];
    if (probe.vbCableStatus === 'unknown') {
      cable.state = 'missing';
      cable.repairable = false;
      cable.detail = 'Windows could not verify VB-CABLE registration. Retry the setup check before installing drivers.';
    } else if (probe.vbCableInstalled && probe.vbCableStatus) {
      cable.detail = probe.vbCableStatus === 'ready'
        ? 'VB-CABLE is registered and its driver is running. Call audio still requires its normal readiness checks.'
        : 'VB-CABLE is registered, but its driver is not running normally. Restart Windows, then check audio readiness.';
    }
    const install = dependencies
      .filter((dependency) => dependency.state === 'missing' && dependency.repairable)
      .map((dependency) => dependency.id);
    const blocked = dependencies.filter((dependency) => dependency.state !== 'satisfied' && !dependency.repairable)
      .map((dependency) => ({ id: dependency.id, reason: dependency.detail }));
    return {
      supported: true,
      dependencies,
      install,
      blocked,
      ready: install.length === 0 && blocked.length === 0,
    };
  }

  if (probe.platform !== 'darwin') {
    return {
      supported: false,
      dependencies: [],
      install: [],
      blocked: [{ id: 'platform', reason: 'The Call Assistant requires macOS or Windows.' }],
      ready: false,
    };
  }

  const homebrewPresent = typeof probe.homebrewPath === 'string' && probe.homebrewPath.length > 0;
  const homebrew: CallAssistantDependency = {
    id: 'homebrew',
    label: 'Homebrew',
    state: homebrewPresent ? 'satisfied' : 'missing',
    detail: homebrewPresent
      ? `Homebrew is available at ${probe.homebrewPath}.`
      : 'Homebrew is required to fetch the verified audio driver packages.',
    // Installing a package manager is a broad, unattended system change. Cortex
    // uses Homebrew as a supply chain; it never installs one behind the user.
    repairable: false,
  };

  const switchAudioPresent = typeof probe.switchAudioSourcePath === 'string'
    && probe.switchAudioSourcePath.length > 0;
  const switchAudio: CallAssistantDependency = {
    id: 'switchaudio-osx',
    label: 'SwitchAudioSource',
    state: switchAudioPresent ? 'satisfied' : 'missing',
    detail: switchAudioPresent
      ? `SwitchAudioSource is available at ${probe.switchAudioSourcePath}.`
      : homebrewPresent
        ? 'SwitchAudioSource is not installed. Cortex can install it for you.'
        : 'SwitchAudioSource is not installed and Homebrew is unavailable to install it.',
    repairable: !switchAudioPresent && homebrewPresent,
  };

  const dependencies: CallAssistantDependency[] = [
    homebrew,
    endpointDependency('blackhole-2ch', probe.audioInventory, homebrewPresent),
    endpointDependency('blackhole-16ch', probe.audioInventory, homebrewPresent),
    switchAudio,
  ];

  const install = dependencies
    .filter((dependency) => dependency.state === 'missing' && dependency.repairable)
    .map((dependency) => dependency.id);

  const blocked: CallAssistantBlocker[] = dependencies
    .filter((dependency) => dependency.state !== 'satisfied' && !dependency.repairable)
    .map((dependency) => ({ id: dependency.id, reason: dependency.detail }));

  return {
    supported: true,
    dependencies,
    install,
    blocked,
    ready: install.length === 0 && blocked.length === 0,
  };
}

/** One actionable sentence for a plan that cannot proceed, or null. */
export function callAssistantPlanBlockError(plan: CallAssistantDependencyPlan): string | null {
  if (!plan.supported) return 'The Call Assistant requires macOS or Windows.';
  if (plan.blocked.length === 0) return null;
  return plan.blocked.map((blocker) => blocker.reason).join(' ');
}
