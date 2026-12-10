import {
  evaluateConfirmationEvidence,
  sanitizeAttemptFacts,
  sanitizeAttemptSummary,
  type ConfirmationEvaluation,
} from './evidence';
import type {
  AttemptDisposition,
  AttemptStatus,
  CampaignAttempt,
  CommitAuthority,
  LocalConciergeCampaign,
  SafeAttemptFact,
} from './types';
import type {
  PlaceCandidate,
  PlaceQuery,
  PlacesAdapter,
  PlacesSearchResult,
  SearchArea,
} from './places/types';

/**
 * Hermetic test doubles for the Local Concierge domain.
 *
 * This module is intentionally free of fetch, Electron, timers, audio APIs,
 * device enumeration, phone targets and process state.  It is suitable for
 * deterministic unit/integration tests only, and its probe results explicitly
 * say `fixtureOnly` so no caller can mistake a green fixture for live-call
 * readiness.
 */

const MAX_VIRTUAL_TASKS = 1_024;
const MAX_VIRTUAL_DELAY_MS = 24 * 60 * 60 * 1_000;
const MAX_SCRIPTED_SCENARIOS = 64;
const MAX_SCRIPTED_EVENTS = 512;
const MAX_SCRIPTED_ATTEMPTS = 16;
const MAX_SPEECH_CHUNK_BYTES = 64 * 1_024;
const MAX_SPEECH_BYTES_PER_OPERATION = 1_024 * 1_024;
const MAX_CLOCK_VALUE = 8.64e15;
const OPAQUE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._~-]{7,127}$/;
const PHONE_HASH_PATTERN = /^[a-f0-9]{64}$/i;

export class LocalConciergeSimulatorError extends Error {
  constructor(message: string, readonly code = 'local_concierge_simulator_invalid') {
    super(message);
    this.name = 'LocalConciergeSimulatorError';
  }
}

function simulatorError(message: string, code?: string): never {
  throw new LocalConciergeSimulatorError(message, code);
}

function boundedInteger(value: unknown, label: string, minimum: number, maximum: number): number {
  if (!Number.isSafeInteger(value) || (value as number) < minimum || (value as number) > maximum) {
    simulatorError(`${label} is invalid.`);
  }
  return value as number;
}

function opaqueId(value: unknown, label: string): string {
  if (typeof value !== 'string' || !OPAQUE_ID_PATTERN.test(value)) {
    simulatorError(`${label} must be an opaque identifier.`, 'local_concierge_simulator_opaque_id_invalid');
  }
  return value;
}

function opaqueCapability(value: unknown): string {
  if (typeof value !== 'string' || value.length < 16 || value.length > 512 || !/^[A-Za-z0-9._~-]+$/.test(value)) {
    simulatorError('The fixture dial capability must be opaque.', 'local_concierge_simulator_capability_invalid');
  }
  return value;
}

function clone<T>(value: T): T {
  if (value === undefined) return value;
  return JSON.parse(JSON.stringify(value)) as T;
}

function freezeClone<T>(value: T): T {
  return Object.freeze(clone(value)) as T;
}

function assertScriptedDisposition(value: unknown): AttemptDisposition {
  const allowed: readonly AttemptDisposition[] = [
    'confirmed', 'available_needs_commit', 'unavailable', 'no_answer', 'busy',
    'ivr_blocked', 'wrong_number', 'language_mismatch', 'declined_automation',
    'terms_outside_authority', 'transport_error', 'inconclusive',
    'interrupted_unknown', 'stopped', 'failed',
  ];
  if (typeof value !== 'string' || !allowed.includes(value as AttemptDisposition)) {
    simulatorError('The fixture attempt disposition is invalid.');
  }
  return value as AttemptDisposition;
}

function dispositionReachesCallee(disposition: AttemptDisposition): boolean {
  return !['busy', 'no_answer', 'transport_error', 'interrupted_unknown', 'failed'].includes(disposition);
}

function dispositionRings(disposition: AttemptDisposition): boolean {
  return disposition !== 'busy' && disposition !== 'transport_error' && disposition !== 'failed';
}

export interface LocalConciergeVirtualClock {
  now(): number;
  nowIso(): string;
  schedule(delayMs: number, task: () => void): number;
  cancel(taskId: number): boolean;
  advanceBy(durationMs: number): void;
  advanceTo(timestampMs: number): void;
  runUntilIdle(): void;
  pendingTasks(): number;
}

interface VirtualTask {
  id: number;
  at: number;
  task: () => void;
}

/**
 * A manually advanced clock. It never uses `setTimeout`, `Date.now`, or a
 * process-global fake timer, which keeps concurrent verifier runs isolated.
 */
