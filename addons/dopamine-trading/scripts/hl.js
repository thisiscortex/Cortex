#!/usr/bin/env node
const path = require('path');
const {
  skillRootFrom,
  loadSkillEnv,
  loadServiceConfig,
  readCredentials,
  assertCredentials,
  createHyperliquidSdk,
  closeHyperliquidSdk,
} = require('../lib/hl-core/client');
const { getAllMids, marketSummary, listMarkets, formatMarketSummary } = require('../lib/hl-core/market-data');
const { loadMetadata, outcomeEncoding } = require('../lib/hl-core/asset-resolver');
const { getOutcomeMarketLabel, getOutcomeAnswerLabel, getOutcomeTitleLabel } = require('../lib/hl-core/outcome-display');
const { accountSummary, formatAccountSummary } = require('../lib/hl-core/account');
const { buildOrderTicket, executeTicket, formatTicket, formatTicketCard } = require('../lib/hl-core/executor');
const {
  sendTelegramMessage,
  mainMenuKeyboard,
  marketTypeKeyboard,
  outcomeQuestionKeyboard,
  outcomeAnswerKeyboard,
  standaloneOutcomeAnswerKeyboard,
  outcomeTradeKeyboard,
  tradeAmountKeyboard,
  confirmTradeKeyboard,
} = require('../lib/telegram/buttons');
const {
  createTicket,
  getTicket,
  updateTicket,
  createInput,
  getInput,
  clearInput,
  parseCallbackData,
} = require('../lib/telegram/tickets');
const { requireLiveExecution } = require('../lib/live-safety');

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      out._.push(arg);
      continue;
    }
    const key = arg.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    const next = argv[i + 1];
    if (!next || next.startsWith('--')) {
      out[key] = true;
    } else {
      out[key] = next;
      i += 1;
    }
  }
  return out;
}

function printResult(value, json) {
  if (json) {
    console.log(JSON.stringify(value, null, 2));
    return;
  }
  if (typeof value === 'string') console.log(value);
  else console.log(JSON.stringify(value, null, 2));
}

function firstPositional(args, fallback = '') {
  return args._.slice(1).join(' ') || fallback;
}

function testnetOption() {
  return { testnet: process.env.HL_TESTNET === '1' };
}

function liveTradeEnabled(ctx, requested = false) {
  if (!requested) return false;
  requireLiveExecution(
    ctx.config,
    process.env,
    'Live trading is locked. Set execution.allowLive=true and DOPAMINE_ALLOW_LIVE=1 only after completing risk review.',
  );
  assertCredentials(ctx.creds);
  return true;
}

function isOutcomeType(type) {
  const t = String(type || '').toLowerCase();
  return t === 'outcome' || t === 'hip4' || t === 'hip-4';
}

function outcomeById(outcomeMeta, outcomeId) {
  return (outcomeMeta?.outcomes || []).find((o) => Number(o.outcome) === Number(outcomeId)) || null;
}

function questionById(outcomeMeta, questionId) {
  return (outcomeMeta?.questions || []).find((q) => Number(q.question) === Number(questionId)) || null;
}

function outcomesForQuestion(outcomeMeta, question, options = {}) {
  if (!question) return [];
  const ids = [];
  (question.namedOutcomes || []).forEach((id) => ids.push(Number(id)));
  if (options.includeFallback && question.fallbackOutcome != null) ids.push(Number(question.fallbackOutcome));
  return ids.map((id) => outcomeById(outcomeMeta, id)).filter(Boolean);
}

function standaloneOutcomes(outcomeMeta) {
  const referenced = new Set();
  (outcomeMeta?.questions || []).forEach((q) => {
    if (q.fallbackOutcome != null) referenced.add(Number(q.fallbackOutcome));
    (q.namedOutcomes || []).forEach((id) => referenced.add(Number(id)));
  });
  return (outcomeMeta?.outcomes || []).filter((o) => !referenced.has(Number(o.outcome)));
}

function sideNames(outcome) {
  const specs = outcome?.sideSpecs || [];
  return [0, 1].map((side) => specs[side]?.name || `Side ${side}`);
}

function finiteNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function formatOutcomePrice(value) {
  const n = finiteNumber(value);
  if (n == null) return 'n/a';
  if (n >= 0.1) return `$${n.toFixed(3)}`;
  if (n >= 0.01) return `$${n.toFixed(4)}`;
  return `$${n.toFixed(6)}`;
}

function formatWinrate(value) {
  const n = finiteNumber(value);
  if (n == null) return 'n/a';
  const pct = n * 100;
  if (pct >= 10) return `${pct.toFixed(1)}%`;
  if (pct >= 1) return `${pct.toFixed(2)}%`;
  return `${pct.toFixed(3)}%`;
}

function formatPriceWinrate(value) {
  return `price ${formatOutcomePrice(value)} · winrate ${formatWinrate(value)}`;
}

function formatOutcomeTitle(outcome) {
  return getOutcomeTitleLabel(outcome);
}

async function enrichOutcomeMeta(ctx, outcomeMeta = {}) {
  const raw = await getAllMids(ctx.sdk, true, testnetOption()).catch(() => ({}));
  const outcomes = (outcomeMeta.outcomes || []).map((o) => {
    const prices = [0, 1].map((side) => finiteNumber(raw[`#${outcomeEncoding(o.outcome, side)}`]));
    const sideButtonMeta = prices.map((p) => formatWinrate(p));
    const yesMeta = prices[0] == null ? '' : formatWinrate(prices[0]);
    const primarySideName = o.sideSpecs?.[0]?.name || 'Side 0';
    return {
      ...o,
      _sidePrices: prices,
      _sideButtonMeta: sideButtonMeta,
      _buttonMeta: yesMeta,
      _standaloneButtonMeta: yesMeta ? `${primarySideName} ${yesMeta}` : '',
    };
  });
  const byOutcome = new Map(outcomes.map((o) => [Number(o.outcome), o]));
  const questions = (outcomeMeta.questions || []).map((q) => {
    const ids = [];
    (q.namedOutcomes || []).forEach((id) => ids.push(Number(id)));
    const prices = ids.map((id) => byOutcome.get(id)?._sidePrices?.[0]).filter((p) => p != null);
    const top = prices.length ? Math.max(...prices) : null;
    return {
      ...q,
      _buttonMeta: top == null ? '' : `top ${formatWinrate(top)}`,
    };
  });
  return { ...outcomeMeta, outcomes, questions };
}

