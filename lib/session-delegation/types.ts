import type { EngineKind } from '@/lib/engines/types';

export type DelegationAccess = 'read' | 'write';
export type DelegationTaskState = 'queued' | 'running' | 'awaiting_approval' | 'succeeded' | 'failed' | 'cancelled';
export type DelegationBatchState = 'awaiting_approval' | 'running' | 'succeeded' | 'partial' | 'failed' | 'cancelling' | 'cancelled';

export interface DelegationTaskInput {
  id: string;
  provider: EngineKind;
  prompt: string;
  access: DelegationAccess;
}
export interface DelegationTaskView {
  id: string;
  provider: EngineKind;
  access: DelegationAccess;
  state: DelegationTaskState;
  startedAt: string | null;
  finishedAt: string | null;
  session?: { slug: string; sessionId: string };
  answer?: string;
  /** The answer was cut to fit one response; read the task alone for the whole stored answer. */
  answerTruncated?: boolean;
  code?: string;
  error?: string;
}

export interface DelegationBatchView {
  id: string;
  state: DelegationBatchState;
  createdAt: string;
  updatedAt: string;
  tasks: DelegationTaskView[];
  code?: string;
  error?: string;
}
