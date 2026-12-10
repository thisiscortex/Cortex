'use client';

// Step 4, Set up release: the same view and choices as Cortex's
// (ReleaseSetupStep). The release size picks the next version in the app's
// GitHub repository; the macOS app is always built on this Mac, for Apple
// Silicon, Intel or both, and can be Developer ID signed and notarized with the
// same signing setup as Cortex. Its DMG is the installer, so it is always built.
// The Windows installer is an opt-in build on GitHub Actions.

import { useTranslations } from 'next-intl';
import { macArchSummary } from '../MacArchPicker';
import { ReleaseSetupStep } from '../ReleaseSetupStep';
import type { SigningControl } from '../BuildOptions';
import type { useReleaseSetup } from '../useReleaseSetup';
import type { MiniAppReleaseHook } from './useMiniAppRelease';

interface MiniAppReleaseStepProps {
  release: MiniAppReleaseHook;
  setup: ReturnType<typeof useReleaseSetup>;
  signing: SigningControl;
  onContinue: () => void;
}

export function MiniAppReleaseStep({ release, setup, signing, onContinue }: MiniAppReleaseStepProps) {
  const tb = useTranslations('cortexBuilder');
  const t = useTranslations('cortexBuilderMiniApp');
  const windowsHost = release.platform === 'win32';
  if (!release.platform) return <p role="status">{tb('setupSizeLabel')}…</p>;
  const sizes = [
    { id: 'patch' as const, title: tb('sizePatchTitle'), hint: tb('sizePatchHint') },
    { id: 'minor' as const, title: tb('sizeMinorTitle'), hint: tb('sizeMinorHint') },
    { id: 'major' as const, title: tb('sizeMajorTitle'), hint: tb('sizeMajorHint') },
  ];
  return (
    <ReleaseSetupStep
      sizes={sizes}
      bump={setup.bump}
      onBump={setup.setBump}
      candidate={release.candidate}
      windowsHost={windowsHost}
      macArchs={macArchSummary(setup.macArch, tb)}
      arch={{ supported: !windowsHost, value: setup.macArch, set: setup.setMacArch }}
      dmg={{ supported: !windowsHost, on: !windowsHost, set: () => {}, locked: true }}
      windows={{ supported: !windowsHost, on: setup.buildWindows, set: setup.setBuildWindows, repo: release.repo, hint: t('destination.windows.hint'), info: t('destination.windows.hint') }}
      macos={{ supported: false, on: false, set: () => {} }}
      signing={windowsHost ? { ...signing, supported: false } : signing}
      store={{ supported: !windowsHost, on: setup.storePackage, set: setup.setStorePackage, title: t('store.buildTitle'), hint: t('store.buildHint'), info: t('store.buildInfo') }}
      onContinue={onContinue}
    />
  );
}
