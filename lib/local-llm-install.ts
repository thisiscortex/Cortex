import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  pickLocalChatModel,
  sanitizeLocalLlmSettings,
  type LocalLlmRuntime,
} from './local-llm';
import {
  discoverLocalRuntime,
  discoverLocalRuntimes,
  installLlamaCppModel,
  installLmStudioModel,
  installOllamaModel,
  normalizeLlamaCppModelName,
  normalizeLmStudioModelName,
  normalizeOllamaModelName,
  type LocalModelInstallResult,
  type LocalRuntimeDiscovery,
} from './local-llm-runtime';
import {
  findCatalogModels,
  LOCAL_INSTALLABLE_MODELS,
  normalizeModelAlias,
  type InstallableLocalModel,
  type InstallableLocalRuntimeId,
} from './local-llm-model-catalog';
import { LOCAL_LLM_DIR } from './paths';
import { loadSettings, saveSettings } from './settings';
import { probeLocalLlmTools } from './local-llm-tool-probe';

export type LocalLlmInstallQuantization = 'auto' | 'q4_k_m' | 'q5' | 'q6' | 'q8' | 'bf16';
export type LocalLlmInstallPhase = 'queued' | 'starting' | 'download' | 'install' | 'load' | 'complete' | 'error' | 'cancelled';
export type LocalLlmInstallJobStatus = 'queued' | 'running' | 'complete' | 'error' | 'cancelled';

export interface LocalLlmInstallRequest {
  model: string;
  runtime?: 'auto' | InstallableLocalRuntimeId;
  quantization?: LocalLlmInstallQuantization;
  activate?: boolean;
  sourceUrl?: string;
}

export interface LocalLlmRuntimeSummary {
  runtimeId: InstallableLocalRuntimeId;
  label: string;
  installed: boolean;
  running: boolean;
  reachable: boolean;
  baseUrl: string;
  models: string[];
  canStart: boolean;
  startHint: string;
}

export interface LocalLlmInstallPlan {
  planId: string;
  requestedModel: string;
  model: string;
  runtimeId: InstallableLocalRuntimeId;
  runtimeLabel: string;
  quantization: LocalLlmInstallQuantization;
  activate: boolean;
  sourceUrl?: string;
  catalog?: Pick<InstallableLocalModel, 'id' | 'label' | 'detail'>;
  warnings: string[];
  requiresConfirmation: true;
  createdAt: number;
  expiresAt: number;
}

export interface LocalLlmInstallJob {
  jobId: string;
  planId: string;
  runtimeId: InstallableLocalRuntimeId;
  model: string;
  activate: boolean;
  status: LocalLlmInstallJobStatus;
  phase: LocalLlmInstallPhase;
  percent: number;
  downloadedBytes?: number;
  totalBytes?: number;
  message: string;
  installed: boolean;
  activated: boolean;
  supportsTools: boolean | null;
  warnings: string[];
  createdAt: number;
  updatedAt: number;
}

export type LocalLlmInstallPlanResult =
  | {
      ok: true;
      plan: LocalLlmInstallPlan;
      runtimes: LocalLlmRuntimeSummary[];
    }
  | {
      ok: false;
      code: 'invalid-request' | 'runtime-choice-required' | 'model-choice-required' | 'runtime-unavailable';
      error: string;
      choices?: Array<{ runtimeId: InstallableLocalRuntimeId; label: string; model?: string }>;
      runtimes: LocalLlmRuntimeSummary[];
    };

interface StoredPlan extends LocalLlmInstallPlan {
  ownerSessionId: string;
}

interface StoredJob extends LocalLlmInstallJob {
  ownerSessionId: string;
  controller: AbortController;
}

interface InstallState {
  plans: Map<string, StoredPlan>;
  jobs: Map<string, StoredJob>;
}

declare global {
  // eslint-disable-next-line no-var
  var __cortexLocalLlmInstallState: InstallState | undefined;
}

const state: InstallState = globalThis.__cortexLocalLlmInstallState || {
  plans: new Map(),
  jobs: new Map(),
};
globalThis.__cortexLocalLlmInstallState = state;

const PLAN_TTL_MS = 10 * 60_000;
const MAX_MESSAGE_CHARS = 600;
const JOB_DIR = path.join(LOCAL_LLM_DIR, 'agent-install-jobs');