export function createLocalConciergeVirtualClock(initialTimestampMs = 0): LocalConciergeVirtualClock {
  let current = boundedInteger(initialTimestampMs, 'initialTimestampMs', 0, MAX_CLOCK_VALUE);
  let nextId = 1;
  const tasks = new Map<number, VirtualTask>();

  const nextDueTask = (through: number): VirtualTask | null => {
    let result: VirtualTask | null = null;
    for (const task of tasks.values()) {
      if (task.at > through) continue;
      if (!result || task.at < result.at || (task.at === result.at && task.id < result.id)) result = task;
    }
    return result;
  };

  const runThrough = (target: number): void => {
    let executed = 0;
    while (true) {
      const task = nextDueTask(target);
      if (!task) break;
      if (++executed > MAX_VIRTUAL_TASKS) {
        simulatorError('The virtual clock exceeded its bounded task budget.', 'local_concierge_simulator_task_limit');
      }
      tasks.delete(task.id);
      current = task.at;
      task.task();
    }
    current = target;
  };

  return Object.freeze({
    now: () => current,
    nowIso: () => new Date(current).toISOString(),
    schedule(delayMs: number, task: () => void): number {
      const delay = boundedInteger(delayMs, 'virtual delay', 0, MAX_VIRTUAL_DELAY_MS);
      if (typeof task !== 'function') simulatorError('The virtual task must be a function.');
      if (tasks.size >= MAX_VIRTUAL_TASKS) {
        simulatorError('The virtual clock task budget is exhausted.', 'local_concierge_simulator_task_limit');
      }
      const at = current + delay;
      if (!Number.isSafeInteger(at) || at > MAX_CLOCK_VALUE) {
        simulatorError('The virtual clock timestamp is invalid.');
      }
      const id = nextId++;
      tasks.set(id, { id, at, task });
      return id;
    },
    cancel(taskId: number): boolean {
      if (!Number.isSafeInteger(taskId)) return false;
      return tasks.delete(taskId);
    },
    advanceBy(durationMs: number): void {
      const duration = boundedInteger(durationMs, 'virtual duration', 0, MAX_VIRTUAL_DELAY_MS);
      const target = current + duration;
      if (!Number.isSafeInteger(target) || target > MAX_CLOCK_VALUE) simulatorError('The virtual clock timestamp is invalid.');
      runThrough(target);
    },
    advanceTo(timestampMs: number): void {
      const target = boundedInteger(timestampMs, 'virtual timestamp', current, MAX_CLOCK_VALUE);
      runThrough(target);
    },
    runUntilIdle(): void {
      let executed = 0;
      while (tasks.size) {
        const task = nextDueTask(MAX_CLOCK_VALUE);
        if (!task) break;
        if (++executed > MAX_VIRTUAL_TASKS) {
          simulatorError('The virtual clock exceeded its bounded task budget.', 'local_concierge_simulator_task_limit');
        }
        tasks.delete(task.id);
        current = task.at;
        task.task();
      }
    },
    pendingTasks: () => tasks.size,
  });
}

export interface ScriptedPlacesAdapterOptions {
  /** Already-normalized fixture candidates. No network lookup occurs. */
  candidates: readonly PlaceCandidate[];
  attribution: PlacesSearchResult['attribution'];
  /** Optional deterministic area lookup keyed by the exact requested label. */
  resolvedAreas?: Readonly<Record<string, SearchArea>>;
  exhaustedRadius?: boolean;
}

/**
 * A no-network `PlacesAdapter`. It returns cloned, pre-normalized fixtures and
 * intentionally records only a search count, not query content or results.
 */
