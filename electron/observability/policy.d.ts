import type { ErrorEvent } from '@sentry/nextjs';
export function sanitizeEvent(event: unknown, metadata?: Record<string, unknown>): ErrorEvent | null;
export function exceptionEvent(error: unknown, metadata?: Record<string, unknown>): ErrorEvent;
export function routeTemplate(raw: unknown): string | null;
export function codeFile(raw: unknown): string | null;
export function safeCode(raw: unknown): string | null;