export async function planLocalLlmInstall(
  request: LocalLlmInstallRequest,
  ownerSessionId: string,
): Promise<LocalLlmInstallPlanResult> {
  const runtimes = await discoverLocalRuntimes(3_000);
  const summaries = runtimes
    .filter((runtime): runtime is LocalRuntimeDiscovery & { runtimeId: InstallableLocalRuntimeId } => isInstallableRuntime(runtime.runtimeId))
    .map(summarizeRuntime);
  const requestedModel = normalizeRequestModel(request.model);
  if (!requestedModel) {
    return { ok: false, code: 'invalid-request', error: 'model is required.', runtimes: summaries };
  }

  const runtimeId = normalizeRequestedRuntime(request.runtime);
  const quantization = normalizeQuantization(request.quantization);
  if (request.runtime !== undefined && request.runtime !== 'auto' && !runtimeId) {
    return { ok: false, code: 'invalid-request', error: 'Unsupported Local LLM runtime.', runtimes: summaries };
  }
  if (request.quantization !== undefined && !quantization) {
    return { ok: false, code: 'invalid-request', error: 'Unsupported quantization.', runtimes: summaries };
  }
  if (request.sourceUrl && request.runtime !== 'llamacpp') {
    return { ok: false, code: 'invalid-request', error: 'sourceUrl is supported only for llama.cpp GGUF models.', runtimes: summaries };
  }

  const catalogMatches = findCatalogModels(requestedModel);
  let resolvedRuntime: InstallableLocalRuntimeId | null = runtimeId;
  let resolvedModel: string | null = null;
  let catalog: InstallableLocalModel | undefined;

  if (runtimeId) {
    const match = catalogMatches.find((item) => item.runtimeId === runtimeId);
    if (match) {
      resolvedModel = match.model.id;
      catalog = match.model;
    } else {
      resolvedModel = normalizeRuntimeModel(runtimeId, request.sourceUrl || requestedModel);
    }
    if (!resolvedModel) {
      return {
        ok: false,
        code: 'invalid-request',
        error: `The model is not valid for ${runtimeLabel(runtimeId)}.`,
        runtimes: summaries,
      };
    }
  } else {
    if (catalogMatches.length === 1) {
      resolvedRuntime = catalogMatches[0].runtimeId;
      resolvedModel = catalogMatches[0].model.id;
      catalog = catalogMatches[0].model;
    } else if (catalogMatches.length > 1) {
      return {
        ok: false,
        code: 'runtime-choice-required',
        error: 'This model is available in more than one runtime. Choose a runtime first.',
        choices: catalogMatches.map((item) => ({ runtimeId: item.runtimeId, label: runtimeLabel(item.runtimeId), model: item.model.id })),
        runtimes: summaries,
      };
    } else {
      return {
        ok: false,
        code: 'model-choice-required',
        error: 'Choose a supported model or specify a runtime-specific model ID.',
        choices: summaries.map((runtime) => ({ runtimeId: runtime.runtimeId, label: runtime.label })),
        runtimes: summaries,
      };
    }
  }

  if (!resolvedRuntime || !resolvedModel) {
    return { ok: false, code: 'invalid-request', error: 'Could not resolve the runtime and model.', runtimes: summaries };
  }

  const target = summaries.find((runtime) => runtime.runtimeId === resolvedRuntime);
  if (!target || !(target.reachable || target.installed || target.canStart)) {
    return {
      ok: false,
      code: 'runtime-unavailable',
      error: `${runtimeLabel(resolvedRuntime)} is not installed or reachable. Start/install the runtime first.`,
      runtimes: summaries,
    };
  }

  const warnings = modelWarnings(resolvedModel, catalog, quantization);
  if (target.reachable && target.models.some((id) => sameModel(id, resolvedModel))) {
    warnings.push(`${resolvedModel} already appears in the ${target.label} model catalog.`);
  }
  const now = Date.now();
  const plan: StoredPlan = {
    planId: randomUUID(),
    requestedModel,
    model: resolvedModel,
    runtimeId: resolvedRuntime,
    runtimeLabel: target.label,
    quantization: quantization || 'auto',
    activate: request.activate === true,
    ...(request.sourceUrl ? { sourceUrl: request.sourceUrl.trim() } : {}),
    ...(catalog ? { catalog: { id: catalog.id, label: catalog.label, detail: catalog.detail } } : {}),
    warnings,
    requiresConfirmation: true,
    createdAt: now,
    expiresAt: now + PLAN_TTL_MS,
    ownerSessionId: ownerSessionId || 'cortex-session',
  };
  state.plans.set(plan.planId, plan);
  return { ok: true, plan: publicPlan(plan), runtimes: summaries };
}