export function createScriptedPlacesAdapter(options: ScriptedPlacesAdapterOptions): PlacesAdapter & {
  metrics(): Readonly<{ resolveCount: number; searchCount: number }>;
} {
  if (!Array.isArray(options.candidates) || options.candidates.length > MAX_SCRIPTED_SCENARIOS) {
    simulatorError('The fixture Places candidate list is invalid.');
  }
  if (options.attribution?.provider !== 'fixture') {
    simulatorError('The scripted Places adapter requires fixture attribution.');
  }
  const candidates = options.candidates.map((candidate) => clone(candidate));
  const ids = new Set<string>();
  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== 'object' || candidate.provider !== 'fixture'
      || candidate.attribution?.provider !== 'fixture'
      || !opaqueId(candidate.id, 'fixture candidate id') || ids.has(candidate.id)) {
      simulatorError('The fixture Places candidate list contains a duplicate or invalid id.');
    }
    ids.add(candidate.id);
  }
  const attribution = freezeClone(options.attribution);
  const resolvedAreas = new Map<string, SearchArea>();
  for (const [label, area] of Object.entries(options.resolvedAreas || {})) {
    if (!label || label.length > 256) simulatorError('The fixture area key is invalid.');
    resolvedAreas.set(label, freezeClone(area));
  }
  let resolveCount = 0;
  let searchCount = 0;

  return Object.freeze({
    async resolveArea(input: { label: string; languageCode?: string; countryCode?: string | null; signal?: AbortSignal }) {
      resolveCount += 1;
      const area = resolvedAreas.get(input.label);
      if (!area) simulatorError('No scripted area exists for this label.', 'local_concierge_simulator_area_missing');
      return clone(area);
    },
    async search(query: PlaceQuery): Promise<PlacesSearchResult> {
      searchCount += 1;
      const maxResults = boundedInteger(query.maxResults, 'Places maxResults', 1, MAX_SCRIPTED_SCENARIOS);
      return {
        candidates: candidates.slice(0, maxResults).map((candidate) => clone(candidate)),
        attribution: clone(attribution),
        exhaustedRadius: Boolean(options.exhaustedRadius),
      };
    },
    async details(candidate: Pick<PlaceCandidate, 'providerPlaceId'>): Promise<Partial<PlaceCandidate>> {
      const match = candidates.find((entry) => entry.providerPlaceId === candidate.providerPlaceId);
      if (!match) simulatorError('No scripted place detail exists for this candidate.', 'local_concierge_simulator_candidate_missing');
      return clone(match);
    },
    metrics: () => Object.freeze({ resolveCount, searchCount }),
  });
}

export type ScriptedNativeCallState = 'idle' | 'preparing' | 'dialing' | 'ringing' | 'connected' | 'ending' | 'ended';

export interface NativeCallOperation {
  operationId: string;
  campaignId: string;
  attemptId: string;
  candidateId: string;
}

export interface NativeCallDialInput extends NativeCallOperation {
  /** Opaque test capability only; it can never contain a phone number or URI. */
  dialCapability: string;
}

export interface NativeCallStatus {
  fixtureOnly: true;
  state: ScriptedNativeCallState;
  sequence: number;
  at: string;
  operation: NativeCallOperation | null;
  disposition: AttemptDisposition | null;
}

export interface NativeCallReadiness {
  fixtureOnly: true;
  supported: false;
  readyForDial: false;
  blockerCode: 'fixture_only';
  checkedAt: string;
}

export interface NativeCallAdapter {
  probe(): Promise<NativeCallReadiness>;
  dial(input: NativeCallDialInput): Promise<NativeCallStatus>;
  observe(operationId: string): Promise<NativeCallStatus>;
  hangup(input: NativeCallOperation): Promise<NativeCallStatus>;
  subscribe(listener: (status: NativeCallStatus) => void): () => void;
}

export interface ScriptedNativeCallScenario {
  candidateId: string;
  disposition: AttemptDisposition;
  ringDelayMs?: number;
  connectDelayMs?: number;
  finishDelayMs?: number;
}

interface NativeRecord {
  operation: NativeCallOperation;
  state: ScriptedNativeCallState;
  sequence: number;
  disposition: AttemptDisposition | null;
  scheduledTaskIds: number[];
}

function cloneOperation(input: NativeCallOperation): NativeCallOperation {
  return {
    operationId: opaqueId(input.operationId, 'operationId'),
    campaignId: opaqueId(input.campaignId, 'campaignId'),
    attemptId: opaqueId(input.attemptId, 'attemptId'),
    candidateId: opaqueId(input.candidateId, 'candidateId'),
  };
}

function sameOperation(left: NativeCallOperation, right: NativeCallOperation): boolean {
  return left.operationId === right.operationId
    && left.campaignId === right.campaignId
    && left.attemptId === right.attemptId
    && left.candidateId === right.candidateId;
}

/**
 * A deterministic in-memory native-call port. `probe()` intentionally reports
 * unsupported hardware. Calling `dial()` is only possible when a test holds
 * this object directly; no production code receives it from runtime wiring.
 */
