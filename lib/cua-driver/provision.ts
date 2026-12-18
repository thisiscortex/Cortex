import type { CuaDriverDoctorResult } from './doctor';
import { runCuaDriverDoctor } from './doctor';
import { recoverInterruptedCuaOperation, type CuaDriverOperationStatus } from './install-state';
import {
  loadCuaDriverDescriptor,
  runCuaDriverRepair,
  startCuaDriverInstall,
} from './installer';

export type CuaDriverProvisionTrigger = 'startup' | 'session-opt-in';
export type CuaDriverProvisionDecision = 'ready' | 'skip' | 'wait' | 'install' | 'repair' | 'unsupported';
export type CuaDriverProvisionResult = { status: 'ready' | 'skipped'; operationId: string | null };

export class CuaDriverProvisionError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
    this.name = 'CuaDriverProvisionError';
  }
}

const PROVISION_TIMEOUT_MS = 15 * 60_000;
const POLL_MS = 250;
const UNSUPPORTED_CODES = new Set(['descriptor_invalid', 'platform_unsupported', 'platform_coming_soon']);

export function planSharedCuaDriverProvision(
  doctor: CuaDriverDoctorResult,
  operation: CuaDriverOperationStatus,
  trigger: CuaDriverProvisionTrigger,
): CuaDriverProvisionDecision {
  if (!operation.terminal) return 'wait';
  if (trigger === 'startup'
    && ((operation.action === 'uninstall' && operation.phase === 'complete') || operation.phase === 'cancelled')) {
    return 'skip';
  }
  if (doctor.installed && doctor.ok) return 'ready';
  if (doctor.problems.some((problem) => UNSUPPORTED_CODES.has(problem.code))) return 'unsupported';
  if (doctor.problems.some((problem) => problem.code === 'install_incomplete')) return 'repair';
  return 'install';
}

const provisionHost = globalThis as typeof globalThis & {
  __cortexSharedCuaDriverProvision?: Promise<CuaDriverProvisionResult> | null;
};

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function operationFailure(status: CuaDriverOperationStatus): CuaDriverProvisionError {
  const code = status.safeErrorCode || (status.phase === 'cancelled' ? 'operation_cancelled' : 'provision_failed');
  return new CuaDriverProvisionError('The shared computer-use driver could not be prepared.', code);
}

async function provision(trigger: CuaDriverProvisionTrigger): Promise<CuaDriverProvisionResult> {
  const deadline = Date.now() + PROVISION_TIMEOUT_MS;
  let startedOperationId: string | null = null;
  let startedMutation = false;

  while (Date.now() < deadline) {
    const descriptor = loadCuaDriverDescriptor();
    const doctor = runCuaDriverDoctor(descriptor);
    const operation = recoverInterruptedCuaOperation();

    if (startedOperationId && operation.operationId === startedOperationId && operation.terminal) {
      if (operation.phase !== 'complete') throw operationFailure(operation);
      startedOperationId = null;
    }

    const decision = planSharedCuaDriverProvision(doctor, operation, trigger);
    if (decision === 'ready') return { status: 'ready', operationId: operation.operationId };
    if (decision === 'skip') return { status: 'skipped', operationId: operation.operationId };
    if (decision === 'unsupported') {
      const problem = doctor.problems.find((item) => UNSUPPORTED_CODES.has(item.code));
      throw new CuaDriverProvisionError('Computer use is not available on this platform.', problem?.code || 'platform_unsupported');
    }
    if (decision === 'wait') {
      await delay(POLL_MS);
      continue;
    }
    if (startedMutation) {
      throw new CuaDriverProvisionError('The shared computer-use driver did not become ready after provisioning.', 'post_install_verification_failed');
    }

    try {
      const status = decision === 'repair' ? runCuaDriverRepair() : startCuaDriverInstall();
      startedOperationId = status.operationId;
      startedMutation = true;
    } catch (error) {
      if ((error as { code?: unknown })?.code !== 'operation_in_progress') throw error;
    }
    await delay(POLL_MS);
  }

  throw new CuaDriverProvisionError('Preparing the shared computer-use driver timed out.', 'provision_timeout');
}

export async function ensureSharedCuaDriverProvisioned(
  options: { trigger: CuaDriverProvisionTrigger },
): Promise<CuaDriverProvisionResult> {
  const existing = provisionHost.__cortexSharedCuaDriverProvision;
  if (existing) {
    const result = await existing;
    if (options.trigger === 'session-opt-in' && result.status === 'skipped') {
      if (provisionHost.__cortexSharedCuaDriverProvision === existing) {
        provisionHost.__cortexSharedCuaDriverProvision = null;
      }
      return ensureSharedCuaDriverProvisioned(options);
    }
    return result;
  }

  const pending = provision(options.trigger);
  provisionHost.__cortexSharedCuaDriverProvision = pending;
  try {
    return await pending;
  } finally {
    if (provisionHost.__cortexSharedCuaDriverProvision === pending) {
      provisionHost.__cortexSharedCuaDriverProvision = null;
    }
  }
}
