#!/usr/bin/env node
/**
 * AI Trader MCP server (stdio).
 *
 * The active Cortex model performs the chart reasoning. This server only
 * exposes a narrow native control plane and a two-phase real-order workflow;
 * it never asks the bundled AI-provider clients for an API key.
 */
import '../action-log/tap.mjs';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const BRIDGE_URL = process.env.AI_TRADER_BRIDGE_URL || '';
const BRIDGE_TOKEN = process.env.AI_TRADER_BRIDGE_TOKEN || '';
const MAX_RESPONSE_CHARS = 24_000;

if (!BRIDGE_URL || !BRIDGE_TOKEN) {
  console.error('AI_TRADER_BRIDGE_URL and AI_TRADER_BRIDGE_TOKEN are required');
  process.exit(1);
}

const TOOLS = [
  {
    name: 'status',
    description:
      'Read AI Trader installation/configuration, selected coins, jobs, balances, open positions, and acknowledged orders. Call this before trading and after any execution; never claim a trade completed without this readback.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'get_config',
    description:
      'Read the active AI Trader control-plane state, including the current inference configuration, prompt summary, and native control metadata. This is read-only.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'list_providers',
    description:
      'List the live AI Trader providers and their readiness state. Use this before selecting or testing a provider.',
    inputSchema: {
      type: 'object',
      properties: {
        force: { type: 'boolean', description: 'Bypass cached readiness results.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'list_provider_models',
    description:
      'List the live model catalog for one AI Trader provider. This is read-only and should be used before choosing a model.',
    inputSchema: {
      type: 'object',
      properties: {
        provider: { type: 'string' },
        force: { type: 'boolean', description: 'Bypass cached readiness results.' },
      },
      required: ['provider'],
      additionalProperties: false,
    },
  },
  {
    name: 'update_config',
    description:
      'Update AI Trader control-plane config or the app-local trading form. Do not use this for real exchange mutations. Show the current values and intended changes before saving.',
    inputSchema: {
      type: 'object',
      properties: {
        inferenceSource: { type: 'string', enum: ['api_key', 'cortex_cli'] },
        provider: { type: ['string', 'null'] },
        model: { type: 'string' },
        reasoning: { type: 'string' },
        timeoutMs: { type: 'number' },
        includeCharts: { type: 'boolean' },
        executionMode: { type: 'string', enum: ['analysis_only', 'confirm_each_trade'] },
        acceptDisclosure: { type: 'boolean' },
        reset: { type: 'boolean' },
        defaultAmount: { type: 'number' },
        defaultLeverage: { type: 'number' },
        minimumConfidence: { type: 'number' },
        isLimitOrder: { type: 'boolean' },
        tradingViewUrl: { type: 'string' },
        useBtcContext: { type: 'boolean' },
        selectedSymbols: {
          type: 'array',
          items: { type: 'string' },
          uniqueItems: true,
        },
      },
      additionalProperties: true,
    },
  },
  {
    name: 'update_prompts',
    description:
      'Update AI Trader prompt text and prompt flags. This is a native app-local write and is not a trade authorization. Keep the change summary concise; do not echo the whole prompt back to the user.',
    inputSchema: {
      type: 'object',
      properties: {
        firstPrompt: { type: 'string' },
        reCheckPrompt: { type: 'string' },
        reCheckPromptLimit: { type: ['string', 'number'] },
        qualityCheckPrompt: { type: 'string' },
        firstPromptImagesIds: { type: 'array', items: { type: 'string' } },
        recheckPromptImagesIds: { type: 'array', items: { type: 'string' } },
        isSkipRecheck: { type: 'boolean' },
        isUseQualityCheck: { type: 'boolean' },
        isUseBtcUrl: { type: 'boolean' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'select_provider',
    description:
      'Select the active AI Trader provider and optionally run a live provider test. If the provider is signed out, return the login hint rather than a generic failure.',
    inputSchema: {
      type: 'object',
      properties: {
        provider: { type: 'string' },
        model: { type: 'string' },
        reasoning: { type: 'string' },
        test: { type: 'boolean', description: 'Run the live provider test after saving the selection. Defaults to true.' },
      },
      required: ['provider'],
      additionalProperties: false,
    },
  },
  {
    name: 'test_provider',
    description:
      'Run the live provider test for one AI Trader provider/model pair. This is read-only and should surface provider login hints when available.',
    inputSchema: {
      type: 'object',
      properties: {
        provider: { type: 'string' },
        model: { type: 'string' },
      },
      required: ['provider'],
      additionalProperties: false,
    },
  },
  {
    name: 'configure_coin_list',
    description:
      'Select 1-8 exchange symbols and open their TradingView charts. This does not place orders. Convert casual coin names to an exact supported pair using status (for example BTC may be BTC/USDC:USDC or BTC/USDT:USDT).',
    inputSchema: {
      type: 'object',
      properties: {
        symbols: {
          type: 'array',
          minItems: 1,
          maxItems: 8,
          uniqueItems: true,
          items: { type: 'string', pattern: '^[A-Z0-9._-]{1,24}/(?:USDT|USDC)(?::(?:USDT|USDC))?$' },
        },
        openCharts: { type: 'boolean', description: 'Defaults to true.' },
      },
      required: ['symbols'],
      additionalProperties: false,
    },
  },
  {
    name: 'search_pairs',
    description:
      'Search the configured exchange pair list by casual coin ticker/name fragment before configuring a coin list (for example BTC, ETH, SOL). This has no trading side effect.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', minLength: 1, maxLength: 24 },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
    {
      name: 'capture_charts',
      description:
      'Capture the selected TradingView charts for analysis by the current Cortex model. The client opens or reuses one dedicated tab per symbol and changes timeframe in place before capturing, so no external AI-provider API key is used. Inspect every returned image before preparing a trade.',
      inputSchema: {
      type: 'object',
      properties: {
        symbols: {
          type: 'array',
          minItems: 1,
          maxItems: 8,
          uniqueItems: true,
          items: { type: 'string' },
        },
        includeBtc: { type: 'boolean', description: 'Include the BTC market-context chart; defaults to true.' },
        timeframes: {
          type: 'array',
          minItems: 1,
          maxItems: 4,
          uniqueItems: true,
          items: { type: 'string' },
          description: 'Optional TradingView resolutions to capture, for example ["5", "15"].',
        },
      },
      required: ['symbols'],
      additionalProperties: false,
    },
  },
  {
    name: 'prepare_trade',
    description:
      'Validate and stage a proposed set of real orders after Cortex has inspected charts. This has no exchange side effect. It returns the exact amounts, leverage, TP/SL, and a short-lived plan token for explicit review.',
    inputSchema: {
      type: 'object',
      properties: {
        decisions: {
          type: 'array',
          minItems: 1,
          maxItems: 8,
          items: {
            type: 'object',
            properties: {
              symbol: { type: 'string' },
              side: { type: 'string', enum: ['buy', 'sell'] },
              amount: { type: 'number', exclusiveMinimum: 0, description: 'Order amount; defaults to native AI Trader configuration.' },
              leverage: { type: 'number', minimum: 1, maximum: 100, description: 'Defaults to native AI Trader configuration.' },
              entryPrice: { type: 'number', exclusiveMinimum: 0, description: 'Optional limit/reference price. Omit to use the exchange ticker.' },
              takeProfitPrice: { type: 'number', exclusiveMinimum: 0 },
              stopLossPrice: { type: 'number', exclusiveMinimum: 0 },
              confidence: { type: 'number', minimum: 0, maximum: 100 },
              rationale: { type: 'string', maxLength: 2000 },
            },
            required: ['symbol', 'side', 'takeProfitPrice', 'stopLossPrice', 'confidence', 'rationale'],
            additionalProperties: false,
          },
        },
      },
      required: ['decisions'],
      additionalProperties: false,
    },
  },
  {
    name: 'execute_prepared_trade',
    description:
      'PLACE REAL EXCHANGE ORDERS from a prepared plan. Call only when the current user message explicitly authorizes trading (not merely analysis or suggestions), after showing/reviewing the prepared summary. Requires the exact acknowledgement string and consumes the token before submission so an ambiguous timeout cannot be blindly retried.',
    inputSchema: {
      type: 'object',
      properties: {
        planToken: { type: 'string' },
        acknowledgement: { type: 'string', enum: ['EXECUTE_REAL_TRADES'] },
      },
      required: ['planToken', 'acknowledgement'],
      additionalProperties: false,
    },
  },
  {
    name: 'cancel_order',
    description:
      'Cancel a live exchange order. This is a real exchange mutation and requires explicit user acknowledgement plus a post-submit readback.',
    inputSchema: {
      type: 'object',
      properties: {
        orderId: { type: 'string' },
        symbol: { type: 'string' },
        acknowledgement: { type: 'string', enum: ['EXECUTE_REAL_TRADES'] },
      },
      required: ['orderId', 'symbol', 'acknowledgement'],
      additionalProperties: false,
    },
  },
  {
    name: 'close_position',
    description:
      'Close part or all of an open exchange position. This is a real exchange mutation and requires explicit user acknowledgement plus a post-submit readback.',
    inputSchema: {
      type: 'object',
      properties: {
        symbol: { type: 'string' },
        percentage: { type: 'number', minimum: 0, maximum: 100 },
        side: { type: 'string', enum: ['buy', 'sell'] },
        acknowledgement: { type: 'string', enum: ['EXECUTE_REAL_TRADES'] },
      },
      required: ['symbol', 'percentage', 'acknowledgement'],
      additionalProperties: false,
    },
  },
  {
    name: 'update_tp_sl',
    description:
      'Update take-profit/stop-loss orders for an open position. This is a real exchange mutation and requires explicit user acknowledgement plus a post-submit readback.',
    inputSchema: {
      type: 'object',
      properties: {
        symbol: { type: 'string' },
        acknowledgement: { type: 'string', enum: ['EXECUTE_REAL_TRADES'] },
      },
      required: ['symbol', 'acknowledgement'],
      additionalProperties: true,
    },
  },
  {
    name: 'stop',
    description:
      'Stop AI Trader scheduling. This does not close existing positions or cancel acknowledged exchange orders.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
];

async function bridge(action, payload = {}, timeoutMs = 120_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`AI Trader bridge timed out after ${timeoutMs}ms`)), timeoutMs);
  try {
    const response = await fetch(BRIDGE_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-cortex-ai-trader-token': BRIDGE_TOKEN,
      },
      body: JSON.stringify({ action, ...payload }),
      signal: controller.signal,
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body?.error || `AI Trader bridge returned HTTP ${response.status}`);
    return body;
  } finally {
    clearTimeout(timer);
  }
}

function textResult(value, isError = false) {
  let text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  if (text.length > MAX_RESPONSE_CHARS) text = `${text.slice(0, MAX_RESPONSE_CHARS)}\n… truncated`;
  return { content: [{ type: 'text', text }], ...(isError ? { isError: true } : {}) };
}

async function handleStatus() {
  const status = await bridge('ai-trader-status');
  return textResult(status);
}

async function handleGetConfig() {
  return textResult(await bridge('ai-trader-get-config'));
}

async function handleListProviders(args) {
  return textResult(await bridge('ai-trader-providers', { force: args?.force === true }));
}

async function handleListProviderModels(args) {
  const provider = String(args?.provider || '').trim();
  if (!provider) throw new Error('provider is required');
  return textResult(await bridge('ai-trader-provider-models', { provider, force: args?.force === true }));
}

async function handleUpdateConfig(args) {
  return textResult(await bridge('ai-trader-update-config', { ...args }));
}

async function handleUpdatePrompts(args) {
  return textResult(await bridge('ai-trader-update-prompts', { ...args }));
}

async function handleSelectProvider(args) {
  const provider = String(args?.provider || '').trim();
  if (!provider) throw new Error('provider is required');
  return textResult(await bridge('ai-trader-select-provider', {
    provider,
    model: typeof args?.model === 'string' ? args.model : '',
    reasoning: typeof args?.reasoning === 'string' ? args.reasoning : '',
    test: args?.test !== false,
  }));
}

async function handleTestProvider(args) {
  const provider = String(args?.provider || '').trim();
  if (!provider) throw new Error('provider is required');
  return textResult(await bridge('ai-trader-test-provider', {
    provider,
    model: typeof args?.model === 'string' ? args.model : '',
  }));
}

async function handleConfigure(args) {
  const result = await bridge('ai-trader-set-coins', {
    symbols: args?.symbols,
    openCharts: args?.openCharts !== false,
  });
  return textResult({
    ...result,
    next: args?.openCharts === false
      ? 'Coin list saved. Open/capture charts before preparing any trade.'
      : 'Charts opened. Wait for them to render, then call capture_charts.',
  });
}

async function handleSearchPairs(args) {
  const query = String(args?.query || '').trim().toUpperCase();
  if (!query) throw new Error('query is required');
  const status = await bridge('ai-trader-status');
  const pairs = (Array.isArray(status?.supportedPairs) ? status.supportedPairs : [])
    .filter((pair) => String(pair).toUpperCase().includes(query))
    .slice(0, 40);
  return textResult({ query, matches: pairs, totalShown: pairs.length, exchange: status.exchange });
}

async function handleCapture(args) {
  const result = await bridge('ai-trader-capture-charts', {
    symbols: args?.symbols,
    includeBtc: args?.includeBtc !== false,
    timeframes: args?.timeframes,
  }, 180_000);
  const captures = Array.isArray(result?.captures) ? result.captures : [];
  if (!captures.length) throw new Error('AI Trader returned no chart captures');
  const content = [{
    type: 'text',
    text: 'These are live AI Trader chart captures. Analyze each image with the current Cortex model; no separate AI-provider API key was used.',
  }];
  for (const capture of captures) {
    const raw = String(capture?.data || '');
    const data = raw.includes(',') ? raw.slice(raw.indexOf(',') + 1) : raw;
    if (!data) throw new Error(`Empty chart image for ${capture?.symbol || 'unknown symbol'}`);
    content.push({ type: 'text', text: `Chart: ${capture.symbol}${capture.timeframe ? ` ${capture.timeframe}` : ''}` });
    content.push({ type: 'image', data, mimeType: capture.mimeType || 'image/jpeg' });
  }
  return { content };
}

async function handlePrepare(args) {
  return textResult(await bridge('ai-trader-prepare-trades', { decisions: args?.decisions }));
}

async function handleExecute(args) {
  return textResult(await bridge('ai-trader-execute-prepared-trade', {
    planToken: args?.planToken,
    acknowledgement: args?.acknowledgement,
  }, 180_000));
}

async function handleCancelOrder(args) {
  return textResult(await bridge('ai-trader-cancel-order', {
    orderId: args?.orderId,
    symbol: args?.symbol,
    acknowledgement: args?.acknowledgement,
  }, 180_000));
}

async function handleClosePosition(args) {
  return textResult(await bridge('ai-trader-close-position', {
    symbol: args?.symbol,
    percentage: args?.percentage,
    side: args?.side,
    acknowledgement: args?.acknowledgement,
  }, 180_000));
}

async function handleUpdateTpSl(args) {
  return textResult(await bridge('ai-trader-update-tp-sl', {
    ...args,
  }, 180_000));
}

const server = new Server(
  { name: 'ai-trader', version: '1.0.0' },
  {
    capabilities: { tools: {} },
    instructions: [
      'AI Trader is a native Cortex app that connects to a configured crypto exchange and can place real orders.',
      'The current Cortex model is the analysis model: use configure_coin_list, capture_charts, and your own image reasoning; never request or invent a separate AI-provider API key.',
      'Call status first to learn configuration and current state. A user coin list can be configured and analyzed, but analysis alone is not authorization to place orders.',
      'Use get_config, list_providers, list_provider_models, update_config, update_prompts, select_provider, and test_provider only for explicit user-requested configuration changes; show the intended change before saving it.',
      'Treat cancel_order, close_position, and update_tp_sl as real exchange mutations. Require explicit user confirmation, then rely on the returned readback instead of assuming success.',
      'Real orders require prepare_trade followed by execute_prepared_trade only when the current user message explicitly asks to trade. Treat vague requests, hypothetical discussion, and portfolio questions as non-authorization.',
      'After execution, rely on returned native/exchange readback and never claim a fill that was not confirmed.',
    ].join(' '),
  },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params;
  try {
    if (name === 'status') return await handleStatus();
    if (name === 'get_config') return await handleGetConfig();
    if (name === 'list_providers') return await handleListProviders(args);
    if (name === 'list_provider_models') return await handleListProviderModels(args);
    if (name === 'update_config') return await handleUpdateConfig(args);
    if (name === 'update_prompts') return await handleUpdatePrompts(args);
    if (name === 'select_provider') return await handleSelectProvider(args);
    if (name === 'test_provider') return await handleTestProvider(args);
    if (name === 'search_pairs') return await handleSearchPairs(args);
    if (name === 'configure_coin_list') return await handleConfigure(args);
    if (name === 'capture_charts') return await handleCapture(args);
    if (name === 'prepare_trade') return await handlePrepare(args);
    if (name === 'execute_prepared_trade') return await handleExecute(args);
    if (name === 'cancel_order') return await handleCancelOrder(args);
    if (name === 'close_position') return await handleClosePosition(args);
    if (name === 'update_tp_sl') return await handleUpdateTpSl(args);
    if (name === 'stop') return textResult(await bridge('ai-trader-stop'));
    throw new Error(`Unknown tool: ${name}`);
  } catch (error) {
    return textResult(`Error: ${error?.message || String(error)}`, true);
  }
});

await server.connect(new StdioServerTransport());