export function createScriptedNativeCallAdapter(input: {
  clock: LocalConciergeVirtualClock;
  scenarios: readonly ScriptedNativeCallScenario[];
}): NativeCallAdapter & { events(): readonly NativeCallStatus[] } {
  if (!Array.isArray(input.scenarios) || input.scenarios.length > MAX_SCRIPTED_SCENARIOS) {
    simulatorError('The scripted native scenarios are invalid.');
  }
  const scenarios = new Map<string, Required<Pick<ScriptedNativeCallScenario, 'ringDelayMs' | 'connectDelayMs' | 'finishDelayMs'>> & ScriptedNativeCallScenario>();
  for (const raw of input.scenarios) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) simulatorError('The scripted native scenario is invalid.');
    const candidateId = opaqueId(raw?.candidateId, 'native scenario candidateId');
    if (scenarios.has(candidateId)) simulatorError('Native fixture scenarios must use unique candidates.');
    scenarios.set(candidateId, {
      candidateId,
      disposition: assertScriptedDisposition(raw.disposition),
      ringDelayMs: boundedInteger(raw.ringDelayMs ?? 500, 'native fixture ringDelayMs', 0, 60_000),
      connectDelayMs: boundedInteger(raw.connectDelayMs ?? 500, 'native fixture connectDelayMs', 0, 60_000),
      finishDelayMs: boundedInteger(raw.finishDelayMs ?? 1_000, 'native fixture finishDelayMs', 0, 60_000),
    });
  }

  const operations = new Map<string, NativeRecord>();
  const events: NativeCallStatus[] = [];
  const listeners = new Set<(status: NativeCallStatus) => void>();
  let activeOperationId: string | null = null;

  const makeStatus = (record: NativeRecord | null): NativeCallStatus => Object.freeze({
    fixtureOnly: true as const,
    state: record?.state || 'idle',
    sequence: record?.sequence || 0,
    at: input.clock.nowIso(),
    operation: record ? clone(record.operation) : null,
    disposition: record?.disposition || null,
  });

  const notify = (status: NativeCallStatus): void => {
    events.push(status);
    while (events.length > MAX_SCRIPTED_EVENTS) events.shift();
    for (const listener of [...listeners]) {
      try {
        listener(status);
      } catch {
        // Observers are test diagnostics; they cannot alter a fixture call.
      }
    }
  };

  const emit = (record: NativeRecord, state: ScriptedNativeCallState, disposition: AttemptDisposition | null = null): NativeCallStatus => {
    record.state = state;
    record.sequence += 1;
    if (disposition) record.disposition = disposition;
    const status = makeStatus(record);
    notify(status);
    if (state === 'ended' && activeOperationId === record.operation.operationId) activeOperationId = null;
    return status;
  };

  const cancelScheduled = (record: NativeRecord): void => {
    for (const taskId of record.scheduledTaskIds) input.clock.cancel(taskId);
    record.scheduledTaskIds = [];
  };

  const pruneOperations = (): void => {
    while (operations.size >= MAX_SCRIPTED_SCENARIOS) {
      const terminal = [...operations.entries()].find(([, record]) => record.state === 'ended');
      if (!terminal) {
        simulatorError('The fixture native operation budget is exhausted.', 'local_concierge_simulator_operation_limit');
      }
      operations.delete(terminal[0]);
    }
  };

  const schedule = (record: NativeRecord, delayMs: number, task: () => void): void => {
    let scheduled = 0;
    scheduled = input.clock.schedule(delayMs, () => {
      record.scheduledTaskIds = record.scheduledTaskIds.filter((taskId) => taskId !== scheduled);
      if (record.state === 'ended') return;
      task();
    });
    record.scheduledTaskIds.push(scheduled);
  };

  const scheduleScenario = (record: NativeRecord, scenario: Required<Pick<ScriptedNativeCallScenario, 'ringDelayMs' | 'connectDelayMs' | 'finishDelayMs'>> & ScriptedNativeCallScenario): void => {
    const end = (): void => {
      if (record.state === 'ended') return;
      emit(record, 'ending');
      emit(record, 'ended', scenario.disposition);
    };
    if (dispositionRings(scenario.disposition)) {
      schedule(record, scenario.ringDelayMs, () => emit(record, 'ringing'));
    }
    if (dispositionReachesCallee(scenario.disposition)) {
      const afterConnection = scenario.ringDelayMs + scenario.connectDelayMs;
      schedule(record, afterConnection, () => emit(record, 'connected'));
      schedule(record, afterConnection + scenario.finishDelayMs, end);
    } else {
      const afterTerminal = (dispositionRings(scenario.disposition) ? scenario.ringDelayMs : 0) + scenario.finishDelayMs;
      schedule(record, afterTerminal, end);
    }
  };

  return Object.freeze({
    async probe(): Promise<NativeCallReadiness> {
      return Object.freeze({
        fixtureOnly: true,
        supported: false,
        readyForDial: false,
        blockerCode: 'fixture_only',
        checkedAt: input.clock.nowIso(),
      });
    },
    async dial(raw: NativeCallDialInput): Promise<NativeCallStatus> {
      const operation = cloneOperation(raw);
      opaqueCapability(raw.dialCapability);
      const known = operations.get(operation.operationId);
      if (known) {
        if (!sameOperation(known.operation, operation)) {
          simulatorError('The operation id is already bound to a different fixture attempt.', 'local_concierge_simulator_operation_conflict');
        }
        return makeStatus(known);
      }
      if (activeOperationId) simulatorError('Another fixture native call is active.', 'local_concierge_simulator_busy');
      pruneOperations();
      const scenario = scenarios.get(operation.candidateId) || {
        candidateId: operation.candidateId,
        disposition: 'inconclusive' as const,
        ringDelayMs: 500,
        connectDelayMs: 500,
        finishDelayMs: 1_000,
      };
      const record: NativeRecord = {
        operation,
        state: 'idle',
        sequence: 0,
        disposition: null,
        scheduledTaskIds: [],
      };
      operations.set(operation.operationId, record);
      activeOperationId = operation.operationId;
      emit(record, 'preparing');
      const status = emit(record, 'dialing');
      scheduleScenario(record, scenario);
      return status;
    },
    async observe(operationId: string): Promise<NativeCallStatus> {
      const id = opaqueId(operationId, 'operationId');
      const record = operations.get(id);
      if (!record) simulatorError('The fixture operation was not found.', 'local_concierge_simulator_operation_missing');
      return makeStatus(record);
    },
    async hangup(raw: NativeCallOperation): Promise<NativeCallStatus> {
      const operation = cloneOperation(raw);
      const record = operations.get(operation.operationId);
      if (!record || !sameOperation(record.operation, operation)) {
        simulatorError('The fixture operation was not found.', 'local_concierge_simulator_operation_missing');
      }
      if (record.state === 'ended') return makeStatus(record);
      cancelScheduled(record);
      emit(record, 'ending');
      return emit(record, 'ended', 'stopped');
    },
    subscribe(listener: (status: NativeCallStatus) => void): () => void {
      if (typeof listener !== 'function' || listeners.size >= 16) {
        simulatorError('The fixture native event listener is invalid.', 'local_concierge_simulator_listener_invalid');
      }
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    events: () => events.map((event) => clone(event)),
  });
}

