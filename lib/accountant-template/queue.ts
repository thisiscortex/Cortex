const shared = globalThis as typeof globalThis & { accountantReports?: Map<string, Promise<unknown>> };
const reportQueues = (shared.accountantReports ??= new Map());

export function withReportState<T>(accountId: string, run: () => Promise<T>): Promise<T> {
  const current = (reportQueues.get(accountId) ?? Promise.resolve()).catch(() => {}).then(run);
  reportQueues.set(accountId, current);
  return current;
}
