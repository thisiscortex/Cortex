import type { MiniAppRuntimeKind } from './miniapp-manifest';

export interface MiniAppSessionActionPolicy {
  runHosted: true;
  reloadHosted: true;
  openUi: true;
  openCode: true;
  debugHosted: true;
  installHosted: true;
  buildInstaller: boolean;
  publishToStore: boolean;
}

/**
 * UI capability policy, kept separate from visual layout. Native distribution
 * fails closed until both the local runtime and Builder prove exact receipts.
 */
export function miniAppSessionActionPolicy(input: {
  targetRuntime: MiniAppRuntimeKind;
  nativeRuntimeReceipt?: boolean;
  builderDistributionCapability?: boolean;
  localValidationReceipt?: boolean;
}): MiniAppSessionActionPolicy {
  const native = input.targetRuntime === 'electron' || input.targetRuntime === 'tauri';
  const canDistribute = native
    && input.nativeRuntimeReceipt === true
    && input.localValidationReceipt === true
    && input.builderDistributionCapability === true;
  return {
    runHosted: true,
    reloadHosted: true,
    openUi: true,
    openCode: true,
    debugHosted: true,
    installHosted: true,
    buildInstaller: canDistribute,
    publishToStore: canDistribute,
  };
}