export function confirmLocalLlmInstall(planId: string, ownerSessionId: string): LocalLlmInstallJob | { error: string; code: string } {
  const plan = state.plans.get(planId);
  if (!plan || plan.ownerSessionId !== ownerSessionId) {
    return { error: 'Install plan not found for this Cortex session.', code: 'plan-not-found' };
  }
  if (plan.expiresAt <= Date.now()) {
    state.plans.delete(planId);
    return { error: 'Install plan expired. Create a new plan first.', code: 'plan-expired' };
  }

  const existing = [...state.jobs.values()].find((job) => job.ownerSessionId === ownerSessionId
    && job.runtimeId === plan.runtimeId
    && job.model === plan.model
    && (job.status === 'queued' || job.status === 'running'));
  if (existing) return publicJob(existing);

  const now = Date.now();
  const job: StoredJob = {
    jobId: randomUUID(),
    planId: plan.planId,
    runtimeId: plan.runtimeId,
    model: plan.model,
    activate: plan.activate,
    status: 'queued',
    phase: 'queued',
    percent: 0,
    message: `Queued ${plan.model} for installation in ${plan.runtimeLabel}.`,
    installed: false,
    activated: false,
    supportsTools: null,
    warnings: [...plan.warnings],
    createdAt: now,
    updatedAt: now,
    ownerSessionId,
    controller: new AbortController(),
  };
  state.jobs.set(job.jobId, job);
  state.plans.delete(planId);
  persistJob(job);
  void runInstallJob(job);
  return publicJob(job);
}

export async function getLocalLlmInstallStatus(jobId: string, ownerSessionId: string): Promise<LocalLlmInstallJob | null> {
  let job = state.jobs.get(jobId);
  if (job && job.ownerSessionId !== ownerSessionId) return null;
  if (!job) {
    const restored = readPersistedJob(jobId);
    if (!restored || restored.ownerSessionId !== ownerSessionId) return null;
    if (restored.status === 'running' || restored.status === 'queued') {
      restored.status = 'error';
      restored.phase = 'error';
      restored.message = 'Cortex restarted before this install job finished. Create a new plan to retry.';
      restored.updatedAt = Date.now();
      persistJob(restored);
    }
    return publicJob(restored);
  }
  if (job.status === 'running' || job.status === 'queued') {
    const runtime = await discoverLocalRuntime(job.runtimeId, 1_500);
    const progress = runtime?.modelInstallProgress;
    if (progress && sameModel(progress.model, job.model)) {
      updateJob(job, {
        phase: progress.phase,
        percent: progress.percent,
        ...(progress.downloadedBytes !== undefined ? { downloadedBytes: progress.downloadedBytes } : {}),
        ...(progress.totalBytes !== undefined ? { totalBytes: progress.totalBytes } : {}),
        message: sanitizeMessage(progress.message || job.message),
      });
    }
  }
  return publicJob(job);
}

export function cancelLocalLlmInstall(jobId: string, ownerSessionId: string): LocalLlmInstallJob | { error: string; code: string } {
  const job = state.jobs.get(jobId);
  if (!job || job.ownerSessionId !== ownerSessionId) {
    return { error: 'Install job not found for this Cortex session.', code: 'job-not-found' };
  }
  if (job.status === 'complete' || job.status === 'error' || job.status === 'cancelled') return publicJob(job);
  job.controller.abort();
  updateJob(job, {
    status: 'cancelled',
    phase: 'cancelled',
    message: 'Installation cancellation requested.',
  });
  return publicJob(job);
}