export type ScriptedAudioState = 'idle' | 'prepared' | 'connected' | 'taken_over' | 'torn_down';

export interface CallAudioStatus {
  fixtureOnly: true;
  state: ScriptedAudioState;
  operationId: string | null;
  routeGeneration: number;
  mutedToCallee: boolean;
  deafenedFromCallee: boolean;
  at: string;
}

export interface CallAudioAdapter {
  probe(): Promise<Readonly<{ fixtureOnly: true; supported: false; blockerCode: 'fixture_only'; checkedAt: string }>>;
  selfTest(): Promise<Readonly<{ fixtureOnly: true; passed: true; routeGeneration: number; checkedAt: string }>>;
  prepare(operationId: string): Promise<CallAudioStatus>;
  connect(operationId: string): Promise<CallAudioStatus>;
  muteToCallee(operationId: string, muted: boolean): Promise<CallAudioStatus>;
  deafenFromCallee(operationId: string, deafened: boolean): Promise<CallAudioStatus>;
  takeover(operationId: string): Promise<CallAudioStatus>;
  teardown(operationId: string): Promise<CallAudioStatus>;
}

/**
 * Fake audio route state with a virtual route generation. It never creates a
 * MediaStream, reads devices, retains PCM, or changes an operating-system
 * route. It exists to prove ordering/teardown logic in tests.
 */
