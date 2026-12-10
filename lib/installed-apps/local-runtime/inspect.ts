import type { DetectedMiniAppProject } from '../project-detector';
import type { MiniAppRuntimeDecision } from '../runtime-decision';
import type { InstalledAppOrigin } from '../types';
import { inspectElectronSource } from './electron';
import { inspectTauriSource } from './tauri';
import { createNativeSourceManifest } from './project-source';
import { hostEnvironmentChecks } from './host-environment';
import type { LocalRuntimeSourceInspection } from './types';

export function inspectLocalRuntimeSource(input: {
  project: DetectedMiniAppProject;
  decision: MiniAppRuntimeDecision;
  origin: InstalledAppOrigin;
}): LocalRuntimeSourceInspection | null {
  const runtime = input.decision.targetRuntime;
  if (runtime !== 'electron' && runtime !== 'tauri') return null;
  const source = createNativeSourceManifest(input.project, runtime);
  const inspected = runtime === 'electron' ? inspectElectronSource(source, input.origin) : inspectTauriSource(source, input.origin);
  return withHostEnvironment(inspected);
}

/**
 * The source checks say whether the project may be trusted; these say whether
 * this computer can build it. Either failing blocks the native steps.
 */
export function withHostEnvironment(inspected: LocalRuntimeSourceInspection): LocalRuntimeSourceInspection {
  const host = hostEnvironmentChecks(inspected.runtime);
  return {
    ...inspected,
    checks: [...inspected.checks, ...host],
    buildEligible: inspected.buildEligible && host.every((check) => check.state !== 'fail'),
  };
}
