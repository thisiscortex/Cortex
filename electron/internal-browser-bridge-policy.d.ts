export interface BrowserBridgeConfig {
  promptTemplate: string;
  responseSchema: Record<string, unknown> | null;
  allowCapture: boolean;
  minIntervalSec: number;
  ratePerHour: number;
  maxPending: number;
  timeoutSec: number;
  maxVarsBytes: number;
}

export interface BrowserBridgeTarget {
  provider: string;
  slug: string;
  sessionId: string;
  uploadsDir: string;
}

export class BridgePolicyError extends Error {
  status: number;
  code: string;
}

export const BRIDGE_LIMITS: Readonly<Record<string, { min: number; max: number; default: number }>>;
export function normalizeBridgeConfig(value: unknown): BrowserBridgeConfig;
export function assertResponseSchema(schema: unknown): void;
export function validateAgainstSchema(schema: Record<string, unknown>, value: unknown, path?: string): string[];
export function bridgeApprovalSummary(config: BrowserBridgeConfig, target: BrowserBridgeTarget | null): string;
export function normalizePageRequest(raw: unknown, config: BrowserBridgeConfig): unknown;
export function buildBridgePrompt(input: unknown): string;
export function buildRepairPrompt(input: unknown): string;
export function extractJsonAnswer(text: string): { ok: true; value: unknown } | { ok: false };
export function parseBridgeAnswer(config: BrowserBridgeConfig, text: string): { ok: boolean; data?: unknown; problems?: string[] };