export function createScriptedCallAudioAdapter(input: { clock: LocalConciergeVirtualClock }): CallAudioAdapter {
  let activeOperationId: string | null = null;
  let state: ScriptedAudioState = 'idle';
  let routeGeneration = 0;
  let mutedToCallee = true;
  let deafenedFromCallee = true;

  const status = (): CallAudioStatus => Object.freeze({
    fixtureOnly: true as const,
    state,
    operationId: activeOperationId,
    routeGeneration,
    mutedToCallee,
    deafenedFromCallee,
    at: input.clock.nowIso(),
  });
  const requireOperation = (operationId: string, allowed: readonly ScriptedAudioState[]): string => {
    const id = opaqueId(operationId, 'operationId');
    if (activeOperationId !== id || !allowed.includes(state)) {
      simulatorError('The fixture audio operation is not in the required state.', 'local_concierge_simulator_audio_state');
    }
    return id;
  };

  return Object.freeze({
    async probe() {
      return Object.freeze({ fixtureOnly: true as const, supported: false as const, blockerCode: 'fixture_only' as const, checkedAt: input.clock.nowIso() });
    },
    async selfTest() {
      return Object.freeze({ fixtureOnly: true as const, passed: true as const, routeGeneration, checkedAt: input.clock.nowIso() });
    },
    async prepare(operationId: string): Promise<CallAudioStatus> {
      const id = opaqueId(operationId, 'operationId');
      if (activeOperationId && activeOperationId !== id) simulatorError('Another fixture audio operation is active.', 'local_concierge_simulator_audio_busy');
      if (activeOperationId === id && (state === 'prepared' || state === 'connected' || state === 'taken_over')) return status();
      activeOperationId = id;
      state = 'prepared';
      routeGeneration += 1;
      mutedToCallee = true;
      deafenedFromCallee = true;
      return status();
    },
    async connect(operationId: string): Promise<CallAudioStatus> {
      requireOperation(operationId, ['prepared', 'connected']);
      state = 'connected';
      return status();
    },
    async muteToCallee(operationId: string, muted: boolean): Promise<CallAudioStatus> {
      requireOperation(operationId, ['prepared', 'connected', 'taken_over']);
      if (typeof muted !== 'boolean') simulatorError('The fixture audio mute state is invalid.');
      mutedToCallee = muted;
      return status();
    },
    async deafenFromCallee(operationId: string, deafened: boolean): Promise<CallAudioStatus> {
      requireOperation(operationId, ['prepared', 'connected', 'taken_over']);
      if (typeof deafened !== 'boolean') simulatorError('The fixture audio deafen state is invalid.');
      deafenedFromCallee = deafened;
      return status();
    },
    async takeover(operationId: string): Promise<CallAudioStatus> {
      requireOperation(operationId, ['prepared', 'connected', 'taken_over']);
      state = 'taken_over';
      mutedToCallee = true;
      return status();
    },
    async teardown(operationId: string): Promise<CallAudioStatus> {
      const id = opaqueId(operationId, 'operationId');
      if (activeOperationId !== id) {
        if (activeOperationId === null) return status();
        simulatorError('The fixture audio operation was not found.', 'local_concierge_simulator_audio_state');
      }
      activeOperationId = null;
      state = 'torn_down';
      routeGeneration += 1;
      mutedToCallee = true;
      deafenedFromCallee = true;
      return status();
    },
  });
}

export type BusinessSpeechDirection = 'callee_to_model' | 'model_to_callee';

export interface BusinessSpeechOutcome {
  disposition: AttemptDisposition;
  facts?: unknown;
  summary?: unknown;
}

export interface BusinessSpeechResult {
  fixtureOnly: true;
  operationId: string;
  disposition: AttemptDisposition;
  facts: SafeAttemptFact[];
  summary: string | null;
  receivedBytes: Readonly<Record<BusinessSpeechDirection, number>>;
  at: string;
}

export interface BusinessSpeechAdapter {
  start(input: { operationId: string; scenarioId?: string }): Promise<void>;
  append(input: { operationId: string; direction: BusinessSpeechDirection; bytes: Uint8Array }): Promise<void>;
  stop(operationId: string): Promise<BusinessSpeechResult>;
}

interface SpeechRecord {
  scenarioId: string;
  receivedBytes: Record<BusinessSpeechDirection, number>;
}

/**
 * A speech-port fake that consumes only byte counts. Incoming buffers are not
 * retained, decoded, logged, or copied. Scripted output is limited to the
 * existing sanitized structured evidence vocabulary.
 */
