import type { PreflightRequirement } from '../manifest';
import { applyDockerHostFallback } from '../docker-host';
import { EngineError, type RunCommand } from './types';
import { dockerAutostartEnabled, ensureDockerRunning, type DockerStartDeps } from '../docker-start';
import { ensureManagedPython, ManagedPythonError } from '../python-runtime';
import { ensureManagedFfmpeg, ManagedFfmpegError } from '../ffmpeg-runtime';
import { ensureManagedUv, ManagedUvError } from '../uv-runtime';

/**
 * Check the tools a manifest declares before any work starts.
 *
 * The point is the message, not the check. `lib/gitnexus-installer.ts` learned
 * this the hard way: without a preflight, a missing Node fails deep inside a
 * native build with output nobody can act on. So each failure here names the
 * tool, the requirement, what was found, and where to get it.
 */

const WHERE: Record<string, string> = {
  docker: 'Install Docker Desktop from docker.com, start it, then try again.',
  git: 'Install git (xcode-select --install on macOS), then try again.',
  node: 'Install Node from nodejs.org, then try again.',
  npm: 'npm ships with Node.js — reinstall Node from nodejs.org, then try again.',
  bun: 'Install bun from bun.sh, then try again.',
  python: 'Cortex sets up Python itself; check your internet connection and press Retry.',
  ffmpeg: 'Cortex sets up FFmpeg itself; check your internet connection and press Retry.',
  uv: 'Cortex sets up uv itself; check your internet connection and press Retry.',
};

/**
 * The two Docker failures, worded once. The Store card recognises these exact
 * openings (`dockerIssue` in components/session-workspace/DockerInstallButton.tsx)
 * and offers Install Docker or starts Docker itself instead of a bare error, for the engine's
 * preflight and for an app whose Open reports `docker_missing` /
 * `docker_not_running` (app/api/appstore/apps/[id]/surface/route.ts).
 */
export const DOCKER_MISSING_MESSAGE = `docker is not installed or is not on your PATH. ${WHERE.docker}`;
export const DOCKER_NOT_RUNNING_MESSAGE =
  'Docker is installed but not running. Start Docker Desktop, wait for it to finish starting, then try again.';

/** First number that looks like a major version. */
export function parseMajor(versionOutput: string): number | null {
  const match = versionOutput.match(/(\d+)\.\d+/);
  return match ? Number(match[1]) : null;
}

export async function runPreflight(
  requirements: readonly PreflightRequirement[],
  run: RunCommand,
  cwd: string,
): Promise<void> {
  // A Finder-launched app has launchd's PATH, where Docker Desktop's CLI
  // (~/.docker/bin, the app bundle) is absent: find it before saying "not installed".
  if (requirements.some((requirement) => requirement.tool === 'docker')) applyDockerHostFallback();
  for (const requirement of requirements) {
    const { tool, minimumMajor } = requirement;
    if (tool === 'python') {
      // Cortex-managed CPython, downloaded once and shared by every app. The
      // run() below then resolves it from PATH like any other tool.
      try {
        await ensureManagedPython();
      } catch (error) {
        throw new EngineError(
          error instanceof ManagedPythonError ? error.message : `Cortex could not set up Python: ${error instanceof Error ? error.message : String(error)}`,
          'python_unavailable',
        );
      }
    }
    if (tool === 'uv') {
      try {
        await ensureManagedUv();
      } catch (error) {
        throw new EngineError(
          error instanceof ManagedUvError ? error.message : `Cortex could not set up uv: ${error instanceof Error ? error.message : String(error)}`,
          'uv_unavailable',
        );
      }
    }
    if (tool === 'ffmpeg') {
      try {
        await ensureManagedFfmpeg();
      } catch (error) {
        throw new EngineError(
          error instanceof ManagedFfmpegError ? error.message : `Cortex could not set up FFmpeg: ${error instanceof Error ? error.message : String(error)}`,
          'ffmpeg_unavailable',
        );
      }
    }
    let result;
    try {
      result = await run(tool, tool === 'ffmpeg' ? ['-version'] : ['--version'], { cwd });
    } catch (error) {
      if ((error as { code?: unknown })?.code === 'managed_node_runtime_invalid') {
        throw new EngineError(
          'The bundled App Store Node runtime is missing or damaged. Update or reinstall the desktop app, then try again.',
          'managed_node_runtime_invalid',
        );
      }
      throw new EngineError(
        `${tool} is not installed or is not on your PATH. ${WHERE[tool] ?? ''}`.trim(),
        'preflight_missing',
      );
    }
    if (result.code !== 0) {
      throw new EngineError(
        `${tool} is not installed or is not on your PATH. ${WHERE[tool] ?? ''}`.trim(),
        'preflight_missing',
      );
    }
    if (minimumMajor === null) continue;

    const found = parseMajor(`${result.stdout} ${result.stderr}`);
    if (found === null) {
      throw new EngineError(
        `Cortex could not read the ${tool} version, so it cannot confirm ${tool} ${minimumMajor} or newer is installed.`,
        'preflight_unreadable_version',
      );
    }
    if (found < minimumMajor) {
      throw new EngineError(
        `This app needs ${tool} ${minimumMajor} or newer, but ${tool} ${found} is on your PATH. ${WHERE[tool] ?? ''}`.trim(),
        'preflight_too_old',
      );
    }
  }
}

/**
 * Docker is installed but not running — a distinct failure from "not
 * installed", and the one users hit most. Kept separate because the remedy is
 * different: start the app you already have.
 */
export async function requireDockerRunning(
  run: RunCommand,
  cwd: string,
  options: { autostart?: boolean; launch?: DockerStartDeps['launch']; onStatus?: (message: string) => void; waitMs?: number } = {},
): Promise<void> {
  // Honor Docker Desktop's own socket / docker context when the CLI's default
  // endpoint (/var/run/docker.sock) is missing, e.g. under a relocated HOME.
  applyDockerHostFallback();
  const probe = async () => {
    applyDockerHostFallback();
    try { return (await run('docker', ['info'], { cwd })).code === 0; } catch { return false; }
  };
  if (await probe()) return;
  // Stopped is the common case and has one free remedy: start it ourselves and
  // carry on, instead of handing the user an error for a click we can make.
  if (options.autostart ?? dockerAutostartEnabled()) {
    try {
      await ensureDockerRunning({
        probe,
        launch: options.launch ?? (async () => (await import('../../postiz-installer')).launchDockerDesktop()),
        sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        now: () => Date.now(),
      }, { onStatus: options.onStatus, waitMs: options.waitMs });
      return;
    } catch (error) {
      throw new EngineError(`${DOCKER_NOT_RUNNING_MESSAGE} (${error instanceof Error ? error.message : 'automatic start failed'})`, 'docker_not_running');
    }
  }
  throw new EngineError(DOCKER_NOT_RUNNING_MESSAGE, 'docker_not_running');
}
