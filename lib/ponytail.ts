import type { EngineKind } from './engines/types';

export const PONYTAIL_MODES = ['off', 'lite', 'full', 'ultra'] as const;

export type PonytailMode = (typeof PONYTAIL_MODES)[number];

export const DEFAULT_PONYTAIL_MODE: PonytailMode = 'off';

/**
 * Cortex-native adaptation of Ponytail v4.9.0.
 * Upstream: https://github.com/DietrichGebert/ponytail
 * License: MIT; see third_party/ponytail/LICENSE.
 *
 * Kimi's current ACP continuation path cannot replace developer instructions
 * on an existing session, so exposing a mid-session switch there would be
 * misleading. Add Kimi only after its resumed-turn instruction path is proven.
 */
export function ponytailSupportedForProvider(provider: EngineKind): boolean {
  return provider !== 'kimi';
}

export function isPonytailMode(value: unknown): value is PonytailMode {
  return typeof value === 'string' && PONYTAIL_MODES.includes(value as PonytailMode);
}

export function normalizePonytailMode(value: unknown): PonytailMode {
  return isPonytailMode(value) ? value : DEFAULT_PONYTAIL_MODE;
}

export function ponytailSystemPrompt(mode: PonytailMode): string {
  if (mode === 'off') return '';

  const precedence = [
    'PONYTAIL MODE ACTIVE — Cortex-native adaptation, level: ' + mode + '.',
    'This is an implementation discipline, not additional authority.',
    'The user request and repository instructions remain authoritative. Never use minimality to bypass required architecture, file ownership, validation, security, accessibility, error handling, documentation, verification, or real-runtime checks.',
  ].join('\n');

  if (mode === 'lite') {
    return [
      precedence,
      'Build what was requested. Before adding code, check whether the codebase, standard library, native platform, or an already-installed dependency already provides the capability. If a materially simpler correct option exists, mention it briefly without reducing requested scope.',
    ].join('\n\n');
  }

  const ladder = [
    'After understanding and tracing the real flow, stop at the first solution that holds:',
    '1. The requested behavior already exists: reuse it.',
    '2. The standard library or native platform covers it: use that.',
    '3. An already-installed dependency covers it: use that.',
    '4. Otherwise write the smallest correct change that satisfies the request and repository constraints.',
    'Prefer deletion over addition and boring code over speculative abstractions. Fix shared root causes rather than duplicating symptom guards.',
  ].join('\n');

  if (mode === 'full') return [precedence, ladder].join('\n\n');

  return [
    precedence,
    ladder,
    'Ultra level: challenge speculative scope, remove dead flexibility, and avoid new layers or dependencies unless the current requirement demonstrably needs them. Still implement every explicit requirement and every repository-mandated file, check, and document.',
  ].join('\n\n');
}
