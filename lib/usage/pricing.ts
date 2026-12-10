import BigNumber from 'bignumber.js';
import type { ModelPrice, UsageTokenBuckets } from './types';

type ModelPriceResolver = ModelPrice | ((tokens?: UsageTokenBuckets) => ModelPrice) | null;

const USD_API_DECIMAL_PLACES = 12;

function decimalProduct(value: number, multiplier: number): number {
  return new BigNumber(value).multipliedBy(multiplier).toNumber();
}

function promptTokens(tokens?: UsageTokenBuckets): number {
  return (tokens?.input || 0) + (tokens?.cacheRead || 0)
    + (tokens?.cacheWrite5m || 0) + (tokens?.cacheWrite1h || 0);
}

function anthropic(input: number, output: number): ModelPrice {
  return {
    input,
    output,
    cacheRead: decimalProduct(input, 0.1),
    cacheWrite5m: decimalProduct(input, 1.25),
    cacheWrite1h: decimalProduct(input, 2),
  };
}

function openai(
  input: number,
  cachedInput: number,
  output: number,
  cacheWriteMultiplier = 0,
  longCacheWriteMultiplier = cacheWriteMultiplier,
): ModelPrice {
  return {
    input,
    output,
    cacheRead: cachedInput,
    cacheWrite5m: decimalProduct(input, cacheWriteMultiplier),
    cacheWrite1h: decimalProduct(input, longCacheWriteMultiplier),
  };
}

function gemini(input: number, cachedInput: number, output: number): ModelPrice {
  return {
    input,
    output,
    cacheRead: cachedInput,
    cacheWrite5m: 0,
    cacheWrite1h: 0,
  };
}

function claudeSonnet5Price(): ModelPrice {
  // The introductory price became permanent; the September increase was cancelled.
  return anthropic(2, 10);
}

function openaiLongContextPrice(
  input: number,
  cachedInput: number,
  output: number,
  longCacheWriteMultiplier = 1.25,
): (tokens?: UsageTokenBuckets) => ModelPrice {
  return (tokens) => {
    return promptTokens(tokens) > 272_000
      ? openai(decimalProduct(input, 2), decimalProduct(cachedInput, 2), decimalProduct(output, 1.5), 1.25, longCacheWriteMultiplier)
      : openai(input, cachedInput, output, 1.25, longCacheWriteMultiplier);
  };
}

function gemini31ProPrice(tokens?: UsageTokenBuckets): ModelPrice {
  return promptTokens(tokens) > 200_000 ? gemini(4, 0.4, 18) : gemini(2, 0.2, 12);
}

function claudeHaiku55Price(tokens?: UsageTokenBuckets): ModelPrice {
  // https://platform.claude.com/docs/en/models/haiku-5-5/overview
  // Every input bucket counts toward the per-request 100K prompt threshold.
  return promptTokens(tokens) > 100_000 ? anthropic(0.5, 2.5) : anthropic(0.1, 0.5);
}

const openaiMini = openai(0.25, 0.025, 2);
// Google Gemini API introductory Standard rate through 2026-12-31. Antigravity
// transcripts use display names with a thinking level suffix rather than API IDs.
// https://ai.google.dev/gemini-api/docs/pricing
const geminiFlashIntro = gemini(0.75, 0.075, 3.75);
const metaMuseSparkStandard = openai(1.25, 0.15, 4.25);
const metaMuseSparkContributor = openai(0.10, 0.002, 0.20);