export function createScriptedBusinessSpeechAdapter(input: {
  clock: LocalConciergeVirtualClock;
  outcomes?: Readonly<Record<string, BusinessSpeechOutcome>>;
}): BusinessSpeechAdapter {
  const records = new Map<string, SpeechRecord>();
  const outcomes = new Map<string, BusinessSpeechOutcome>();
  for (const [key, value] of Object.entries(input.outcomes || {})) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) simulatorError('The fixture speech outcome is invalid.');
    outcomes.set(opaqueId(key, 'speech scenarioId'), clone(value));
  }

  return Object.freeze({
    async start(raw: { operationId: string; scenarioId?: string }): Promise<void> {
      const operationId = opaqueId(raw.operationId, 'operationId');
      const scenarioId = opaqueId(raw.scenarioId || operationId, 'speech scenarioId');
      if (records.has(operationId)) return;
      if (records.size >= MAX_SCRIPTED_SCENARIOS) simulatorError('The fixture speech operation budget is exhausted.', 'local_concierge_simulator_speech_limit');
      records.set(operationId, {
        scenarioId,
        receivedBytes: { callee_to_model: 0, model_to_callee: 0 },
      });
    },
    async append(raw: { operationId: string; direction: BusinessSpeechDirection; bytes: Uint8Array }): Promise<void> {
      const operationId = opaqueId(raw.operationId, 'operationId');
      const record = records.get(operationId);
      if (!record) simulatorError('The fixture speech operation was not started.', 'local_concierge_simulator_speech_state');
      if (raw.direction !== 'callee_to_model' && raw.direction !== 'model_to_callee') simulatorError('The fixture speech direction is invalid.');
      if (!(raw.bytes instanceof Uint8Array) || raw.bytes.byteLength > MAX_SPEECH_CHUNK_BYTES) {
        simulatorError('The fixture speech chunk is invalid.');
      }
      const total = record.receivedBytes[raw.direction] + raw.bytes.byteLength;
      if (total > MAX_SPEECH_BYTES_PER_OPERATION) simulatorError('The fixture speech byte budget is exhausted.', 'local_concierge_simulator_speech_limit');
      // Deliberately do not retain or inspect `raw.bytes`.
      record.receivedBytes[raw.direction] = total;
    },
    async stop(rawOperationId: string): Promise<BusinessSpeechResult> {
      const operationId = opaqueId(rawOperationId, 'operationId');
      const record = records.get(operationId);
      if (!record) simulatorError('The fixture speech operation was not started.', 'local_concierge_simulator_speech_state');
      records.delete(operationId);
      const outcome = outcomes.get(record.scenarioId) || { disposition: 'inconclusive' as const, facts: [], summary: null };
      return Object.freeze({
        fixtureOnly: true as const,
        operationId,
        disposition: assertScriptedDisposition(outcome.disposition),
        facts: sanitizeAttemptFacts(outcome.facts ?? []),
        summary: sanitizeAttemptSummary(outcome.summary),
        receivedBytes: Object.freeze({ ...record.receivedBytes }),
        at: input.clock.nowIso(),
      });
    },
  });
}

export interface ScriptedCampaignAttempt {
  candidateId: string;
  /** HMAC-style fixture hash, never a normalized phone number. */
  phoneHash: string;
  disposition: AttemptDisposition;
  facts?: unknown;
  summary?: unknown;
  timing?: {
    prepareMs?: number;
    ringMs?: number;
    connectMs?: number;
    conversationMs?: number;
  };
}

export interface ScriptedAttemptTraceEntry {
  status: AttemptStatus;
  at: string;
}

export interface ScriptedCampaignAttemptResult {
  attempt: CampaignAttempt;
  trace: ScriptedAttemptTraceEntry[];
  confirmation: ConfirmationEvaluation | null;
}

export interface ScriptedCampaignSimulationResult {
  fixtureOnly: true;
  campaignId: string;
  status: 'confirmed' | 'awaiting_commit_decision' | 'exhausted' | 'stopped' | 'failed' | 'recovery_required';
  startedAt: string;
  endedAt: string;
  attempts: ScriptedCampaignAttemptResult[];
}

function attemptTiming(value: ScriptedCampaignAttempt['timing'] | undefined): Required<NonNullable<ScriptedCampaignAttempt['timing']>> {
  return {
    prepareMs: boundedInteger(value?.prepareMs ?? 20, 'attempt prepareMs', 0, 60_000),
    ringMs: boundedInteger(value?.ringMs ?? 500, 'attempt ringMs', 0, 60_000),
    connectMs: boundedInteger(value?.connectMs ?? 200, 'attempt connectMs', 0, 60_000),
    conversationMs: boundedInteger(value?.conversationMs ?? 1_000, 'attempt conversationMs', 0, 60_000),
  };
}

/**
 * Runs a bounded, pure campaign attempt script over a virtual clock. It does
 * not write campaign state or consume authorities; instead it makes the
 * evidence/terminal result available for coordinator tests to assert against.
 */
