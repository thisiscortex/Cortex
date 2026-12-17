// Per-request deadlines for computer MCP tool calls (PLAN.md step 5,
// Skydive shape: every local request carries its own deadline so a stuck
// capture or input backend fails the call instead of hanging the turn).

export class ToolDeadlineError extends Error {
  constructor(toolName, deadlineMs) {
    super(`Error: ${toolName} timed out after ${deadlineMs} ms`);
    this.name = 'ToolDeadlineError';
    this.toolName = toolName;
    this.deadlineMs = deadlineMs;
  }
}

export function resolveDeadlineMs(args, { defaultMs = 60_000, maxMs = 300_000, envMs } = {}) {
  const fromArgs = Number(args?.timeoutMs);
  const fromEnv = Number(envMs);
  const candidate = Number.isFinite(fromArgs) && fromArgs > 0
    ? fromArgs
    : Number.isFinite(fromEnv) && fromEnv > 0
      ? fromEnv
      : defaultMs;
  return Math.min(Math.max(Math.floor(candidate), 1), maxMs);
}

/**
 * Race the tool body against its deadline. A late success is dropped; the
 * caller always sees either the result or a ToolDeadlineError.
 */
export function withToolDeadline(toolName, bodyFn, deadlineMs) {
  let timer = null;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new ToolDeadlineError(toolName, deadlineMs)), deadlineMs);
    if (typeof timer.unref === 'function') timer.unref();
  });
  return Promise.race([Promise.resolve().then(bodyFn), timeout]).then(
    (value) => {
      clearTimeout(timer);
      return value;
    },
    (error) => {
      clearTimeout(timer);
      throw error;
    },
  );
}
