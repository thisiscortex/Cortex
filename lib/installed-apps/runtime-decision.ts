import crypto from 'node:crypto';
import type { DetectedMiniAppProject } from './project-detector';
import type { MiniAppCapability, MiniAppRuntimeKind } from './miniapp-manifest';

export const NATIVE_REQUIRED_CAPABILITIES = [
  'tasks:schedule',
  'database:sqlite',
  'native:node',
  'native:rust',
  'native:binary',
  'computer:control',
  'protocol:custom',
  'file-associations',
] as const satisfies readonly MiniAppCapability[];

export type NativeRequiredCapability = (typeof NATIVE_REQUIRED_CAPABILITIES)[number];

export interface RuntimeCapabilityEvidence {
  capability: NativeRequiredCapability;
  reason: string;
}

export type RuntimeDecisionTrigger =
  | { kind: 'simple-default' }
  | { kind: 'detected-existing'; projectKind: 'electron' | 'tauri' }
  | { kind: 'cortex-suggestion'; evidence: RuntimeCapabilityEvidence[]; fingerprint: string }
  | { kind: 'user-request'; messageId: string; requestedRuntime: 'electron' | 'tauri' };

export interface MiniAppRuntimeDecision {
  currentRuntime: MiniAppRuntimeKind;
  targetRuntime: MiniAppRuntimeKind;
  state: 'hosted' | 'detected-existing' | 'suggested' | 'requested';
  trigger: RuntimeDecisionTrigger;
  requiresUserAcceptance: boolean;
  requiresNativeTrust: boolean;
  reasons: string[];
}

export interface ExplicitMiniAppRuntimeRequest {
  messageId: string;
  requestedRuntime: 'electron' | 'tauri';
}

const NATIVE_SET = new Set<string>(NATIVE_REQUIRED_CAPABILITIES);
const REASONS: Record<NativeRequiredCapability, string> = {
  'tasks:schedule': 'Scheduled work needs an app-owned background lifecycle.',
  'database:sqlite': 'SQLite needs an app-owned native database process.',
  'native:node': 'Node main-process APIs require Electron or another native runtime.',
  'native:rust': 'Rust commands require a Tauri/native runtime.',
  'native:binary': 'Native binaries and sidecars require an app-owned runtime.',
  'computer:control': 'Letting the AI operate other apps needs a native app identity that owns the operating-system permissions.',
  'protocol:custom': 'A custom operating-system protocol requires native registration.',
  'file-associations': 'Operating-system file associations require a native app identity.',
};

function nativeCapabilities(values: readonly MiniAppCapability[] | undefined): NativeRequiredCapability[] {
  if (!values) return [];
  return [...new Set(values.filter((value): value is NativeRequiredCapability => NATIVE_SET.has(value)))].sort();
}

function evidence(values: readonly MiniAppCapability[] | undefined): RuntimeCapabilityEvidence[] {
  return nativeCapabilities(values).map((capability) => ({ capability, reason: REASONS[capability] }));
}

function chooseNativeRuntime(
  project: DetectedMiniAppProject,
  requested: 'electron' | 'tauri' | undefined,
  capabilities: readonly NativeRequiredCapability[],
): 'electron' | 'tauri' {
  if (requested) return requested;
  if (project.kind === 'tauri') return 'tauri';
  if (project.kind === 'electron') return 'electron';
  if (capabilities.includes('native:rust') && !capabilities.includes('native:node')) return 'tauri';
  return 'electron';
}

export function runtimeSuggestionFingerprint(sourceHash: string, items: readonly RuntimeCapabilityEvidence[]): string {
  const normalized = [...items]
    .sort((a, b) => a.capability.localeCompare(b.capability))
    .map((item) => `${item.capability}\0${item.reason}`)
    .join('\0');
  return crypto.createHash('sha256').update(sourceHash).update('\0').update(normalized).digest('hex');
}

export function decideMiniAppRuntime(input: {
  project: DetectedMiniAppProject;
  sourceHash: string;
  detectedCapabilities?: MiniAppCapability[];
  explicitRequest?: ExplicitMiniAppRuntimeRequest;
}): MiniAppRuntimeDecision {
  if (input.project.kind === 'electron' || input.project.kind === 'tauri') {
    const runtime = input.project.kind;
    return {
      currentRuntime: runtime,
      targetRuntime: runtime,
      state: 'detected-existing',
      trigger: { kind: 'detected-existing', projectKind: runtime },
      requiresUserAcceptance: false,
      requiresNativeTrust: true,
      reasons: [`Cortex detected an existing ${runtime === 'electron' ? 'Electron' : 'Tauri'} project from exact source markers.`],
    };
  }

  const request = input.explicitRequest;
  if (request) {
    const targetRuntime = request.requestedRuntime;
    return {
      currentRuntime: 'hosted-web',
      targetRuntime,
      state: 'requested',
      trigger: {
        kind: 'user-request',
        messageId: request.messageId,
        requestedRuntime: request.requestedRuntime,
      },
      requiresUserAcceptance: false,
      requiresNativeTrust: true,
      reasons: [`The user explicitly requested ${targetRuntime === 'electron' ? 'Electron' : 'Tauri'}.`],
    };
  }

  const detectedEvidence = evidence(input.detectedCapabilities);
  if (detectedEvidence.length) {
    const detectedNativeCapabilities = detectedEvidence.map((item) => item.capability);
    const targetRuntime = chooseNativeRuntime(input.project, undefined, detectedNativeCapabilities);
    const fingerprint = runtimeSuggestionFingerprint(input.sourceHash, detectedEvidence);
    return {
      currentRuntime: 'hosted-web',
      targetRuntime,
      state: 'suggested',
      trigger: { kind: 'cortex-suggestion', evidence: detectedEvidence, fingerprint },
      requiresUserAcceptance: true,
      requiresNativeTrust: true,
      reasons: detectedEvidence.map((item) => item.reason),
    };
  }

  return {
    currentRuntime: 'hosted-web',
    targetRuntime: 'hosted-web',
    state: 'hosted',
    trigger: { kind: 'simple-default' },
    requiresUserAcceptance: false,
    requiresNativeTrust: false,
    reasons: ['The HTML artifact can run with the existing hosted Mini App runtime.'],
  };
}

export function shouldSuppressRuntimeSuggestion(
  decision: MiniAppRuntimeDecision,
  dismissedFingerprints: ReadonlySet<string>,
): boolean {
  return decision.trigger.kind === 'cortex-suggestion' && dismissedFingerprints.has(decision.trigger.fingerprint);
}