async function runInstallJob(job: StoredJob): Promise<void> {
  updateJob(job, { status: 'running', phase: 'starting', message: `Preparing ${job.model}...` });
  try {
    const result = await installModel(job.runtimeId, job.model, job.controller.signal);
    if (job.controller.signal.aborted) {
      updateJob(job, { status: 'cancelled', phase: 'cancelled', message: 'Installation cancelled.' });
      return;
    }
    if (!result.installed) {
      updateJob(job, {
        status: 'error',
        phase: 'error',
        percent: 100,
        message: sanitizeMessage(result.message || `Could not install ${job.model}.`),
      });
      return;
    }

    const verification = await verifyInstalledModel(job, result);
    if (job.controller.signal.aborted) {
      updateJob(job, { status: 'cancelled', phase: 'cancelled', message: 'Installation cancelled.' });
      return;
    }
    const warnings = [...job.warnings, ...verification.warnings];
    updateJob(job, {
      status: 'complete',
      phase: 'complete',
      percent: 100,
      installed: true,
      activated: verification.activated,
      supportsTools: verification.supportsTools,
      warnings,
      message: verification.message,
    });
  } catch (error: any) {
    updateJob(job, {
      status: job.controller.signal.aborted ? 'cancelled' : 'error',
      phase: job.controller.signal.aborted ? 'cancelled' : 'error',
      percent: job.controller.signal.aborted ? job.percent : 100,
      message: job.controller.signal.aborted ? 'Installation cancelled.' : sanitizeMessage(error?.message || 'Local model installation failed.'),
    });
  }
}

async function verifyInstalledModel(job: StoredJob, result: LocalModelInstallResult): Promise<{
  activated: boolean;
  supportsTools: boolean | null;
  warnings: string[];
  message: string;
}> {
  const warnings: string[] = [];
  let supportsTools: boolean | null = null;
  let activated = false;
  const latest = result.runtime.reachable
    ? (await discoverLocalRuntime(job.runtimeId, 8_000) || result.runtime)
    : result.runtime;
  const selectedModel = pickLocalChatModel(latest.models, job.model);
  if (!latest.reachable || !selectedModel) {
    warnings.push('The model was installed, but the runtime did not expose a reachable chat model for verification yet.');
  } else {
    const settings = loadSettings();
    const probe = await probeLocalLlmTools({
      baseUrl: latest.baseUrl,
      apiKey: settings.localLlm.apiKey,
      model: selectedModel,
    });
    supportsTools = probe.supportsTools;
    if (probe.error) warnings.push(`Tool-calling probe: ${sanitizeMessage(probe.error)}`);
    if (!probe.supportsTools) warnings.push('The model responded without the Cortex tool-calling probe; agent tool use may be unreliable.');
    if (job.activate) {
      settings.localLlm = sanitizeLocalLlmSettings({
        ...settings.localLlm,
        baseUrl: latest.baseUrl,
        label: latest.label,
        cachedModels: latest.models,
        runtimeId: latest.runtimeId,
        binaryPath: latest.binaryPaths[0],
        appPath: latest.appPaths[0],
        modelDir: latest.modelPaths[0],
        supportsTools,
        discoveredAt: Date.now(),
        lastCheckedAt: Date.now(),
      });
      settings.agentModelByProvider.local = selectedModel;
      saveSettings(settings);
      activated = true;
    }
  }
  const activationText = activated ? ` ${selectedModel || job.model} is now the active Local model.` : '';
  return {
    activated,
    supportsTools,
    warnings,
    message: `Installed ${job.model} in ${runtimeLabel(job.runtimeId)}.${activationText}`,
  };
}

async function installModel(
  runtimeId: InstallableLocalRuntimeId,
  model: string,
  signal: AbortSignal,
): Promise<LocalModelInstallResult> {
  if (runtimeId === 'ollama') return installOllamaModel(model, signal);
  if (runtimeId === 'lmstudio') return installLmStudioModel(model, signal);
  return installLlamaCppModel(model, signal);
}

function normalizeRuntimeModel(runtimeId: InstallableLocalRuntimeId, value: string): string | null {
  if (runtimeId === 'ollama') return normalizeOllamaModelName(value);
  if (runtimeId === 'lmstudio') return normalizeLmStudioModelName(value);
  return normalizeLlamaCppModelName(value);
}

function normalizeRequestedRuntime(value: LocalLlmInstallRequest['runtime']): InstallableLocalRuntimeId | null {
  return value === 'ollama' || value === 'lmstudio' || value === 'llamacpp' ? value : null;
}

