import type { AppSource, CortexAppManifest } from '../manifest';

/**
 * Everything the engine does to the outside world goes through a binding.
 *
 * Same reasoning as the host bridge's injected handlers: the orchestration and
 * its ordering are generic infrastructure worth testing on every run, while
 * "shell out to docker" and "clone a repository" are neither fast nor hermetic.
 * Injecting them means the engine's real sequencing is exercised by a test that
 * needs no Docker daemon and no network — and the production bindings stay a
 * thin, obvious layer with nothing clever to get wrong.
 */

export interface CommandResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface RunCommandOptions {
  cwd: string;
  env?: Record<string, string>;
  /** Streamed as it arrives, so progress can be reported during a long build. */
  onOutput?: (stream: 'stdout' | 'stderr', chunk: string) => void;
}

export type RunCommand = (
  command: string,
  args: readonly string[],
  options: RunCommandOptions,
) => Promise<CommandResult>;

export interface FetchSourceRequest {
  source: AppSource;
  /** Absolute destination, already resolved inside the install directory. */
  destination: string;
  run: RunCommand;
}

export type FetchSource = (request: FetchSourceRequest) => Promise<void>;

export interface EngineBindings {
  run: RunCommand;
  fetchSource: FetchSource;
  /**
   * How the `artifact` strategy reaches the network.
   *
   * A seam of its own because it is the first strategy that does network I/O
   * NOT through `run()` — npm and docker shell out, an artifact download is a
   * `fetch`. Without this, every test of an artifact install would have to
   * download real bytes, which is exactly the reason `fetchSource` exists.
   * Defaults to the global `fetch`.
   */
  fetchArtifact?: typeof fetch;
  /** Defaults to binding the port for real. */
  isPortFree?: (port: number) => Promise<boolean>;
  /** Defaults to a real HTTP request; resolves to 0 when nothing answered. */
  httpProbe?: (url: string) => Promise<number>;
  /** Optional fetch seam for bounded pre-shutdown activity probes. */
  fetchServiceHealth?: typeof fetch;
  /** Health-wait pacing, so a test does not sit through real timeouts. */
  health?: { timeoutMs?: number; intervalMs?: number; sleep?: (ms: number) => Promise<void> };
}

export interface EngineProgress {
  /** 0-100, monotonic within one operation. */
  progress: number;
  phase: string;
  /**
   * One line of real output from whatever the phase is running.
   *
   * The phase says WHICH stage; this says what that stage is doing right now.
   * Without it a long stage is indistinguishable from a hang: a git-pin app
   * whose adapter spends four minutes in pip sat at "Building and starting"
   * with nothing else to read, and the only way to tell it apart from a stuck
   * install was `ps` and watching a directory grow.
   */
  detail?: string;
}

export interface InstallRequest {
  manifest: CortexAppManifest;
  /**
   * Local directory holding the app package the registry resolved and verified.
   * In development this is a checkout of the app's repository; in production it
   * is what the registry downloaded. Either way the engine only ever copies
   * from it — resolving and verifying it is the registry's job, not this one's.
   */
  packageDir: string;
  provenance?: {
    trust: 'local-checkout' | 'registry';
    archiveSha256?: string;
    repository?: string;
  };
  bindings: EngineBindings;
  onProgress?: (event: EngineProgress) => void;
  /** Installer-owned provenance and filesystem decisions for local support. */
  onDiagnostic?: (message: string) => void;
}

/**
 * A failure the user can act on. `code` is machine-readable so a route can map
 * it to a status; `message` names a remedy rather than restating the failure,
 * which is the standard the existing installers already meet.
 */
export class EngineError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = 'EngineError';
  }
}
