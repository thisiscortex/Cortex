'use strict';

function parseCronExpression(expression, options = {}) {
  const cronParser = require('cron-parser');
  if (cronParser?.CronExpressionParser?.parse) {
    return cronParser.CronExpressionParser.parse(expression, options);
  }
  if (typeof cronParser?.parseExpression === 'function') {
    return cronParser.parseExpression(expression, options);
  }
  throw new Error('Unsupported cron-parser API');
}

// Store the wall-clock start alongside the cadence so a future schedule
// cannot trigger catch-up for an occurrence before the selected date.
function datedReminder(expression) {
  const match = /^(once|daily|weekly|monthly):(.*)$/.exec(expression);
  if (!match) return null;
  const [, repeat, local] = match;
  const start = new Date(local);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)
      || !Number.isFinite(start.getTime())
      || start.getDate() !== Number(local.slice(8, 10))
      || start.getHours() !== Number(local.slice(11, 13))) {
    throw new Error('Invalid local reminder date or time.');
  }
  return { repeat, start };
}

function latestOccurrence({ repeat, start }, now) {
  if (now < start) return null;
  if (repeat === 'once') return start;
  const year = now.getFullYear();
  const month = now.getMonth();
  const atTime = (m, day) => new Date(year, m, day, start.getHours(), start.getMinutes());
  if (repeat === 'monthly') {
    // Anchor to the original day even after a shorter month.
    const inMonth = (m) => atTime(m, Math.min(start.getDate(), new Date(year, m + 1, 0).getDate()));
    const candidate = inMonth(month);
    return candidate <= now ? candidate : inMonth(month - 1);
  }
  const weekly = repeat === 'weekly';
  const day = now.getDate() - (weekly ? (now.getDay() - start.getDay() + 7) % 7 : 0);
  const candidate = atTime(month, day);
  return candidate <= now ? candidate : atTime(month, day - (weekly ? 7 : 1));
}

function validateCronExpression(expression) {
  if (expression === 'off') return { ok: true, error: null };
  if (!String(expression || '').trim()) {
    return { ok: false, error: 'reminder_cron is required' };
  }
  try {
    if (!datedReminder(expression)) parseCronExpression(expression, { currentDate: new Date() });
    return { ok: true, error: null };
  } catch (err) {
    return { ok: false, error: err?.message || 'invalid cron expression' };
  }
}

function previousFireDate(expression, now = new Date()) {
  if (expression === 'off') return null;
  const dated = datedReminder(expression);
  if (dated) return latestOccurrence(dated, now);
  const interval = parseCronExpression(expression, { currentDate: now });
  const previous = interval.prev();
  return cronDateToDate(previous);
}

function cronDateToDate(value) {
  if (!value) return null;
  if (value instanceof Date) return value;
  if (typeof value.toDate === 'function') return value.toDate();
  return new Date(value);
}

module.exports = {
  datedReminder,
  parseCronExpression,
  previousFireDate,
  validateCronExpression,
};