function normalizeQuantization(value: unknown): LocalLlmInstallQuantization | null {
  if (value === undefined || value === null || value === '') return 'auto';
  return value === 'auto' || value === 'q4_k_m' || value === 'q5' || value === 'q6' || value === 'q8' || value === 'bf16'
    ? value
    : null;
}

function normalizeRequestModel(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length <= 800 && value.trim() ? value.trim() : null;
}

function isInstallableRuntime(runtimeId: LocalLlmRuntime): runtimeId is InstallableLocalRuntimeId {
  return runtimeId === 'ollama' || runtimeId === 'lmstudio' || runtimeId === 'llamacpp';
}

function runtimeLabel(runtimeId: InstallableLocalRuntimeId): string {
  return runtimeId === 'ollama' ? 'Ollama' : runtimeId === 'lmstudio' ? 'LM Studio' : 'llama.cpp';
}

function summarizeRuntime(runtime: LocalRuntimeDiscovery): LocalLlmRuntimeSummary {
  return {
    runtimeId: runtime.runtimeId as InstallableLocalRuntimeId,
    label: runtime.label,
    installed: runtime.installed,
    running: runtime.running,
    reachable: runtime.reachable,
    baseUrl: runtime.baseUrl,
    models: runtime.models.slice(0, 200),
    canStart: runtime.canStart,
    startHint: sanitizeMessage(runtime.startHint),
  };
}

function modelWarnings(
  model: string,
  catalog: InstallableLocalModel | undefined,
  quantization: LocalLlmInstallQuantization | null,
): string[] {
  const warnings = ['The exact download size is runtime-dependent and will be reported during installation.'];
  const normalized = normalizeModelAlias(model);
  if (/(^|\s)(27b|30b|32b|34b|70b|72b|110b)(\s|$)/i.test(normalized) || /(?:27b|30b|32b|34b|70b|72b|110b)/i.test(model)) {
    warnings.push('This is a large model. Confirm free disk space and available RAM/VRAM before downloading.');
  }
  if (catalog?.detail.includes('large')) warnings.push(catalog.detail);
  if (quantization && quantization !== 'auto') warnings.push(`Requested quantization: ${quantization}. The selected runtime may encode quantization in its model ID.`);
  return [...new Set(warnings)];
}

function sameModel(left: string, right: string): boolean {
  return left === right || normalizeModelAlias(left) === normalizeModelAlias(right);
}

function publicPlan(plan: StoredPlan): LocalLlmInstallPlan {
  const { ownerSessionId: _ownerSessionId, ...publicValue } = plan;
  return publicValue;
}

function publicJob(job: StoredJob): LocalLlmInstallJob {
  const { ownerSessionId: _ownerSessionId, controller: _controller, ...publicValue } = job;
  return publicValue;
}

function updateJob(job: StoredJob, patch: Partial<LocalLlmInstallJob>): void {
  Object.assign(job, patch, { updatedAt: Date.now() });
  persistJob(job);
}

function persistJob(job: StoredJob): void {
  try {
    fs.mkdirSync(JOB_DIR, { recursive: true });
    const file = path.join(JOB_DIR, `${job.jobId}.json`);
    const temp = `${file}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(temp, JSON.stringify({ ...publicJob(job), ownerSessionId: job.ownerSessionId }), 'utf8');
    fs.renameSync(temp, file);
  } catch {
    // Job state is best-effort and must not stop the runtime installer.
  }
}

function readPersistedJob(jobId: string): StoredJob | null {
  if (!/^[a-f0-9-]{20,80}$/i.test(jobId)) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(JOB_DIR, `${jobId}.json`), 'utf8')) as Partial<StoredJob>;
    if (raw.jobId !== jobId || typeof raw.ownerSessionId !== 'string' || !isInstallableRuntime(raw.runtimeId as LocalLlmRuntime)) return null;
    return {
      ...raw,
      ownerSessionId: raw.ownerSessionId,
      controller: new AbortController(),
    } as StoredJob;
  } catch {
    return null;
  }
}

function sanitizeMessage(value: string): string {
  return value
    .replace(/(?:[A-Za-z]:[\\/]|\/Users\/|\/home\/|\/tmp\/)[^\s]+/g, '[path]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_MESSAGE_CHARS);
}
