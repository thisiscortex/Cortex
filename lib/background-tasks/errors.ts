export class BackgroundTaskError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}
