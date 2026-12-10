const fetch = require('node-fetch');

function readTelegramConfig(config = {}) {
  const tokenEnv = config?.telegram?.tokenEnv || 'TELEGRAM_BOT_TOKEN';
  const chatIdEnv = config?.telegram?.chatIdEnv || 'TELEGRAM_CHAT_ID';
  return {
    enabled: config?.telegram?.enabled !== false,
    token: process.env[tokenEnv],
    chatId: process.env[chatIdEnv] || process.env.USER_TELEGRAM_ID || process.env.TELEGRAM_USER_ID,
    tokenEnv,
    chatIdEnv,
  };
}

async function sendTelegramMessage(config, text, keyboard, options = {}) {
  const tg = readTelegramConfig(config);
  if (!tg.enabled) return { skipped: true, reason: 'telegram disabled' };
  if (!tg.token || !tg.chatId) throw new Error(`Missing ${tg.tokenEnv} or ${tg.chatIdEnv}`);
  const body = { chat_id: tg.chatId, text };
  if (keyboard) body.reply_markup = keyboard;
  if (options.parseMode) body.parse_mode = options.parseMode;
  const res = await fetch(`https://api.telegram.org/bot${tg.token}/sendMessage`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.ok) throw new Error(data?.description || `Telegram send failed ${res.status}`);
  return data;
}

function trimButtonText(value, max = 48) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(1, max - 1))}...`;
}

function buttonMeta(value) {
  const text = String(value || '').trim();
  return text ? ` · ${text}` : '';
}

function mainMenuKeyboard() {
  return {
    inline_keyboard: [
      [
        { text: '📊 Markets', callback_data: 'hl:menu:markets' },
        { text: '💼 Account', callback_data: 'hl:account' },
      ],
      [
        { text: '📈 Perps', callback_data: 'hl:markets:perp' },
        { text: '💱 Spot', callback_data: 'hl:markets:spot' },
        { text: '🎯 Outcomes', callback_data: 'hl:markets:outcome' },
      ],
    ],
  };
}

function marketTypeKeyboard(prefix = 'hl:markets') {
  return {
    inline_keyboard: [[
      { text: '📈 Perps', callback_data: `${prefix}:perp` },
      { text: '💱 Spot', callback_data: `${prefix}:spot` },
      { text: '🎯 Outcomes', callback_data: `${prefix}:outcome` },
    ]],
  };
}

function outcomeQuestionKeyboard(questions = [], standaloneOutcomes = []) {
  const rows = [];
  questions.forEach((q) => {
    rows.push([{ text: trimButtonText(`❓ ${q._displayName || q.name}${buttonMeta(q._buttonMeta)}`), callback_data: `hl:oq:${q.question}` }]);
  });
  standaloneOutcomes.forEach((o) => {
    rows.push([{ text: trimButtonText(`📌 ${o._displayName || o._marketDisplayName || o.name}${buttonMeta(o._standaloneButtonMeta || o._buttonMeta)}`), callback_data: `hl:oqo:${o.outcome}` }]);
  });
  rows.push([{ text: '⬅️ Back', callback_data: 'hl:menu:markets' }]);
  return { inline_keyboard: rows };
}

function outcomeAnswerKeyboard(question, outcomes = []) {
  const rows = outcomes.map((o) => [
    { text: trimButtonText(`✅ ${o._answerDisplayName || o._displayName || o.name}${buttonMeta(o._buttonMeta)}`), callback_data: `hl:oa:${o.outcome}` },
  ]);
  rows.push([
    { text: '🎯 Outcomes', callback_data: 'hl:markets:outcome' },
    { text: '⬅️ Back', callback_data: 'hl:menu:markets' },
  ]);
  return { inline_keyboard: rows };
}

function standaloneOutcomeAnswerKeyboard(outcome) {
  const sideSpecs = outcome?.sideSpecs || [{ name: 'Side 0' }, { name: 'Side 1' }];
  const rows = sideSpecs.slice(0, 2).map((s, side) => [
    { text: trimButtonText(`✅ ${s.name || `Side ${side}`}${buttonMeta(outcome?._sideButtonMeta?.[side])}`), callback_data: `hl:oa:${outcome.outcome}:${side}` },
  ]);
  rows.push([
    { text: '🎯 Outcomes', callback_data: 'hl:markets:outcome' },
    { text: '⬅️ Back', callback_data: 'hl:menu:markets' },
  ]);
  return { inline_keyboard: rows };
}

function outcomeTradeKeyboard(outcome) {
  const sideSpecs = outcome?.sideSpecs || [{ name: 'Yes' }, { name: 'No' }];
  const side0 = trimButtonText(sideSpecs[0]?.name || 'Side 0', 22);
  const side1 = trimButtonText(sideSpecs[1]?.name || 'Side 1', 22);
  return {
    inline_keyboard: [
      [
        { text: `🟢 Buy ${side0}`, callback_data: `hl:ot:${outcome.outcome}:0:buy` },
        { text: `🟢 Buy ${side1}`, callback_data: `hl:ot:${outcome.outcome}:1:buy` },
      ],
      [
        { text: `🔴 Sell ${side0}`, callback_data: `hl:ot:${outcome.outcome}:0:sell` },
        { text: `🔴 Sell ${side1}`, callback_data: `hl:ot:${outcome.outcome}:1:sell` },
      ],
      [
        { text: '🎯 Outcomes', callback_data: 'hl:markets:outcome' },
        { text: '📊 Markets', callback_data: 'hl:menu:markets' },
      ],
    ],
  };
}

function tradeAmountKeyboard({ asset, type, outcomeSide, side, backCallback }) {
  const amounts = String(process.env.HL_TELEGRAM_AMOUNT_PRESETS || '5,10,25,50,100')
    .split(',')
    .map((v) => Number(String(v).trim()))
    .filter((v) => Number.isFinite(v) && v > 0)
    .slice(0, 8);
  const rows = [];
  for (let i = 0; i < amounts.length; i += 2) {
    rows.push(amounts.slice(i, i + 2).map((usd) => ({
      text: `💵 $${usd}`,
      callback_data: `hl:amt:${type}:${asset}:${outcomeSide}:${side}:${usd}`,
    })));
  }
  rows.push([{ text: '✍️ Custom', callback_data: `hl:custom:${type}:${asset}:${outcomeSide}:${side}` }]);
  rows.push([
    { text: '⬅️ Back', callback_data: backCallback || `hl:oa:${asset}:${outcomeSide}` },
    { text: '🎯 Outcomes', callback_data: 'hl:markets:outcome' },
  ]);
  return { inline_keyboard: rows };
}

function confirmTradeKeyboard(ticketId) {
  return {
    inline_keyboard: [
      [
        { text: '✅ Confirm', callback_data: `hl:confirm:${ticketId}` },
        { text: '✖️ Cancel', callback_data: `hl:cancel:${ticketId}` },
      ],
      [
        { text: '💼 Account', callback_data: 'hl:account' },
        { text: '📊 Markets', callback_data: 'hl:menu:markets' },
      ],
    ],
  };
}

module.exports = {
  readTelegramConfig,
  sendTelegramMessage,
  mainMenuKeyboard,
  marketTypeKeyboard,
  outcomeQuestionKeyboard,
  outcomeAnswerKeyboard,
  standaloneOutcomeAnswerKeyboard,
  outcomeTradeKeyboard,
  tradeAmountKeyboard,
  confirmTradeKeyboard,
};
