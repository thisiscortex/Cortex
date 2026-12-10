import crypto from 'crypto';

export type CompCrmLifecycleAction = 'restart' | 'stop' | 'install' | 'repair' | 'uninstall' | 'purge';

export interface CompCrmLifecycleTransaction {
  id: string;
  action: CompCrmLifecycleAction;
  prepared: boolean;
}

const TOKEN_HEADER = 'x-cortex-comp-crm-host-token';
const TRANSACTION_HEADER = 'x-cortex-comp-crm-lifecycle-transaction';
const ACTION_HEADER = 'x-cortex-comp-crm-lifecycle-action';
const TIMEOUT_MS = 5_000;

export class CompCrmElectronLifecycleError extends Error {
  code: string;
  status: number;

  constructor(message: string, code: string, status = 409) {
    super(message);
    this.name = 'CompCrmElectronLifecycleError';
    this.code = code;
    this.status = status;
  }
}

function credentials(): { url: string; token: string } | null {
  const url = process.env.ELECTRON_COMP_CRM_HOST_URL;
  const token = process.env.ELECTRON_COMP_CRM_HOST_TOKEN;
  const desktop = process.env.ELECTRON_COMP_CRM_DESKTOP === '1';
  if (!url && !token && !desktop) return null;
  if (!url || !token || !/^http:\/\/127\.0\.0\.1:\d+$/.test(url) || !/^[a-f0-9]{64}$/.test(token)) {
    throw new CompCrmElectronLifecycleError(
      'The Comp AI CRM desktop lifecycle bridge is invalid.',
      'comp_crm_lifecycle_invalid',
      500,
    );
  }
  return { url, token };
}

async function request(
  operation: 'prepare' | 'complete' | 'abort',
  transaction: CompCrmLifecycleTransaction,
): Promise<void> {
  const bridge = credentials();
  if (!bridge) return;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(`${bridge.url}/${operation}`, {
      method: 'POST',
      headers: {
        [TOKEN_HEADER]: bridge.token,
        [TRANSACTION_HEADER]: transaction.id,
        [ACTION_HEADER]: transaction.action,
      },
      signal: controller.signal,
      cache: 'no-store',
    });
    const body = await response.json().catch(() => ({})) as { error?: string };
    if (!response.ok) {
      throw new CompCrmElectronLifecycleError(
        'The Comp AI CRM desktop window is busy with another lifecycle operation.',
        body.error || 'comp_crm_lifecycle_failed',
        response.status,
      );
    }
  } catch (error) {
    if (error instanceof CompCrmElectronLifecycleError) throw error;
    throw new CompCrmElectronLifecycleError(
      'The Comp AI CRM desktop lifecycle bridge did not respond.',
      'comp_crm_lifecycle_unavailable',
      503,
    );
  } finally {
    clearTimeout(timeout);
  }
}

export async function prepareCompCrmLifecycle(
  action: CompCrmLifecycleAction,
): Promise<CompCrmLifecycleTransaction> {
  const transaction = { id: crypto.randomUUID(), action, prepared: false };
  await request('prepare', transaction);
  transaction.prepared = credentials() !== null;
  return transaction;
}

export async function completeCompCrmLifecycle(transaction: CompCrmLifecycleTransaction): Promise<void> {
  if (!transaction.prepared) return;
  await request('complete', transaction);
}

export async function abortCompCrmLifecycle(transaction: CompCrmLifecycleTransaction): Promise<void> {
  if (!transaction.prepared) return;
  await request('abort', transaction);
}

export async function withCompCrmLifecycle<T>(
  action: CompCrmLifecycleAction,
  work: () => Promise<T> | T,
): Promise<T> {
  const transaction = await prepareCompCrmLifecycle(action);
  try {
    const result = await work();
    await completeCompCrmLifecycle(transaction);
    return result;
  } catch (error) {
    await abortCompCrmLifecycle(transaction).catch(() => undefined);
    throw error;
  }
}