const MODEL_PRICE_ROWS: Array<[string, ModelPriceResolver]> = [
  ['gemini-3.8-flash', geminiFlashIntro],
  ['gemini 3.8 flash', geminiFlashIntro],
  ['gemini-3.7-flash', geminiFlashIntro],
  ['gemini 3.7 flash', geminiFlashIntro],
  ['gemini-3.6-flash', geminiFlashIntro],
  ['gemini 3.6 flash', geminiFlashIntro],
  ['gemini-3.5-flash', gemini(1.5, 0.15, 9)],
  ['gemini 3.5 flash', gemini(1.5, 0.15, 9)],
  ['gemini-3.1-pro', gemini31ProPrice],
  ['gemini 3.1 pro', gemini31ProPrice],
  // Gemini 4 Argon launch rate through 2026-11-30; Google doubles it to
  // $4 input / $20 output / $0.20 cache read from 2026-12-01, so revisit then.
  // https://ai.google.dev/gemini-api/docs/pricing
  ['gemini-4-argon', gemini(2, 0.1, 10)],
  ['gemini 4 argon', gemini(2, 0.1, 10)],

  // Official tables verified 2026-09-23:
  // https://platform.claude.com/docs/en/about-claude/pricing
  // https://platform.claude.com/docs/en/models/opus-5-5/overview
  // https://developers.openai.com/api/docs/pricing
  ['claude-fable-5-1', { ...anthropic(10, 50), cacheRead: 0.25 }],
  ['claude-mythos-5-1', { ...anthropic(10, 50), cacheRead: 0.25 }],
  ['claude-fable-5', anthropic(10, 50)],
  ['claude-mythos-5', anthropic(10, 50)],
  ['claude-opus-5-5', { ...anthropic(4, 20), cacheRead: 0.2 }],
  ['claude-opus-5', anthropic(5, 25)],
  ['claude-opus-4-8', anthropic(5, 25)],
  ['claude-opus-4-7', anthropic(5, 25)],
  ['claude-opus-4-6', anthropic(5, 25)],
  ['claude-opus-4-5', anthropic(5, 25)],
  ['claude-opus-4-1', anthropic(15, 75)],
  ['claude-sonnet-5', claudeSonnet5Price],
  ['claude-sonnet-4-6', anthropic(3, 15)],
  ['claude-sonnet-4-5', anthropic(3, 15)],
  ['claude-sonnet-4', anthropic(3, 15)],
  ['claude-haiku-5-5', claudeHaiku55Price],
  ['claude-haiku-4-5', anthropic(1, 5)],
  ['claude-haiku-3-5', anthropic(0.8, 4)],

  // Meta Model API prices, in USD per 1M tokens. Contributor pricing is a
  // separate model SKU: inputs and outputs may be used to improve Meta models.
  ['muse-spark-1.2-contributor', metaMuseSparkContributor],
  ['muse-spark-1.3-contributor', metaMuseSparkContributor],
  ['muse-spark-1.3', metaMuseSparkStandard],
  ['muse-spark-1.2', metaMuseSparkStandard],
  ['muse-spark-1.1', metaMuseSparkStandard],

  // Verified 2026-10-26: 30m writes are 1.25x input; 12h writes are 2.5x.
  // https://developers.openai.com/api/docs/models/gpt-6.1-sol
  // GPT-6.2 Sol keeps GPT-6.1 Sol's rates; verified 2026-11-19 against the
  // official pricing page and corroborating launch coverage (Standard
  // short-context: $2 input, $0.10 cached input, $10 output per 1M tokens).
  // https://developers.openai.com/api/docs/pricing
  ['gpt-6.2-sol', openaiLongContextPrice(2, 0.1, 10, 2.5)],
  ['gpt-6.1-sol', openaiLongContextPrice(2, 0.1, 10, 2.5)],
  ['gpt-6-astra', openaiLongContextPrice(10, 1, 50)],
  ['gpt-6-sol', openaiLongContextPrice(2, 0.2, 10)],
  ['gpt-6-luna', openaiLongContextPrice(0.1, 0.01, 0.5)],
  ['gpt-5.6-terra', openaiLongContextPrice(2, 0.2, 12)],
  ['gpt-5.6-luna', openaiLongContextPrice(0.2, 0.02, 1.2)],
  ['gpt-5.6-sol', openaiLongContextPrice(4, 0.4, 20)],
  ['gpt-5.6', openaiLongContextPrice(4, 0.4, 20)],
  ['gpt-5.5-pro', openai(30, 0, 180)],
  ['gpt-5.5-spark', null],
  ['gpt-5.5-mini', null],
  ['gpt-5.5-nano', null],
  ['gpt-5.5', openai(5, 0.5, 30)],
  ['gpt-5.4-mini', openai(0.75, 0.075, 4.5)],
  ['gpt-5.4-nano', openai(0.2, 0.02, 1.25)],
  ['gpt-5.4-pro', openai(30, 0, 180)],
  ['gpt-5.4-spark', null],
  ['gpt-5.4', openai(2.5, 0.25, 15)],
  ['gpt-5.3-codex-spark', openai(1.75, 0.175, 14)],
  ['gpt-5.3-codex-nano', null],
  ['gpt-5.3-codex-mini', openaiMini],
  ['gpt-5.3-codex', openai(1.75, 0.175, 14)],
  ['gpt-5.3-spark', null],
  ['gpt-5.3-mini', null],
  ['gpt-5.3-nano', null],
  ['gpt-5.3', openai(1.75, 0.175, 14)],
  ['gpt-5.2-codex-spark', null],
  ['gpt-5.2-codex-nano', null],
  ['gpt-5.2-codex-mini', openaiMini],
  ['gpt-5.2-codex', openai(1.25, 0.125, 10)],
  ['gpt-5.1-codex-max', openai(1.25, 0.125, 10)],
  ['gpt-5.1-codex-spark', null],
  ['gpt-5.1-codex-nano', null],
  ['gpt-5.1-codex-mini', openaiMini],
  ['gpt-5.1-codex', openai(1.25, 0.125, 10)],
  ['gpt-5-codex-spark', null],
  ['gpt-5-codex-nano', null],
  ['gpt-5-codex-mini', openaiMini],
  ['gpt-5-codex', openai(1.25, 0.125, 10)],
  ['gpt-5-spark', null],
  ['gpt-5-nano', null],
  ['gpt-5-mini', openaiMini],
  ['gpt-5', openai(1.25, 0.125, 10)],
];