export function simulateScriptedCampaign(input: {
  clock: LocalConciergeVirtualClock;
  campaign: LocalConciergeCampaign;
  attempts: readonly ScriptedCampaignAttempt[];
  commitAuthority?: CommitAuthority | null;
}): ScriptedCampaignSimulationResult {
  if (!Array.isArray(input.attempts) || input.attempts.length > MAX_SCRIPTED_ATTEMPTS || input.attempts.length > input.campaign.spec.callBudget.maxAttempts) {
    simulatorError('The scripted campaign attempt budget is invalid.');
  }
  const startedAt = input.clock.nowIso();
  const startedAtMs = input.clock.now();
  const candidates = new Map(input.campaign.candidates.map((candidate) => [candidate.id, candidate]));
  const usedPhoneHashes = new Set<string>();
  const results: ScriptedCampaignAttemptResult[] = [];
  let status: ScriptedCampaignSimulationResult['status'] = 'exhausted';
  let totalCallDurationMs = 0;

  for (const [index, raw] of input.attempts.entries()) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) simulatorError('The scripted campaign attempt is invalid.');
    const candidateId = opaqueId(raw?.candidateId, 'scripted campaign candidateId');
    const candidate = candidates.get(candidateId);
    if (!candidate) simulatorError('The scripted attempt candidate is not in this campaign.', 'local_concierge_simulator_candidate_missing');
    if (typeof raw.phoneHash !== 'string' || !PHONE_HASH_PATTERN.test(raw.phoneHash) || candidate.phoneHash !== raw.phoneHash) {
      simulatorError('The scripted attempt must use the campaign’s opaque phone hash.', 'local_concierge_simulator_phone_hash_invalid');
    }
    if (usedPhoneHashes.has(raw.phoneHash)) {
      simulatorError('A fixture campaign may not dial the same phone hash twice.', 'local_concierge_simulator_duplicate_dial');
    }
    usedPhoneHashes.add(raw.phoneHash);
    const declaredDisposition = assertScriptedDisposition(raw.disposition);
    const timing = attemptTiming(raw.timing);
    const trace: ScriptedAttemptTraceEntry[] = [];
    const traceStatus = (attemptStatus: AttemptStatus, delayMs = 0): void => {
      if (delayMs) input.clock.advanceBy(delayMs);
      trace.push(Object.freeze({ status: attemptStatus, at: input.clock.nowIso() }));
    };
    const attemptId = `sim-${input.campaign.id}-${index + 1}`;
    const startedAtAttempt = input.clock.nowIso();
    traceStatus('planned');
    traceStatus('preparing_audio', timing.prepareMs);
    traceStatus('dialing');
    const dialStartedAtMs = input.clock.now();
    if (dispositionRings(declaredDisposition)) traceStatus('ringing', timing.ringMs);
    if (dispositionReachesCallee(declaredDisposition)) {
      traceStatus('connected', timing.connectMs);
      traceStatus('conversing');
      traceStatus('ending', timing.conversationMs);
      traceStatus('evaluating');
    } else {
      traceStatus('ending');
    }
    const facts = sanitizeAttemptFacts(raw.facts ?? []);
    const summary = sanitizeAttemptSummary(raw.summary);
    const provisional: CampaignAttempt = {
      id: attemptId,
      campaignId: input.campaign.id,
      candidateId,
      phoneHash: raw.phoneHash,
      status: declaredDisposition,
      startedAt: startedAtAttempt,
      endedAt: input.clock.nowIso(),
      facts,
      summary,
      nativeOperationId: `sim-op-${input.campaign.id}-${index + 1}`,
      disposition: declaredDisposition,
    };
    let confirmation: ConfirmationEvaluation | null = null;
    let disposition = declaredDisposition;
    if (declaredDisposition === 'confirmed' || declaredDisposition === 'available_needs_commit') {
      confirmation = evaluateConfirmationEvidence({
        campaign: input.campaign,
        attempt: provisional,
        commitAuthority: input.commitAuthority || null,
      });
      disposition = confirmation.disposition;
    }
    traceStatus(disposition);
    totalCallDurationMs += input.clock.now() - dialStartedAtMs;
    if (totalCallDurationMs > input.campaign.spec.callBudget.maxTotalCallDurationMs) {
      simulatorError('The scripted campaign exceeds its total call-duration budget.', 'local_concierge_simulator_call_budget_exceeded');
    }
    if (input.clock.now() - startedAtMs > input.campaign.spec.timeBudget.maxWallClockMs) {
      simulatorError('The scripted campaign exceeds its wall-clock budget.', 'local_concierge_simulator_time_budget_exceeded');
    }
    const attempt = { ...provisional, status: disposition, disposition, endedAt: input.clock.nowIso() };
    results.push(Object.freeze({ attempt: freezeClone(attempt), trace: trace.map((entry) => freezeClone(entry)), confirmation: confirmation ? freezeClone(confirmation) : null }));

    if (disposition === 'confirmed') {
      status = 'confirmed';
      break;
    }
    if (disposition === 'available_needs_commit') {
      status = 'awaiting_commit_decision';
      break;
    }
    if (disposition === 'stopped') {
      status = 'stopped';
      break;
    }
    if (disposition === 'interrupted_unknown') {
      status = 'recovery_required';
      break;
    }
    if (disposition === 'failed') {
      status = 'failed';
      break;
    }
  }

  return Object.freeze({
    fixtureOnly: true as const,
    campaignId: input.campaign.id,
    status,
    startedAt,
    endedAt: input.clock.nowIso(),
    attempts: results.map((result) => freezeClone(result)),
  });
}
