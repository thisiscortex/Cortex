export type MiniAppRequestedAction = 'author' | 'install' | 'preview' | 'none';
export type MiniAppNativeSetupAction = 'install-hosted' | 'prepare' | 'dependencies' | 'build' | 'install-native' | null;
export type MiniAppActionLabelKey = 'installHosted' | 'prepareNative' | 'installDependencies' | 'buildNative' | 'installNative';

/**
 * One vocabulary shared by prompt routing and the visible Mini App controls.
 * The model may name only these host-owned actions; it never invents a server,
 * command or unmanaged desktop runtime to approximate them.
 */
export const MINIAPP_REQUESTED_ACTION_CONTRACT: Readonly<Record<MiniAppRequestedAction, {
  uiAction: 'install-as-app' | 'run' | null;
  label: 'Install as app' | 'Run' | null;
}>> = Object.freeze({
  author: { uiAction: 'install-as-app', label: 'Install as app' },
  install: { uiAction: 'install-as-app', label: 'Install as app' },
  preview: { uiAction: 'run', label: 'Run' },
  none: { uiAction: null, label: null },
});

export const MINIAPP_NATIVE_SETUP_LABEL_KEYS: Readonly<Record<Exclude<MiniAppNativeSetupAction, null>, MiniAppActionLabelKey>> = Object.freeze({
  'install-hosted': 'installHosted',
  prepare: 'prepareNative',
  dependencies: 'installDependencies',
  build: 'buildNative',
  'install-native': 'installNative',
});

export function miniAppNativeSetupLabelKey(action: MiniAppNativeSetupAction): MiniAppActionLabelKey | null {
  return action ? MINIAPP_NATIVE_SETUP_LABEL_KEYS[action] : null;
}

export function miniAppProjectBarKind(runtime: 'hosted-web' | 'electron' | 'tauri'): 'webApp' | 'electronApp' | 'tauriApp' {
  return runtime === 'hosted-web' ? 'webApp' : runtime === 'electron' ? 'electronApp' : 'tauriApp';
}

export function miniAppNativeSetupAction(input: {
  runtime: 'hosted-web' | 'electron' | 'tauri';
  installedAppId?: string | null;
  runtimePreparation?: { prepared?: boolean; stale?: boolean } | null;
  runtimeDependencies?: { ready?: boolean } | null;
  localArtifact?: { ready?: boolean; sourceHash?: string; artifactHash?: string | null } | null;
  nativeRuntime?: { sourceHash?: string; artifactHash?: string } | null;
}): MiniAppNativeSetupAction {
  if (input.runtime === 'hosted-web') return null;
  if (!input.installedAppId) return 'install-hosted';
  if (!input.runtimePreparation?.prepared || input.runtimePreparation.stale) return 'prepare';
  if (!input.runtimeDependencies?.ready) return 'dependencies';
  if (!input.localArtifact?.ready) return 'build';
  if (!input.nativeRuntime
    || input.nativeRuntime.sourceHash !== input.localArtifact.sourceHash
    || input.nativeRuntime.artifactHash !== input.localArtifact.artifactHash) return 'install-native';
  return null;
}