function truncateText(value, max = 1200) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(1, max - 3))}...`;
}

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function htmlBlockquote(value, max = 1200) {
  return `<blockquote>${escapeHtml(truncateText(value || 'No description provided.', max))}</blockquote>`;
}

function formatOutcomeOverview(outcomeMeta) {
  const questions = outcomeMeta?.questions || [];
  const standalone = standaloneOutcomes(outcomeMeta);
  const lines = [
    '🎯 Outcome markets',
    'Choose a question. Answers are shown as buttons.',
  ];

  if (questions.length) {
    lines.push('', '❓ Questions');
    questions.forEach((q) => {
      lines.push(`• ${q._displayName || q.name}`);
    });
  }

  if (standalone.length) {
    lines.push('', '📌 Other markets');
    standalone.forEach((o) => {
      lines.push(`• ${getOutcomeMarketLabel(o)}`);
    });
  }

  return lines.join('\n');
}

function formatQuestionDetail(outcomeMeta, question) {
  const outcomes = outcomesForQuestion(outcomeMeta, question);
  const lines = [
    `<b>❓ ${escapeHtml(question._displayName || question.name)}</b>`,
    '',
    htmlBlockquote(question.description),
  ];
  if (outcomes.length) {
    lines.push('', '📊 Price / winrate');
    outcomes.forEach((o) => {
      lines.push(`${escapeHtml(getOutcomeAnswerLabel(o))}: ${escapeHtml(formatPriceWinrate(o._sidePrices?.[0]))}`);
    });
  }
  return lines.join('\n');
}

function formatStandaloneQuestionDetail(outcome) {
  const lines = [
    `<b>📌 ${escapeHtml(getOutcomeMarketLabel(outcome))}</b>`,
    '',
    htmlBlockquote(outcome.description),
  ];
  lines.push('', '📊 Price / winrate');
  sideNames(outcome).forEach((name, side) => {
    lines.push(`${escapeHtml(name)}: ${escapeHtml(formatPriceWinrate(outcome._sidePrices?.[side]))}`);
  });
  return lines.join('\n');
}

async function formatOutcomeTradeDetail(ctx, outcome, selectedSide = null) {
  const selected = selectedSide === 0 || selectedSide === 1
    ? `\n✅ Selected answer: ${escapeHtml(sideNames(outcome)[selectedSide])}`
    : '';
  const rows = [];
  for (const side of [0, 1]) {
    let quote = `mid=n/a`;
    try {
      const summary = await marketSummary(ctx.sdk, String(outcome.outcome), {
        ...testnetOption(),
        type: 'outcome',
        outcomeSide: side,
      });
      const parts = [`mid=${summary.mid ?? 'n/a'}`];
      if (summary.bestBid != null) parts.push(`bid=${summary.bestBid}`);
      if (summary.bestAsk != null) parts.push(`ask=${summary.bestAsk}`);
      quote = parts.join(' ');
    } catch {}
    rows.push(`${escapeHtml(sideNames(outcome)[side])}: ${escapeHtml(quote)}`);
  }

  return [
    `<b>🎯 ${escapeHtml(formatOutcomeTitle(outcome))}</b>${selected}`,
    '',
    htmlBlockquote(outcome.description),
    '',
    '📊 Prices',
    ...rows,
    '',
    'Choose Buy/Sell, then choose the USD amount. Confirm is still required before execution.',
  ].join('\n');
}

function formatAmountPrompt({ outcome, outcomeSide, side }) {
  const sideName = sideNames(outcome)[outcomeSide] || `Side ${outcomeSide}`;
  const action = String(side || '').toLowerCase() === 'sell' ? 'Sell' : 'Buy';
  return [
    `<b>💵 Choose amount</b>`,
    '',
    `🎯 ${escapeHtml(formatOutcomeTitle(outcome))}`,
    `${action === 'Buy' ? '🟢' : '🔴'} ${action} ${escapeHtml(sideName)}`,
    '',
    'Select the USD notional for the confirmation ticket.',
  ].join('\n');
}

function forceReplyMarkup() {
  return {
    force_reply: true,
    input_field_placeholder: 'Amount in USD, e.g. 37.50',
  };
}

function parseUsdText(text) {
  const raw = String(text || '').trim();
  const normalized = raw.replace(/^\$/, '').replace(/,/g, '');
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) return null;
  const value = Number(normalized);
  if (!Number.isFinite(value) || value <= 0) return null;
  return value;
}

function isCancelText(text) {
  return /^(cancel|stop|back)$/i.test(String(text || '').trim());
}

function makeContext(needsAuth = false) {
  const skillDir = skillRootFrom(path.resolve(__dirname, '..'));
  loadSkillEnv(skillDir);
  const config = loadServiceConfig(skillDir);
  const creds = readCredentials(config);
  if (needsAuth) assertCredentials(creds);
  const sdk = createHyperliquidSdk({
    privateKey: creds.privateKey,
    walletAddress: creds.walletAddress,
    testnet: process.env.HL_TESTNET === '1',
    enableWs: false,
    disableAssetMapRefresh: true,
  });
  return { skillDir, config, creds, sdk };
}

async function handleOptions(ctx, args) {
  const text = 'Choose a Hyperliquid action:';
  if (args.telegram) {
    await sendTelegramMessage(ctx.config, text, mainMenuKeyboard());
    return 'Telegram options sent.';
  }
  return text;
}

async function handleMarkets(ctx, args) {
  const type = args.type || args._[1] || 'perp';
  if (isOutcomeType(type)) {
    const metadata = await loadMetadata(testnetOption());
    const outcomeMeta = await enrichOutcomeMeta(ctx, metadata.outcome || {});
    const questions = outcomeMeta.questions || [];
    const standalone = standaloneOutcomes(outcomeMeta);
    const text = formatOutcomeOverview(outcomeMeta);
    if (args.telegram) {
      await sendTelegramMessage(ctx.config, text || 'No outcome markets found.', outcomeQuestionKeyboard(questions, standalone));
      return 'Telegram outcome questions sent.';
    }
    return text;
  }

  const rows = await listMarkets({ type, limit: args.limit || 15, ...testnetOption() });
  const text = rows.map((m) => {
    return `${m.display || m.symbol} mid=${m.mid || 'n/a'} vol=${m.dayNtlVlm || 'n/a'}`;
  }).join('\n');
  if (args.telegram) {
    await sendTelegramMessage(ctx.config, text || `No ${type} markets found.`, marketTypeKeyboard());
    return 'Telegram markets sent.';
  }
  return text;
}

async function handleMarket(ctx, args) {
  const query = firstPositional(args, args.asset || args.symbol);
  if (!query) throw new Error('Missing market query.');
  const summary = await marketSummary(ctx.sdk, query, {
    type: args.type,
    outcomeSide: args.outcomeSide,
    ...testnetOption(),
  });
  const text = formatMarketSummary(summary);
  if (args.telegram) {
    await sendTelegramMessage(ctx.config, text, marketTypeKeyboard());
    return 'Telegram market summary sent.';
  }
  return args.json ? summary : text;
}

async function handleAccount(ctx, args) {
  if (!ctx.creds.walletAddress) throw new Error(`Missing ${ctx.creds.walletAddressEnv}`);
  const summary = await accountSummary(ctx.sdk, ctx.creds.walletAddress, testnetOption());
  const text = formatAccountSummary(summary);
  if (args.telegram) {
    await sendTelegramMessage(ctx.config, text, mainMenuKeyboard());
    return 'Telegram account summary sent.';
  }
  return args.json ? summary : text;
}

async function handleTrade(ctx, args) {
  const live = liveTradeEnabled(ctx, args.live === true || String(args.live || '').toLowerCase() === 'true');
  const dryRun = !live;
  const ticket = await buildOrderTicket(ctx.sdk, {
    asset: args.asset || args.symbol || firstPositional(args),
    type: args.type,
    outcomeSide: args.outcomeSide,
    side: args.side,
    usd: args.usd,
    sz: args.sz || args.size,
    price: args.price,
    orderType: args.orderType,
    slippageBps: args.slippageBps,
    reduceOnly: args.reduceOnly,
    dryRun,
    leverage: args.leverage,
  }, testnetOption());

  if (!ticket.ok) return args.json ? ticket : `Unable to build trade: ${ticket.reason}`;

  if (args.yes || args.execute) {
    if (!dryRun) {
      throw new Error('Direct live execution is disabled. Create a ticket and confirm that exact ticket instead.');
    }
    const res = await executeTicket(ctx.sdk, ticket, { dryRun: true });
    return args.json ? res : `Dry-run completed. ${formatTicket(ticket)}`;
  }

  const stored = createTicket(ctx.skillDir, ticket);
  const text = `${formatTicketCard(ticket)}\n\n🎫 Ticket: ${stored.id}`;
  if (args.telegram) {
    await sendTelegramMessage(ctx.config, text, confirmTradeKeyboard(stored.id));
    return `Trade confirmation sent. Ticket ${stored.id}`;
  }
  return args.json ? stored : text;
}

async function handleCallback(ctx, args) {
  const data = args._[1] || args.data;
  const parsed = parseCallbackData(data);
  if (!parsed) return `Ignored callback: ${data || ''}`;
  if (parsed.action !== 'custom' && args.chatId != null && args.fromId != null) {
    clearInput(ctx.skillDir, args.chatId, args.fromId);
  }

  if (parsed.action === 'menu' && parsed.id === 'markets') {
    await sendTelegramMessage(ctx.config, 'Choose market type:', marketTypeKeyboard());
    return 'Market menu sent.';
  }
  if (parsed.action === 'markets') {
    return handleMarkets(ctx, { ...args, _: ['markets', parsed.id], type: parsed.id, telegram: true });
  }
  if (parsed.action === 'account') {
    return handleAccount(ctx, { ...args, telegram: true });
  }
  if (parsed.action === 'oq') {
    const metadata = await loadMetadata(testnetOption());
    const outcomeMeta = await enrichOutcomeMeta(ctx, metadata.outcome || {});
    const question = questionById(outcomeMeta, parsed.id);
    if (!question) {
      await sendTelegramMessage(ctx.config, `Outcome question ${parsed.id} not found.`, outcomeQuestionKeyboard(outcomeMeta.questions || [], standaloneOutcomes(outcomeMeta)));
      return 'Outcome question not found.';
    }
    await sendTelegramMessage(
      ctx.config,
      formatQuestionDetail(outcomeMeta, question),
      outcomeAnswerKeyboard(question, outcomesForQuestion(outcomeMeta, question)),
      { parseMode: 'HTML' },
    );
    return `Outcome question ${parsed.id} sent.`;
  }
  if (parsed.action === 'oqo') {
    const metadata = await loadMetadata(testnetOption());
    const outcomeMeta = await enrichOutcomeMeta(ctx, metadata.outcome || {});
    const outcome = outcomeById(outcomeMeta, parsed.id);
    if (!outcome) {
      await sendTelegramMessage(ctx.config, `Outcome ${parsed.id} not found.`, outcomeQuestionKeyboard(outcomeMeta.questions || [], standaloneOutcomes(outcomeMeta)));
      return 'Outcome not found.';
    }
    await sendTelegramMessage(
      ctx.config,
      formatStandaloneQuestionDetail(outcome),
      standaloneOutcomeAnswerKeyboard(outcome),
      { parseMode: 'HTML' },
    );
    return `Standalone outcome ${parsed.id} sent.`;
  }
  if (parsed.action === 'oa') {
    const metadata = await loadMetadata(testnetOption());
    const outcomeMeta = await enrichOutcomeMeta(ctx, metadata.outcome || {});
    const outcome = outcomeById(outcomeMeta, parsed.id);
    if (!outcome) {
      await sendTelegramMessage(ctx.config, `Outcome ${parsed.id} not found.`, outcomeQuestionKeyboard(outcomeMeta.questions || [], standaloneOutcomes(outcomeMeta)));
      return 'Outcome not found.';
    }
    const selectedSide = parsed.rest[0] === '0' || parsed.rest[0] === '1' ? Number(parsed.rest[0]) : null;
    await sendTelegramMessage(
      ctx.config,
      await formatOutcomeTradeDetail(ctx, outcome, selectedSide),
      outcomeTradeKeyboard(outcome),
      { parseMode: 'HTML' },
    );
    return `Outcome ${parsed.id} trade menu sent.`;
  }
  if (parsed.action === 'ot') {
    const outcomeSide = Number(parsed.rest[0]);
    const tradeSide = String(parsed.rest[1] || '').toLowerCase();
    if (![0, 1].includes(outcomeSide) || !['buy', 'sell'].includes(tradeSide)) {
      await sendTelegramMessage(ctx.config, `Invalid outcome trade action: ${data}`);
      return 'Invalid outcome trade action.';
    }
    const metadata = await loadMetadata(testnetOption());
    const outcomeMeta = await enrichOutcomeMeta(ctx, metadata.outcome || {});
    const outcome = outcomeById(outcomeMeta, parsed.id);
    if (!outcome) {
      await sendTelegramMessage(ctx.config, `Outcome ${parsed.id} not found.`, outcomeQuestionKeyboard(outcomeMeta.questions || [], standaloneOutcomes(outcomeMeta)));
      return 'Outcome not found.';
    }
    await sendTelegramMessage(
      ctx.config,
      formatAmountPrompt({ outcome, outcomeSide, side: tradeSide }),
      tradeAmountKeyboard({
        asset: parsed.id,
        type: 'outcome',
        outcomeSide,
        side: tradeSide,
        backCallback: `hl:oa:${parsed.id}:${outcomeSide}`,
      }),
      { parseMode: 'HTML' },
    );
    return `Outcome amount menu sent.`;
  }
  if (parsed.action === 'amt') {
    const normalizedType = String(parsed.id || '').toLowerCase();
    const [asset, outcomeSideRaw, tradeSideRaw, usdRaw] = parsed.rest;
    const outcomeSide = Number(outcomeSideRaw);
    const tradeSide = String(tradeSideRaw || '').toLowerCase();
    const usd = Number(usdRaw);
    if (normalizedType !== 'outcome' || !asset || ![0, 1].includes(outcomeSide) || !['buy', 'sell'].includes(tradeSide) || !Number.isFinite(usd) || usd <= 0) {
      await sendTelegramMessage(ctx.config, `Invalid amount action: ${data}`);
      return 'Invalid amount action.';
    }
    return handleTrade(ctx, {
      ...args,
      _: ['trade'],
      asset,
      type: normalizedType,
      outcomeSide,
      side: tradeSide,
      usd: String(usd),
      telegram: true,
    });
  }
  if (parsed.action === 'custom') {
    const normalizedType = String(parsed.id || '').toLowerCase();
    const [asset, outcomeSideRaw, tradeSideRaw] = parsed.rest;
    const outcomeSide = Number(outcomeSideRaw);
    const tradeSide = String(tradeSideRaw || '').toLowerCase();
    if (normalizedType !== 'outcome' || !asset || ![0, 1].includes(outcomeSide) || !['buy', 'sell'].includes(tradeSide)) {
      await sendTelegramMessage(ctx.config, `Invalid custom amount action: ${data}`);
      return 'Invalid custom amount action.';
    }
    if (args.chatId == null || args.fromId == null) {
      await sendTelegramMessage(ctx.config, 'Custom amount needs Telegram chat/user context. Use the preset amount buttons instead.');
      return 'Missing Telegram context.';
    }
    const metadata = await loadMetadata(testnetOption());
    const outcomeMeta = await enrichOutcomeMeta(ctx, metadata.outcome || {});
    const outcome = outcomeById(outcomeMeta, asset);
    if (!outcome) {
      await sendTelegramMessage(ctx.config, `Outcome ${asset} not found.`, outcomeQuestionKeyboard(outcomeMeta.questions || [], standaloneOutcomes(outcomeMeta)));
      return 'Outcome not found.';
    }
    createInput(ctx.skillDir, args.chatId, args.fromId, {
      kind: 'trade_amount',
      type: normalizedType,
      asset,
      outcomeSide,
      side: tradeSide,
    });
    await sendTelegramMessage(
      ctx.config,
      [
        '<b>✍️ Enter custom amount</b>',
        '',
        `🎯 ${escapeHtml(formatOutcomeTitle(outcome))}`,
        `${tradeSide === 'buy' ? '🟢 Buy' : '🔴 Sell'} ${escapeHtml(sideNames(outcome)[outcomeSide])}`,
        '',
        'Reply with the USD amount, for example <code>37.50</code>.',
      ].join('\n'),
      forceReplyMarkup(),
      { parseMode: 'HTML' },
    );
    return 'Custom amount prompt sent.';
  }
  if (parsed.action === 'cancel') {
    const stored = getTicket(ctx.skillDir, parsed.id);
    if (!stored) {
      await sendTelegramMessage(ctx.config, `Ticket ${parsed.id} not found or expired.`);
      return 'Ticket not found.';
    }
    updateTicket(ctx.skillDir, parsed.id, { status: 'cancelled' });
    await sendTelegramMessage(ctx.config, `Cancelled ticket ${parsed.id}.`);
    return `Cancelled ${parsed.id}.`;
  }
  if (parsed.action === 'confirm') {
    const stored = getTicket(ctx.skillDir, parsed.id);
    if (!stored) {
      await sendTelegramMessage(ctx.config, `Ticket ${parsed.id} not found or expired.`);
      return 'Ticket not found.';
    }
    if (!stored.ticket?.dryRun) liveTradeEnabled(ctx, true);
    if (stored.status !== 'pending') {
      await sendTelegramMessage(ctx.config, `Ticket ${parsed.id} is already ${stored.status}.`);
      return `Ticket already ${stored.status}.`;
    }
    if (Date.now() > Number(stored.expiresAt || 0)) {
      updateTicket(ctx.skillDir, parsed.id, { status: 'expired' });
      await sendTelegramMessage(ctx.config, `Ticket ${parsed.id} expired.`);
      return 'Ticket expired.';
    }
    try {
      const res = await executeTicket(ctx.sdk, stored.ticket, { dryRun: args.dryRun });
      updateTicket(ctx.skillDir, parsed.id, { status: 'executed', executedAt: Date.now(), result: { oid: res.oid || null, dryRun: !!res.dryRun } });
      await sendTelegramMessage(ctx.config, `${formatTicketCard(stored.ticket, { title: 'Order executed' })}\n\n🎫 Ticket: ${parsed.id}`);
      return `Executed ${parsed.id}.`;
    } catch (e) {
      updateTicket(ctx.skillDir, parsed.id, { status: 'failed', error: e.message });
      await sendTelegramMessage(ctx.config, `Order failed for ticket ${parsed.id}: ${e.message}`);
      throw e;
    }
  }

  return `Unhandled callback: ${data}`;
}

async function handleText(ctx, args) {
  const pending = getInput(ctx.skillDir, args.chatId, args.fromId);
  if (!pending || pending.status !== 'pending') return 'No pending Hyperliquid input.';
  if (Date.now() > Number(pending.expiresAt || 0)) {
    clearInput(ctx.skillDir, args.chatId, args.fromId);
    await sendTelegramMessage(ctx.config, 'Custom amount expired. Choose Buy/Sell again.');
    return 'Pending input expired.';
  }

  if (isCancelText(args.text)) {
    clearInput(ctx.skillDir, args.chatId, args.fromId);
    await sendTelegramMessage(ctx.config, 'Custom amount cancelled.');
    return 'Pending input cancelled.';
  }

  const usd = parseUsdText(args.text);
  if (!usd) {
    await sendTelegramMessage(
      ctx.config,
      'Please reply with a positive USD amount like <code>25</code> or <code>37.50</code>. Type <code>cancel</code> to stop.',
      forceReplyMarkup(),
      { parseMode: 'HTML' },
    );
    return 'Invalid custom amount.';
  }

  const input = pending.input || {};
  if (input.kind !== 'trade_amount') {
    clearInput(ctx.skillDir, args.chatId, args.fromId);
    await sendTelegramMessage(ctx.config, 'Unknown pending input. Choose the trade again.');
    return 'Unknown pending input.';
  }

  const result = await handleTrade(ctx, {
    ...args,
    _: ['trade'],
    asset: input.asset,
    type: input.type,
    outcomeSide: input.outcomeSide,
    side: input.side,
    usd: String(usd),
    telegram: true,
  });
  clearInput(ctx.skillDir, args.chatId, args.fromId);
  return result;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const command = args._[0] || 'options';
  const ctx = makeContext(false);
  try {
    let result;
    if (command === 'options' || command === 'menu') result = await handleOptions(ctx, args);
    else if (command === 'markets') result = await handleMarkets(ctx, args);
    else if (command === 'market') result = await handleMarket(ctx, args);
    else if (command === 'account') result = await handleAccount(ctx, args);
    else if (command === 'trade') result = await handleTrade(ctx, args);
    else if (command === 'callback') result = await handleCallback(ctx, args);
    else if (command === 'text') result = await handleText(ctx, args);
    else throw new Error(`Unknown command: ${command}`);
    printResult(result, args.json);
  } finally {
    closeHyperliquidSdk(ctx.sdk);
  }
}

main().catch((err) => {
  console.error(err.message || String(err));
  process.exit(1);
});
