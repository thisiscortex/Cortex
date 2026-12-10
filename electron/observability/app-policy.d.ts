export interface AppExitClassification {
  operation: 'process_exit' | 'process_crash';
  reason: 'crashed' | 'killed' | 'abnormal-exit';
  exit_code?: number;
  category?: 'operational';
}
export function sanitizeAppEvent(event: unknown, metadata?: Record<string, unknown>): Record<string, unknown> | null;
export function appRelease(clean: { tags: Record<string, string> }): string;
export function classifyExit(code: number | null, signal: string | null): AppExitClassification | null;
export const APP_ID: RegExp;
export const APP_VERSION: RegExp;
