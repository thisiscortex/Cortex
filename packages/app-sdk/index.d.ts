export declare class HostError extends Error {
  readonly code: string;
  readonly status: number | undefined;
}

export interface HostSettings {
  get(key: string): Promise<unknown>;
  has(key: string): Promise<boolean>;
  list(): Promise<Record<string, unknown>>;
  /** Passing null removes the key. */
  set(key: string, value: unknown): Promise<{ key: string; stored: boolean }>;
}

export interface Host {
  readonly appId: string;
  readonly settings: HostSettings;
  readonly llm: { complete(params: Record<string, unknown>): Promise<unknown> };
  readonly session: { startTurn(params: Record<string, unknown>): Promise<unknown> };
  readonly approvals: { request(params: Record<string, unknown>): Promise<unknown> };
  readonly events: {
    next(params?: { after?: string; timeoutMs?: number }): Promise<{
      events: Array<{ id: string; type: 'turn.completed'; occurredAt: string; cwd: string }>;
      cursor: string | null;
      reset: boolean;
    }>;
  };
  readonly models: {
    ensure(modelId: string): Promise<{
      id: string;
      required: boolean;
      key: string;
      path: string;
      alreadyPresent: boolean;
      downloadedBytes: number;
    }>;
    status(modelId: string): Promise<{
      id: string;
      key: string;
      required: boolean;
      declaredSizeBytes: number;
      busy: boolean;
      present: boolean;
      path: string | null;
      sizeBytes: number;
    }>;
  };
  readonly ollama: {
    lease(): Promise<{ leaseId: string; baseUrl: string; openaiBaseUrl: string }>;
    release(leaseId: string): Promise<{ leaseId: string; released: true }>;
  };
  /** App API 1.13: show an alert that opens the bound session. `binding` is the
   *  `CORTEX_APP_SESSION_BINDING` your MCP received. API 1.14 adds a body of up
   *  to 4 lines and optional hints the user's settings may override; older
   *  hosts ignore the hints and show the body on one line. */
  notify(params: {
    binding: string;
    title: string;
    body?: string;
    placement?: 'top-right' | 'top-left' | 'bottom-right' | 'bottom-left';
    sound?: 'default' | 'none' | 'chime' | 'pulse' | 'bell';
    /** 4–30 seconds the in-app toast stays up. */
    durationSec?: number;
  }): Promise<{ shown: boolean; reason?: 'duplicate' }>;
  /** API 1.12: heartbeat a long-running program's status to the user. */
  readonly program: {
    status(params: {
      state: 'running' | 'stopped' | 'error';
      label?: string;
      detail?: string;
      subscriptions?: number;
      lastEventAt?: string;
      bindings?: string[];
    }): Promise<unknown>;
  };
  /** Escape hatch for methods added after this SDK version. */
  call(method: string, params?: Record<string, unknown>): Promise<unknown>;
}

export interface ConnectHostOptions {
  timeoutMs?: number;
}

/** Resolves to null when this process was not started by Cortex. */
export declare function connectHost(options?: ConnectHostOptions): Promise<Host | null>;
