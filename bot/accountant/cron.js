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

function validateCronExpression(expression) {
  if (!String(expression || '').trim()) {
    return { ok: false, error: 'reminder_cron is required' };
  }
  try {
    parseCronExpression(expression, { currentDate: new Date() });
    return { ok: true, error: null };
  } catch (err) {
    return { ok: false, error: err?.message || 'invalid cron expression' };
  }
}

function previousFireDate(expression, now = new Date()) {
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
  parseCronExpression,
  previousFireDate,
  validateCronExpression,
};
