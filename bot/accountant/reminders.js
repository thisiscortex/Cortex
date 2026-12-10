'use strict';

const fs = require('fs');
const path = require('path');
const { previousFireDate } = require('./cron');
const { parseCsv } = require('./config');
const { NO_REPLY } = require('./prompt');

function createReminderScheduler({
  root,
  client,
  loadConfig,
  askCompanyEngine,
  loadSettings,
  logEvent = () => {},
  intervalMs = 30000,
}) {
  const stateFile = path.join(root, '.bot-reminders.json');
  let ready = false;
  let interval = null;
  let running = false;

  async function tick() {
    if (!ready || running) return;
    running = true;
    try {
      const config = loadConfig();
      let state = readReminderState(stateFile);
      const now = new Date();

      for (const company of config.companies) {
        let previous;
        try {
          previous = previousFireDate(company.reminderCron, now);
        } catch (err) {
          logEvent('config_error', {
            source: 'accountant_reminders',
            reason: 'invalid_reminder_cron',
            company_slug: company.slug,
            value: company.reminderCron,
            error: err.message,
          });
          continue;
        }

        const lastSent = state[company.slug]?.lastSentISO ? new Date(state[company.slug].lastSentISO) : null;
        if (!previous || Number.isNaN(previous.getTime())) continue;
        if (lastSent && previous <= lastSent) continue;

        const text = await composeReminder(company, askCompanyEngine, loadSettings, logEvent);
        try {
          await client.sendMessage(company.groupId, text);
          const sentAt = new Date();
          state = {
            ...state,
            [company.slug]: {
              lastSentISO: sentAt.toISOString(),
              fireISO: previous.toISOString(),
            },
          };
          writeReminderState(stateFile, state);
          logEvent('reminder_sent', {
            company_slug: company.slug,
            groupId: company.groupId,
            fireISO: previous.toISOString(),
            text,
          });
        } catch (err) {
          logEvent('reminder_failed', {
            company_slug: company.slug,
            groupId: company.groupId,
            fireISO: previous.toISOString(),
            error: err.message,
          });
        }
      }
    } finally {
      running = false;
    }
  }

  function start() {
    if (interval) return;
    interval = setInterval(() => {
      tick().catch((err) => logEvent('reminder_tick_failed', { error: err.message }));
    }, intervalMs);
    interval.unref?.();
    tick().catch((err) => logEvent('reminder_tick_failed', { error: err.message }));
  }

  function stop() {
    if (!interval) return;
    clearInterval(interval);
    interval = null;
  }

  function setReady(value) {
    ready = value === true;
    if (ready) start();
  }

  return {
    start,
    stop,
    setReady,
    tick,
  };
}

async function composeReminder(company, askCompanyEngine, loadSettings, logEvent) {
  const prompt = [
    'Use $whatsapp-accountant for this turn.',
    `[Scheduled reminder task at ${new Date().toISOString()}] ${company.reminderPrompt}`,
    `Compose a short, friendly message to the WhatsApp group in ${company.language || 'the company language'}.`,
    'Use ledger.csv to mention how many receipts were recorded in the last 7 days.',
    `Do not output ${NO_REPLY}.`,
  ].join('\n');

  try {
    const reply = await askCompanyEngine(company, prompt, loadSettings());
    const cleaned = stripRecordedTrailers(reply).trim();
    if (cleaned && cleaned !== NO_REPLY) return cleaned;
    throw new Error('empty reminder reply');
  } catch (err) {
    logEvent('reminder_degraded', {
      company_slug: company.slug,
      groupId: company.groupId,
      error: err.message,
    });
    return fallbackReminder(company);
  }
}

function fallbackReminder(company) {
  const count = countLedgerRowsLastDays(company, 7);
  return `${count} receipt${count === 1 ? '' : 's'} recorded in the last 7 days. Does anyone have new bills or receipts to submit?`;
}

function countLedgerRowsLastDays(company, days) {
  try {
    const rows = parseCsv(fs.readFileSync(company.ledgerPath, 'utf8'));
    if (rows.length <= 1) return 0;
    const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
    return rows.slice(1).filter((row) => {
      const recordedAt = new Date(row[0]);
      return !Number.isNaN(recordedAt.getTime()) && recordedAt.getTime() >= cutoff;
    }).length;
  } catch {
    return 0;
  }
}

function stripRecordedTrailers(reply) {
  return String(reply || '').replace(/(?:^|\r?\n)\[RECORDED\s+[^\]\r\n]+\]\s*/g, '\n');
}

function readReminderState(stateFile) {
  try {
    return JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  } catch {
    return {};
  }
}

function writeReminderState(stateFile, state) {
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
}

module.exports = {
  createReminderScheduler,
  fallbackReminder,
};
