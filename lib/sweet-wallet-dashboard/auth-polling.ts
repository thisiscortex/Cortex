/** Shared cadence for local-button and externally launched (MCP/onboarding) auth. */
export const SWEET_AUTH_POLL_MS = 1_500;
export const SWEET_AUTH_STATUS_TIMEOUT_MS = 10_000;

/** Single-flight polling. Focus supersedes a stalled request; obsolete results
 * cannot publish or schedule another timer, even if a transport ignores abort. */
export function startSweetAuthPolling<T>({ read, publish, onError, intervalMs = SWEET_AUTH_POLL_MS, timeoutMs = SWEET_AUTH_STATUS_TIMEOUT_MS }: {
  read: (signal: AbortSignal) => Promise<T>;
  publish: (value: T) => void;
  onError: () => void;
  intervalMs?: number;
  timeoutMs?: number;
}) {
  let stopped = false;
  let revision = 0;
  let controller: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  const refresh = () => {
    if (stopped) return;
    clearTimeout(timer);
    clearTimeout(deadline);
    controller?.abort();
    const current = ++revision;
    const request = new AbortController();
    controller = request;
    const isCurrent = () => !stopped && revision === current;
    const schedule = () => {
      if (!isCurrent()) return;
      clearTimeout(deadline);
      timer = setTimeout(refresh, intervalMs);
    };
    deadline = setTimeout(() => {
      if (!isCurrent()) return;
      request.abort();
      onError();
      schedule();
    }, timeoutMs);
    void read(request.signal).then((value) => {
      if (isCurrent() && !request.signal.aborted) publish(value);
    }, () => {
      if (isCurrent() && !request.signal.aborted) onError();
    }).finally(() => {
      if (!request.signal.aborted) schedule();
    });
  };
  refresh();
  return {
    refresh,
    stop() {
      stopped = true;
      revision += 1;
      clearTimeout(timer);
      clearTimeout(deadline);
      controller?.abort();
    },
  };
}
