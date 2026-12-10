import { randomUUID } from 'node:crypto';
import { AppAgUiError, type AppAgUiRunner } from '@/lib/appstore/ag-ui/contract';
import { appAgUiRuntime } from '@/lib/appstore/ag-ui/runtime';
import { AiTraderInferenceError } from '@/lib/ai-trader-inference/errors';
import { INSTALLED_APP_ICON_SYMBOLS, type InstalledAppSnapshot } from './types';
import { InstalledAppError } from './errors';
import { normalizeInstalledAppIcon } from './schema';

export function installedAppIconSummary(snapshot: InstalledAppSnapshot): string {
  const html = snapshot.html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
  const labels = [
    ...[...html.matchAll(/<(?:title|h1|h2|h3|button|nav)\b[^>]*>([\s\S]*?)<\/(?:title|h1|h2|h3|button|nav)>/gi)].map((match) => match[1]),
    ...[...html.matchAll(/\b(?:aria-label|title)\s*=\s*["']([^"']+)["']/gi)].map((match) => match[1]),
    ...[...html.matchAll(/<meta\b[^>]*name\s*=\s*["']description["'][^>]*content\s*=\s*["']([^"']+)["'][^>]*>/gi)].map((match) => match[1]),
  ];
  return labels.join(' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(?:nbsp|#160);/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 3_000);
}

function luminance(color: string): number {
  const channels = [1, 3, 5].map((offset) => Number.parseInt(color.slice(offset, offset + 2), 16) / 255)
    .map((value) => value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrast(left: string, right: string): number {
  const [bright, dark] = [luminance(left), luminance(right)].sort((a, b) => b - a);
  return (bright + 0.05) / (dark + 0.05);
}

function inferenceStatus(error: AiTraderInferenceError): number {
  if (error.kind === 'quota_exhausted') return 429;
  if (error.kind === 'input_too_large') return 413;
  if (error.kind === 'policy_blocked') return 403;
  if (error.kind === 'missing' || error.kind === 'signed_out' || error.kind === 'unsupported_model') return 409;
  if (error.kind === 'timeout') return 504;
  if (error.kind === 'cancelled') return 408;
  if (error.kind === 'invalid_output' || error.kind === 'schema_unsupported' || error.kind === 'tool_attempted') return 502;
  return 503;
}

export async function generateInstalledAppIcon(input: {
  title: string;
  snapshot: InstalledAppSnapshot;
  signal: AbortSignal;
  runner?: AppAgUiRunner;
}) {
  const runner = input.runner || appAgUiRuntime;
  let result;
  try {
    result = await runner.run({
      threadId: `installed-app-icon-${randomUUID()}`,
      runId: `icon-${randomUUID()}`,
      messages: [{
        role: 'user',
        content: JSON.stringify({
          title: input.title,
          visibleAppText: installedAppIconSummary(input.snapshot),
          instruction: 'Design a distinctive desktop app icon. Prefer a semantic motif over letters. Use two high-contrast hex colors and at most two fallback letters.',
        }),
      }],
      tools: [{
        name: 'design_app_icon',
        description: 'Return the visual specification for the installed desktop app icon. This proposes design data only and executes nothing.',
        parameters: {
          type: 'object',
          additionalProperties: false,
          required: ['background', 'accent', 'glyph', 'symbol'],
          properties: {
            background: { type: 'string', description: 'Six-digit hex background color such as #3b2e7e.' },
            accent: { type: 'string', description: 'Six-digit high-contrast foreground/accent color such as #ffffff.' },
            glyph: { type: 'string', description: 'One or two fallback letters or digits.' },
            symbol: { type: 'string', enum: ['spark', 'wallet', 'chart', 'orbit', 'grid', 'pulse', 'shield', 'code', 'letters'] },
          },
        },
      }],
    }, input.signal);
  } catch (error) {
    if (error instanceof AppAgUiError) throw new InstalledAppError(error.message, error.code, error.status);
    if (error instanceof AiTraderInferenceError) {
      throw new InstalledAppError(error.message, `installed_app_icon_${error.kind}`, inferenceStatus(error));
    }
    throw new InstalledAppError(
      'The Cortex AI provider could not generate the app icon. Check the provider selected in Cortex and retry.',
      'installed_app_icon_provider_error',
      503,
    );
  }
  const calls = result.toolCalls.filter((call) => call.name === 'design_app_icon');
  if (calls.length !== 1) {
    throw new InstalledAppError('The selected model did not return one app icon design.', 'installed_app_icon_invalid_output', 502);
  }
  const raw = calls[0].arguments;
  if (!/^#[a-f0-9]{6}$/i.test(String(raw.background || ''))
    || !/^#[a-f0-9]{6}$/i.test(String(raw.accent || ''))
    || !INSTALLED_APP_ICON_SYMBOLS.includes(raw.symbol as never)) {
    throw new InstalledAppError('The selected model returned an invalid app icon design.', 'installed_app_icon_invalid_output', 502);
  }
  let icon = normalizeInstalledAppIcon(raw, input.title);
  if (contrast(icon.background, icon.accent) < 3) {
    const white = contrast(icon.background, '#ffffff');
    const black = contrast(icon.background, '#111111');
    icon = { ...icon, accent: white >= black ? '#ffffff' : '#111111' };
  }
  return {
    icon,
    selection: result.selection,
  };
}
