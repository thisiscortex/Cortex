import type { InstallableLocalRuntimeId } from '@/lib/local-llm-model-catalog';

export type LocalRuntimeId = 'ollama' | 'lmstudio' | 'llamacpp' | 'openai-compatible';

export interface LocalLlmProbeSummary {
  baseUrl: string;
  label?: string;
  reachable?: boolean;
  models?: string[];
  error?: string;
}

export interface LocalRuntimeInstallProgress {
  runtimeId: LocalRuntimeId;
  phase: 'starting' | 'download' | 'install' | 'complete' | 'error';
  percent: number;
  downloadedBytes?: number;
  totalBytes?: number;
  message?: string;
  startedAt?: number;
  updatedAt?: number;
}

export interface LocalModelInstallProgress {
  runtimeId: Exclude<LocalRuntimeId, 'openai-compatible'>;
  model: string;
  phase: 'starting' | 'download' | 'install' | 'load' | 'complete' | 'error';
  percent: number;
  downloadedBytes?: number;
  totalBytes?: number;
  message?: string;
  startedAt?: number;
  updatedAt?: number;
}

export interface LocalRuntimeDiscovery {
  runtimeId: LocalRuntimeId;
  label: string;
  platform?: string;
  installed: boolean;
  running: boolean;
  reachable: boolean;
  baseUrl: string;
  endpointCandidates?: string[];
  models: string[];
  binaryPaths?: string[];
  appPaths?: string[];
  modelPaths?: string[];
  modelFiles?: string[];
  canStart: boolean;
  startKind?: 'open-app' | 'serve' | 'lms-server' | 'llama-server' | 'manual';
  startLabel?: string;
  startHint: string;
  installProgress?: LocalRuntimeInstallProgress;
  modelInstallProgress?: LocalModelInstallProgress;
  error?: string;
}

export interface LocalLlmStatus {
  configured: boolean;
  reachable?: boolean;
  baseUrl?: string;
  label?: string;
  models?: string[];
  modelCount?: number;
  error?: string;
  detected?: LocalLlmProbeSummary[];
  runtimes?: LocalRuntimeDiscovery[];
  settings?: {
    baseUrl: string;
    label?: string;
    cachedModels?: string[];
    supportsTools?: boolean | null;
    hasApiKey?: boolean;
    runtimeId?: LocalRuntimeId;
  };
}

export interface AntigravityCliStatus {
  loggedIn: boolean;
  installed: boolean;
  error?: string;
}

export type GrokCliStatus = AntigravityCliStatus;

export type KimiCliStatus = AntigravityCliStatus & {
  purchaseRequired?: boolean;
};

export type InstallingLocalModel = {
  runtimeId: InstallableLocalRuntimeId;
  model: string;
};

export type LocalProviderChoice = {
  runtime: LocalRuntimeDiscovery;
  label: string;
  tagPrefix: string;
  models: string[];
  selected: boolean;
};
