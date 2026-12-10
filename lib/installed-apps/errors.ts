export class InstalledAppError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = 'InstalledAppError';
  }
}

export function installedAppFail(message: string, code: string, status = 400): never {
  throw new InstalledAppError(message, code, status);
}
