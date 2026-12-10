export type BrowserDomPoint = { x: number; y: number };
export type BrowserDomViewport = { width: number; height: number };

export const DEFAULT_ELEMENT_QUERY_LIMIT: number;
export const DEFAULT_WAIT_TIMEOUT_MS: number;
export const MAX_ELEMENT_QUERY_LIMIT: number;
export const MAX_WAIT_TIMEOUT_MS: number;

export function clampFocusPoint(
  point: Partial<BrowserDomPoint> | null | undefined,
  viewport?: Partial<BrowserDomViewport> | null,
): BrowserDomPoint;
export function elementQueryLimit(value: unknown): number;
export function elementRef(epoch: unknown, index: unknown): string;
export function parseElementRef(value: unknown): { epoch: number; index: number } | null;
export function waitTimeoutMs(value: unknown): number;
export function evaluateBrowserDomOperation(input: Record<string, any>): Promise<any>;