const MODEL_PRICES = MODEL_PRICE_ROWS.sort((a, b) => b[0].length - a[0].length);

export function priceForModel(model: string, tokens?: UsageTokenBuckets): ModelPrice | null {
  const normalized = model.trim().toLowerCase().replace(/^(claude-[a-z]+-\d+)\.(\d+)/, '$1-$2');
  const match = MODEL_PRICES.find(([prefix]) => normalized === prefix
    || (normalized.startsWith(prefix) && /^[\s(:@-]/.test(normalized.slice(prefix.length, prefix.length + 1))));
  if (!match) return null;
  const price = match[1];
  return typeof price === 'function' ? price(tokens) : price;
}

export function eventCostUsd(model: string, tokens: UsageTokenBuckets): number | null {
  const cost = eventCostUsdExact(model, tokens);
  return cost == null ? null : costUsdToNumber(cost);
}

export function eventCostUsdExact(model: string, tokens: UsageTokenBuckets): BigNumber | null {
  const price = priceForModel(model, tokens);
  if (!price) return null;
  return new BigNumber(tokens.input).multipliedBy(price.input)
    .plus(new BigNumber(tokens.output).multipliedBy(price.output))
    .plus(new BigNumber(tokens.cacheRead).multipliedBy(price.cacheRead))
    .plus(new BigNumber(tokens.cacheWrite5m).multipliedBy(price.cacheWrite5m))
    .plus(new BigNumber(tokens.cacheWrite1h).multipliedBy(price.cacheWrite1h))
    .dividedBy(1_000_000);
}

/** Convert once at an API/UI boundary; all multiplication and accumulation stays decimal-exact. */
export function costUsdToNumber(cost: BigNumber): number {
  return Number(cost.toFixed(USD_API_DECIMAL_PLACES));
}
