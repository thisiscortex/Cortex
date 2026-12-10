import { randomUUID } from 'crypto';
import {
  boundedComputerUseCode,
  computerUseInput,
  computerUseVerdict,
  type ComputerUsePresentation,
} from './computer-use-presentation';
import {
  COMPUTER_USE_PREVIEW_MAX_BYTES,
  cacheComputerUsePreview,
} from './computer-use-preview-cache';
import { reportServerError } from './observability/server';
import { beginFeatureRecord, featureStage, finishFeatureRecord } from './self-debug/feature-store';

const MAX_METADATA_TEXT_CHARS = 64 * 1024;
const MAX_FLATTENED_RESULT_CHARS = Math.ceil(COMPUTER_USE_PREVIEW_MAX_BYTES / 3) * 4 + 128 * 1024;
const MAX_CONTENT_BLOCKS = 8;

interface MaterializeComputerUseResultInput {
  input: unknown;
  content: unknown;
  failed?: boolean;
  source?: 'claude' | 'codex';
}

interface NormalizedContent {
  blocks: unknown[];
  failed: boolean;
  shape: 'native' | 'flattened';
}

function directContentBlocks(content: unknown): unknown[] {
  if (Array.isArray(content)) return content.slice(0, MAX_CONTENT_BLOCKS);
  return typeof content === 'string' ? [{ type: 'text', text: content }] : [];
}

/**
 * Current app-server code mode may flatten the exact MCP CallToolResult into
 * one text block (`{"content":[image,text],"isError":false}`). Accept only
 * that bounded envelope here, after the producer has already proved the exact
 * computer_control.computer_use identity. This is not a generic tool-output
 * JSON path.
 */
function normalizeContent(content: unknown): NormalizedContent {
  const direct = directContentBlocks(content);
  if (direct.length !== 1) return { blocks: direct, failed: false, shape: 'native' };
  const only = direct[0];
  if (!only || typeof only !== 'object') return { blocks: direct, failed: false, shape: 'native' };
  const record = only as Record<string, unknown>;
  if (record.type !== 'text' || typeof record.text !== 'string' || record.text.length > MAX_FLATTENED_RESULT_CHARS) {
    return { blocks: direct, failed: false, shape: 'native' };
  }
  try {
    const parsed = JSON.parse(record.text) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !Array.isArray(parsed.content)) {
      return { blocks: direct, failed: false, shape: 'native' };
    }
    if (Object.keys(parsed).some((key) => !['content', 'isError', 'structuredContent', '_meta'].includes(key))) {
      return { blocks: direct, failed: false, shape: 'native' };
    }
    if (parsed.content.length < 1 || parsed.content.length > MAX_CONTENT_BLOCKS) {
      return { blocks: direct, failed: false, shape: 'native' };
    }
    return { blocks: parsed.content, failed: parsed.isError === true, shape: 'flattened' };
  } catch {
    return { blocks: direct, failed: false, shape: 'native' };
  }
}

function metadata(blocks: readonly unknown[]): Record<string, unknown> | null {
  for (const block of blocks) {
    if (!block || typeof block !== 'object') continue;
    const candidate = block as Record<string, unknown>;
    if (candidate.type !== 'text' || typeof candidate.text !== 'string' || candidate.text.length > MAX_METADATA_TEXT_CHARS) continue;
    try {
      const parsed = JSON.parse(candidate.text);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    } catch {
      // Ordinary text tool results are not presentation metadata.
    }
  }
  return null;
}

function image(blocks: readonly unknown[]): { data: string; mimeType: string } | null {
  for (const block of blocks) {
    if (!block || typeof block !== 'object') continue;
    const candidate = block as Record<string, unknown>;
    if (candidate.type === 'image' && typeof candidate.data === 'string' && typeof candidate.mimeType === 'string') {
      return { data: candidate.data, mimeType: candidate.mimeType };
    }
  }
  return null;
}

export function computerUsePreviewEnabled(): boolean {
  return process.env.CORTEX_COMPUTER_USE_PREVIEW === '1';
}

export function materializeComputerUseResult({
  input,
  content,
  failed = false,
  source,
}: MaterializeComputerUseResultInput): ComputerUsePresentation | null {
  const parsedInput = computerUseInput(input);
  const normalized = normalizeContent(content);
  const parsedMetadata = metadata(normalized.blocks);
  const metadataInput = computerUseInput(parsedMetadata);
  const identity = metadataInput ?? parsedInput;
  if (!identity) return null;

  const verdict = computerUseVerdict(parsedMetadata?.verdict);
  const code = boundedComputerUseCode(parsedMetadata?.code);
  const imageBlock = identity.action === 'capture' ? image(normalized.blocks) : null;
  let preview = null as ReturnType<typeof cacheComputerUsePreview>;
  let cacheFailed = false;
  if (imageBlock) {
    try {
      preview = cacheComputerUsePreview(imageBlock.data, imageBlock.mimeType);
    } catch (error) {
      cacheFailed = true;
      reportServerError(error, {
        operation: 'background',
        category: 'defect',
        provider: source,
        code: 'computer_use_preview_cache_failed',
      });
    }
    if (!preview && !cacheFailed) {
      const validationError = Object.assign(new Error('Computer-use preview image validation failed.'), {
        code: 'computer_use_preview_invalid_image',
      });
      reportServerError(validationError, {
        operation: 'background',
        category: 'defect',
        provider: source,
        code: validationError.code,
      });
    }
  }
  const phase = failed || normalized.failed ? 'failed' : 'completed';
  let diagnostic: { incidentId: string; operationId: string } | undefined;
  if (identity.action === 'capture' && identity.mode !== 'ax') {
    const operationId = randomUUID();
    const record = beginFeatureRecord({ feature: 'computer-use-preview', operationId }, 'capture-preview');
    featureStage(record, 'provider_result', {
      source: source ?? 'unknown', action: identity.action, mode: identity.mode ?? null,
      phase, code: code ?? null, resultShape: normalized.shape, hasImage: !!imageBlock,
    });
    if (imageBlock) featureStage(record, 'image_projection', {
      mimeType: imageBlock.mimeType, byteLength: preview?.byteLength ?? null,
      cached: !!preview, code: preview ? null : cacheFailed ? 'computer_use_preview_cache_failed' : 'computer_use_preview_invalid_image',
    });
    else featureStage(record, 'image_missing', { code: code ?? 'computer_use_preview_image_missing' });
    finishFeatureRecord(record, preview && phase === 'completed' ? 'succeeded' : 'failed', {
      code: preview ? null : cacheFailed ? 'computer_use_preview_cache_failed'
        : imageBlock ? 'computer_use_preview_invalid_image' : code ?? 'computer_use_preview_image_missing',
      cached: !!preview,
    });
    diagnostic = { incidentId: record.incidentId, operationId };
  }

  return {
    ...identity,
    phase,
    ...(verdict ? { verdict } : {}),
    ...(code ? { code } : {}),
    ...(preview ? { preview } : {}),
    ...(diagnostic ? { diagnostic } : {}),
  };
}
