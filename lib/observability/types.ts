export interface ReportingStatus {
  schemaVersion: 1;
  configured: boolean;
  enabled: boolean;
  active: boolean;
  environment: string;
  nativeDumps: false;
}
export interface ReportingBridge {
  status(): Promise<ReportingStatus | null>;
  setEnabled(enabled: boolean): Promise<ReportingStatus>;
  submit(event: unknown): Promise<boolean>;
}
export function reportingBridge(): ReportingBridge | null {
  if (typeof window === 'undefined') return null;
  const desktop = window as unknown as { claudeSessions?: { observability?: ReportingBridge }; cortexReporting?: ReportingBridge };
  return desktop.claudeSessions?.observability ?? desktop.cortexReporting ?? null;
}
