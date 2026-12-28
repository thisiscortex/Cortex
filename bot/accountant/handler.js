'use strict';

const fs = require('fs');
const { createHash } = require('node:crypto');
const { previousReceipt, storeReceipt } = require('./receipt-index');
const { createInboundGuard } = require('../shared/inbound');
const path = require('path');
const { NO_REPLY } = require('./prompt');
const { postingsMissingAccount, withLedgerCurrency } = require('./template');
const fx = require('./fx');
const { createTypingIndicator } = require('../shared/typing');
const { normalizePhone, parseCsv } = require('./config');
const { dualUploadParent, jpegDimensions, messageId, messageKey } = require('../shared/message-trace');
const { downloadMessageMedia } = require('../shared/media-download');
const { findSavedReceipt, quotedAttachment, rememberReceiptMessage } = require('./quoted');

const MAX_MEDIA_BYTES = 10 * 1024 * 1024;

// A clarification can complete an existing receipt with no new attachment.
function receiptStates(company) {
  const states = new Map();
  try {
    const [header, ...rows] = parseCsv(fs.readFileSync(company.ledgerPath, 'utf8'));
    const file = header.indexOf('receipt_file');
    for (const row of rows) {
      const name = row[file];
      if (name && name === 'receipts/recorded/' + path.basename(name)) {
        const posting = path.join(company.workdir, path.basename(name) + '.posting.json');
        const modified = company.reportTemplateUrl ? fs.statSync(posting, { throwIfNoEntry: false })?.mtimeMs : null;
        states.set(name, JSON.stringify([row, modified]));
      }
    }
  } catch { return null; }
  return states;
}

// Looks up the official rate for foreign bills and has the agent put the
// company-currency figure into the posting before anything is synced.
async function applyExchangeRates({ company, before, askCompanyEngine, settings, logEvent, fetchRates }) {
  const now = receiptStates(company);
  if (!before || !now) return [];
  const changed = new Set([...now].filter(([file, row]) => before.get(file) !== row).map(([file]) => file));
  const notes = [];
  for (const row of fx.foreignRows(company, changed)) {
    const context = { company_slug: company.slug, receiptFile: row.receipt_file };
    try {
      const conversion = fx.convert(Number(row.amount), row.currency, company.currency, await fetchRates(row.bill_date));
      // Already in the posting means there is nothing to ask for.
      if (company.reportTemplateUrl && !fx.markApplied(company, row.receipt_file, conversion)) {
        // Its reply is dropped: the host states the conversion itself.
        await askCompanyEngine(
          company,
          'Use $whatsapp-accountant for this turn.\n[Internal correction, not a group message] ' +
            path.basename(row.receipt_file) + ' is ' + row.currency + ' ' + row.amount + ' and the company books in ' +
            company.currency + '. At the official rate this is ' + company.currency + ' ' + conversion.value +
            '. In its posting file, put exactly ' + conversion.value + ' as the company-currency amount on its ledger lines ' +
            'and keep ' + row.amount + ' as the foreign amount. If the pattern has no foreign amount column, only set the ' +
            'company-currency amount. In the posting text (the Tx1 column) of every one of its ledger lines, keep the text and append exactly "' +
            fx.memo(conversion) + '". Drop uncertain fields about the missing converted amount. Do not change ledger.csv and add no rows.',
          settings,
        );
        if (!fx.markApplied(company, row.receipt_file, conversion)) {
          logEvent('exchange_rate_unapplied', { ...context, value: conversion.value });
          fx.settle(company, row.receipt_file, 'company-currency amount');
          notes.push(fx.missing(row, company.currency));
          continue;
        }
      }
      logEvent('exchange_rate_applied', { ...context, ...conversion });
      notes.push(fx.note(row, conversion));
    } catch (err) {
      logEvent('exchange_rate_failed', { ...context, error: err.message || String(err) });
      // A currency with no official rate stays that way; an outage does not.
      fx.settle(company, row.receipt_file, 'company-currency amount',
        /^No official rate for [A-Z]{3} to /.test(err.message) && { from: row.currency, amount: Number(row.amount), unavailable: true });
      notes.push(fx.missing(row, company.currency));
    }
  }
  return notes;
}

function createCompanyMessageHandler({
  askCompanyEngine,
  loadSettings,
  blacklist,
  logEvent = () => {},
  syncRecordedReceipt = null,
  syncRetryDelays = [15000, 60000],
  fetchRates = fx.fetchRates,
  inbound,
  hdWaitMs = 5000,
}) {
  const queues = new Map();
  const localGuards = new Map();
  const pendingConfirmations = new Map();
  const askedAccounts = new Set();
  // The HD child of a photo, by company and parent message ID.
  const hdCopies = new Map();

  // A phone's HD child follows the standard photo within a second or so.
  async function hdCopy(company, message) {
    const id = messageId(message);
    if (!id || message.type !== 'image' || dualUploadParent(message)) return null;
    const key = company.slug + '/' + id;
    for (const end = Date.now() + hdWaitMs; !hdCopies.has(key) && Date.now() < end; ) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return hdCopies.get(key) || null;
  }

  function handleCompanyMessage(company, chat, message, options = {}) {
    const parent = dualUploadParent(message);
    if (parent && message.hasMedia) {
      hdCopies.set(company.slug + '/' + parent, message);
      if (hdCopies.size > 200) hdCopies.delete(hdCopies.keys().next().value);
    }
    // With "only mentions" on, other messages never reach the agent. An HD child
    // is still kept above: the mention sits on the standard photo.
    if (company.respondToMentions === true && options.isMentioned !== true) {
      logEvent('unmentioned_ignored', { company_slug: company.slug, messageKey: messageKey(messageId(message)) });
      return Promise.resolve();
    }
    if (!inbound && !localGuards.has(company.workdir)) {
      localGuards.set(company.workdir, createInboundGuard({ root: company.workdir, logEvent }));
    }
    const guard = inbound || localGuards.get(company.workdir);
    const ticket = guard.reserve(message, company.groupId || message.from || company.slug, 'accountant', options.delivery);
    if (!ticket) return Promise.resolve();
    const previous = queues.get(company.slug) || Promise.resolve();
    const run = previous.catch(() => {}).then(async () => {
      let outcome = 'failed';
      const typing = createTypingIndicator(chat);
      try {
        if (!ticket.begin()) return;
        outcome = await processCompanyMessage({
          company, chat, message, askCompanyEngine, loadSettings, blacklist,
          logEvent: ticket.log, ticket, syncRecordedReceipt, syncRetryDelays, fetchRates, pendingConfirmations, askedAccounts,
          isMentioned: options.isMentioned === true,
          hdCopy, typing,
        }) || 'done';
      } finally {
        typing.stop();
        ticket.finish(outcome);
      }
    });
    queues.set(company.slug, run);
    run.finally(() => {
      if (queues.get(company.slug) === run) queues.delete(company.slug);
    }).catch(() => {});
    return run;
  }

  return { handleCompanyMessage };
}

async function processCompanyMessage({
  company,
  chat,
  message,
  askCompanyEngine,
  loadSettings,
  blacklist,
  logEvent,
  syncRecordedReceipt,
  syncRetryDelays,
  fetchRates,
  pendingConfirmations,
  askedAccounts,
  hdCopy,
  ticket,
  isMentioned,
  typing,
}) {
  let sender;
  try {
    sender = await getSenderInfo(message);
  } catch (err) {
    logEvent('company_message_failed', { company_slug: company.slug, groupId: company.groupId, error: err.message });
    return 'failed';
  }

  if (blacklist?.has(sender.contactId)) {
    logEvent('company_message_skipped', {
      company_slug: company.slug,
      groupId: company.groupId,
      reason: 'blacklisted',
      sender: sender.contactId,
      senderName: sender.name,
    });
    return;
  }

  const employeeStatus = company.employeeSet.has(sender.phone) ? 'employee' : 'not in employee list';
  logEvent('company_message', {
    company_slug: company.slug,
    groupId: company.groupId,
    groupName: chat?.name || '',
    sender: sender.contactId,
    senderPhone: sender.phone,
    senderName: sender.name,
    employee: employeeStatus === 'employee',
    hasMedia: message.hasMedia === true,
    mentioned: isMentioned === true,
    body: message.body || '',
  });

  const pending = pendingConfirmations.get(company.slug);
  if (pending && pending.expiresAt <= Date.now()) pendingConfirmations.delete(company.slug);
  if (
    pending &&
    pending.expiresAt > Date.now() &&
    pending.senderPhone === sender.phone &&
    message.hasMedia !== true &&
    isReceiptConfirmationAcknowledgment(message.body)
  ) {
    const acknowledgment = receiptConfirmationReply(company.language);
    ticket.seal();
    try {
      await message.reply(acknowledgment);
      pendingConfirmations.delete(company.slug);
      logEvent('receipt_confirmation_acknowledged', {
        company_slug: company.slug,
        groupId: company.groupId,
        sender: sender.contactId,
        receiptFile: pending.receiptFile,
        body: message.body || '',
        reply: acknowledgment,
      });
    } catch (err) {
      logEvent('reply_failed', {
        company_slug: company.slug,
        groupId: company.groupId,
        sender: sender.contactId,
        error: err.message,
      });
      return 'send_unknown';
    }
    return 'acknowledged';
  }

  const quoted = await quotedAttachment(message);
  const mediaInfo = quoted
    ? await handleQuotedMedia(company, quoted, blacklist, logEvent, ticket, hdCopy)
    : await handleMedia(company, message, sender, logEvent, ticket, hdCopy);
  if (mediaInfo.duplicate) return;
  if (mediaInfo.ignored && !String(message.body || '').trim()) {
    logEvent('no_reply', {
      company_slug: company.slug,
      groupId: company.groupId,
      reason: mediaInfo.reason || 'ignored_media',
    });
    return;
  }

  company = withLedgerCurrency(company);
  ensureDailyLedgerBackup(company, logEvent);

  const before = receiptStates(company);
  const prompt = buildMessagePrompt({ company, message, sender, employeeStatus, mediaInfo, isMentioned });
  const settings = loadSettings();
  ticket.seal();
  // File times can trail the clock by a little.
  const turnStarted = Date.now() - 1000;
  let reply;
  typing.start();
  try {
    reply = await askCompanyEngine(company, prompt, settings);
  } catch (err) {
    logEvent('company_engine_failed', {
      company_slug: company.slug,
      groupId: company.groupId,
      sender: sender.contactId,
      error: err.message,
    });
    if (isMentioned) {
      const fallbackReply = mentionFailureReply(company.language);
      try {
        await message.reply(fallbackReply);
        logEvent('mention_fallback_reply_sent', {
          company_slug: company.slug,
          groupId: company.groupId,
          sender: sender.contactId,
          error: err.message,
          reply: fallbackReply,
        });
      } catch (replyError) {
        logEvent('reply_failed', {
          company_slug: company.slug,
          groupId: company.groupId,
          sender: sender.contactId,
          error: replyError.message,
        });
      }
    }
    return 'engine_failed';
  }

  const { text: answered, trailers } = extractRecordedTrailers(reply || '');
  const { text, duplicateOf } = extractDuplicateMarker(answered);
  // Bills recorded by an earlier version still lack accounts, so a few of them
  // are completed on each turn, once each, unless the company turned that off.
  const fresh = postingsMissingAccount(company, turnStarted);
  const old = company.autoCorrectOldRecords === false ? [] : postingsMissingAccount(company, 0)
    .filter((name) => !fresh.includes(name) && !askedAccounts.has(company.slug + '/' + name))
    .slice(0, 3);
  for (const name of old) askedAccounts.add(company.slug + '/' + name);
  const blank = [...fresh, ...old];
  if (blank.length) {
    logEvent('account_code_retry', { company_slug: company.slug, files: blank });
    try {
      // Its reply is dropped: the sender already gets this turn's answer.
      await askCompanyEngine(
        company,
        'Use $whatsapp-accountant for this turn.\n[Internal correction, not a group message] These posting files have a ledger line with an empty account or counter account: ' +
          blank.join(', ') +
          '. Fill each with the closest matching code from the company chart (on a two-line voucher the counter account is the other line\'s account) and name it in uncertainFields. Change nothing else and add no rows.',
        settings,
      );
    } catch (err) {
      logEvent('company_engine_failed', { company_slug: company.slug, groupId: company.groupId, error: err.message });
    }
    const still = postingsMissingAccount(company, 0).filter((name) => blank.includes(name));
    if (still.length) logEvent('account_code_missing', { company_slug: company.slug, files: still });
  }
  const fxNotes = await applyExchangeRates({
    company, before, askCompanyEngine, settings, logEvent, fetchRates,
  });
  // A successful ledger write is authoritative even if the model omitted
  // its trailer. Only infer a move for this turn's own attachment.
  if (mediaInfo.relativePath && !trailers.some(item => item.file === mediaInfo.relativePath)) {
    try {
      const [header, ...rows] = parseCsv(fs.readFileSync(company.ledgerPath, 'utf8'));
      const column = header.indexOf('receipt_file');
      const target = 'receipts/recorded/' + path.basename(mediaInfo.relativePath);
      if (column >= 0 && rows.some(row => row[column] === target)) trailers.push({ file: mediaInfo.relativePath });
    } catch { /* a partial ledger will be reconciled on the next scan */ }
  }
  const after = receiptStates(company);
  const ready = new Map();
  for (const trailer of trailers) {
    const recorded = moveRecordedReceipt(company, trailer, logEvent);
    if (recorded) ready.set(recorded.recordedFile, recorded);
  }
  if (before && after) {
    for (const [recordedFile, row] of before) {
      if (!after.has(recordedFile) || after.get(recordedFile) === row) continue;
      ready.set(recordedFile, { recordedFile, absolutePath: path.join(company.workdir, recordedFile) });
    }
  }
  // Only a recorded bill blocks the same file again, so a failed one can be resent.
  if (mediaInfo.relativePath && ready.has('receipts/recorded/' + path.basename(mediaInfo.relativePath))) {
    rememberMedia(company, mediaInfo);
  }
  // Google fails now and then. The upload and report keep stable IDs, so
  // repeating the whole sync cannot book a receipt twice.
  async function syncWithRetry(company, recorded) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await syncRecordedReceipt(company, recorded);
      } catch (err) {
        if (attempt >= syncRetryDelays.length) throw err;
        logEvent('receipt_drive_sync_retry', {
          company_slug: company.slug,
          receiptFile: recorded.recordedFile,
          attempt: attempt + 1,
          error: err.message || String(err),
        });
        await new Promise((resolve) => setTimeout(resolve, syncRetryDelays[attempt]).unref());
      }
    }
  }
  for (const recorded of ready.values()) {
    if (typeof syncRecordedReceipt === 'function') {
      void syncWithRetry(company, recorded)
        .then((result) => {
          logEvent('receipt_drive_sync_completed', {
            company_slug: company.slug,
            groupId: company.groupId,
            receiptFile: recorded.recordedFile,
            fileId: result?.fileId || '',
            fileUrl: result?.fileUrl || '',
            cached: result?.cached === true,
          });
        })
        .catch((err) => {
          logEvent('receipt_drive_sync_failed', {
            company_slug: company.slug,
            groupId: company.groupId,
            receiptFile: recorded.recordedFile,
            error: err.message || String(err),
          });
        });
    }
  }

  let trimmed = text.trim();
  // The same bill again within minutes is one delivery as far as the sender is
  // concerned, however WhatsApp split it: the first answer already covers it.
  if (duplicateOf && mediaInfo.relativePath && !String(message.body || '').trim() && sentMinutesAfter(duplicateOf, message)) {
    logEvent('duplicate_reply_suppressed', { company_slug: company.slug, groupId: company.groupId, receiptFile: duplicateOf });
    trimmed = NO_REPLY;
  }
  if (fxNotes.length && trimmed && trimmed !== NO_REPLY) trimmed += '\n\n' + fxNotes.join('\n');
  if (!trimmed || trimmed === NO_REPLY) {
    logEvent('no_reply', {
      company_slug: company.slug,
      groupId: company.groupId,
      sender: sender.contactId,
      body: message.body || '',
    });
    return;
  }

  try {
    // The sent ID ties this reply to its outgoing stanza in the socket log.
    const sent = await message.reply(trimmed);
    if (trailers.length > 0) {
      pendingConfirmations.set(company.slug, {
        senderPhone: sender.phone,
        receiptFile: trailers[trailers.length - 1].file || '',
        expiresAt: Date.now() + 24 * 60 * 60 * 1000,
      });
    }
    logEvent('reply_sent', {
      company_slug: company.slug,
      groupId: company.groupId,
      sender: sender.contactId,
      body: message.body || '',
      reply: trimmed,
      sentKey: messageKey(messageId(sent || {})) || undefined,
    });
  } catch (err) {
    logEvent('reply_failed', {
      company_slug: company.slug,
      groupId: company.groupId,
      sender: sender.contactId,
      error: err.message,
    });
    return 'send_unknown';
  }
  return 'sent';
}

function mentionFailureReply(_language) {
  return 'I am temporarily unable to process that. Please mention me again in a few minutes.';
}

async function getSenderInfo(message) {
  // Same evaluate() as getChat(); a missing display name must not drop the message.
  let contact = null;
  try {
    contact = await message.getContact();
  } catch (err) {
    console.error('Could not resolve the group sender, using their id:', err.message);
  }
  const contactId = message.author || contact?.id?._serialized || message.from || '';
  const phone = normalizePhone(contactId || contact?.number);
  const name = contact?.pushname || contact?.name || contact?.shortName || contact?.number || phone || 'Unknown';
  return { contact, contactId, phone, name };
}

const IDENTICAL_MEDIA_MS = 10 * 60 * 1000;

function recentMedia(company) {
  try {
    const all = JSON.parse(fs.readFileSync(path.join(company.workdir, '.recent-media.json'), 'utf8'));
    return Object.fromEntries(Object.entries(all).filter(([, seen]) => Date.now() - seen.at < IDENTICAL_MEDIA_MS));
  } catch {
    return {};
  }
}

function rememberMedia(company, { hash, caption }) {
  if (!hash) return;
  fs.writeFileSync(
    path.join(company.workdir, '.recent-media.json'),
    JSON.stringify({ ...recentMedia(company), [hash]: { at: Date.now(), caption } }),
  );
}

// The receipt keeps the time and sender of the photo, not of the message quoting it.
async function handleQuotedMedia(company, quoted, blacklist, logEvent, ticket, hdCopy) {
  const saved = await findSavedReceipt(company, quoted);
  if (saved) {
    logEvent('quoted_receipt_known', { company_slug: company.slug, file: saved });
    return { promptLines: [`[The quoted photo is already saved at ${saved}. Do not add it again; apply any request to that receipt. If ledger.csv has no row for it, record it now.]`] };
  }
  const sender = await getSenderInfo(quoted);
  if (blacklist?.has(sender.contactId)) return { promptLines: [] };
  const info = await handleMedia(company, quoted, sender, logEvent, ticket, hdCopy);
  if (info.duplicate || info.ignored) return info;
  if (info.relativePath) {
    logEvent('quoted_media_used', { company_slug: company.slug, file: info.relativePath });
    info.promptLines.push('[This attachment is from an earlier message the sender quoted while mentioning you: record it now as a receipt.]');
    if (info.caption) info.promptLines.push(`[Its caption: ${info.caption}]`);
  }
  return info;
}

async function handleMedia(company, message, sender, logEvent, ticket, hdCopy) {
  if (!message.hasMedia) return { promptLines: [] };

  const previous = previousReceipt(company, ticket.receiptPointer);
  if (previous) return previous;

  let media;
  // Prefer the HD child of a photo: small print is easier to read.
  const copy = await hdCopy(company, message);
  if (copy) {
    try {
      media = await downloadMessageMedia(copy);
      if (!media?.data || Buffer.byteLength(media.data, 'base64') > MAX_MEDIA_BYTES) media = null;
      else logEvent('hd_copy_used', { company_slug: company.slug });
    } catch (err) {
      media = null;
      logEvent('hd_copy_failed', { company_slug: company.slug, error: err.message });
    }
  }
  try {
    media ||= await downloadMessageMedia(message);
  } catch (err) {
    logEvent('media_download_failed', {
      company_slug: company.slug,
      groupId: company.groupId,
      sender: sender.contactId,
      error: err.message,
    });
    return { promptLines: ['[Attachment download failed. Ask the sender to resend the receipt photo if accounting action is needed.]'] };
  }

  const mimetype = String(media?.mimetype || '').toLowerCase();
  if (!media?.data) {
    logEvent('media_download_failed', {
      company_slug: company.slug,
      groupId: company.groupId,
      sender: sender.contactId,
      error: 'empty media payload',
    });
    return { promptLines: ['[Attachment download failed. Ask the sender to resend the receipt photo if accounting action is needed.]'] };
  }

  if (!mimetype.startsWith('image/') && mimetype !== 'application/pdf') {
    const isAudioOrVideo = mimetype.startsWith('audio/') || mimetype.startsWith('video/');
    logEvent('media_ignored', {
      company_slug: company.slug,
      groupId: company.groupId,
      sender: sender.contactId,
      mimetype,
      reason: isAudioOrVideo ? 'audio_or_video' : 'unsupported_mimetype',
    });
    if (isAudioOrVideo) return { ignored: true, reason: 'audio_or_video', promptLines: [] };
    return { promptLines: [`[Unsupported attachment type ${mimetype || 'unknown'} received. Only receipt photos and PDFs are supported in this group.]`] };
  }

  const buffer = Buffer.from(media.data, 'base64');
  if (buffer.length > MAX_MEDIA_BYTES) {
    logEvent('media_download_failed', {
      company_slug: company.slug,
      groupId: company.groupId,
      sender: sender.contactId,
      mimetype,
      bytes: buffer.length,
      error: 'media exceeds 10 MB cap',
    });
    return { promptLines: ['[Receipt photo was larger than the 10 MB limit. Ask the sender to resend a smaller image if accounting action is needed.]'] };
  }

  if (mimetype === 'application/pdf' && buffer.subarray(0,5).toString() !== '%PDF-') {
    return { promptLines: ['[Invalid PDF. Request another copy.]'] };
  }
  const hash = createHash('sha256').update(buffer).digest('hex').slice(0, 16);
  const caption = String(message.body || '').trim();
  if (recentMedia(company)[hash]?.caption === caption) {
    logEvent('identical_media_ignored', { company_slug: company.slug, groupId: company.groupId, contentHash: hash });
    return { duplicate: true, promptLines: [] };
  }
  const ext = extensionForMedia(mimetype, media.filename);
  const timestamp = message.timestamp ? new Date(message.timestamp * 1000) : new Date();
  const base = `${formatFileTimestamp(timestamp)}-${sender.phone || 'unknown'}`;
  const absolutePath = uniquePath(company.receiptsInboxDir, base, ext, company.receiptsRecordedDir);
  const relativePath = toPosix(path.relative(company.workdir, absolutePath));
  storeReceipt(ticket.receiptPointer, absolutePath, buffer);
  rememberReceiptMessage(company, message, relativePath);
  logEvent('receipt_saved', {
    company_slug: company.slug,
    groupId: company.groupId,
    sender: sender.contactId,
    file: relativePath,
    ...jpegDimensions(buffer),
    mimetype,
    bytes: buffer.length,
    // Tells two different message IDs carrying the same file apart from two files.
    contentHash: hash,
  });

  return { relativePath, hash, caption, promptLines: [`[Attached ${ext === "pdf" ? "PDF" : "image"} saved at ${relativePath}]`] };
}

function buildMessagePrompt({ message, sender, employeeStatus, mediaInfo, isMentioned }) {
  const sentAt = message.timestamp ? new Date(message.timestamp * 1000) : new Date();
  const body = String(message.body || '').trim() || '(no text)';
  const lines = [
    'Use $whatsapp-accountant for this turn.',
    `[Group message from ${sender.name} (${sender.phone || sender.contactId}, ${employeeStatus}) at ${formatPromptTimestamp(sentAt)}]`,
    body,
  ];
  if (isMentioned) {
    lines.push('[The bot was explicitly mentioned. Reply concisely even if this is not an accounting request. Do not change the ledger unless accounting action is requested.]');
  }
  lines.push(...(mediaInfo.promptLines || []));
  return lines.join('\n');
}

function isReceiptConfirmationAcknowledgment(value) {
  const normalized = String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized || normalized.length > 80) return false;
  return [
    /^ok(?:ay)?$/,
    /^yes(?: correct)?$/,
    /^correct$/,
    /^confirmed$/,
    /^looks good$/,
    /^all good$/,
    /^thanks?(?: you)?$/,
  ].some((pattern) => pattern.test(normalized));
}

function receiptConfirmationReply(language) {
  const normalized = String(language || '').toLowerCase();
  if (normalized.startsWith('de')) return 'Bestätigt. Der Beleg wurde gespeichert.';
  if (normalized.startsWith('fr')) return 'Confirmé. Le reçu a été enregistré.';
  if (normalized.startsWith('es')) return 'Confirmado. El recibo se ha guardado.';
  return 'Confirmed. The receipt has been saved.';
}

function extractDuplicateMarker(reply) {
  let duplicateOf = null;
  const text = String(reply || '').replace(/(?:^|\r?\n)\[DUPLICATE\s+receipt_file=([^\]\r\n]+)\][ \t]*/g, (match, file) => {
    duplicateOf = file.trim();
    return '\n';
  });
  return { text: duplicateOf ? text.trim() : reply, duplicateOf };
}

// A receipt file is named after the time of the message that brought it.
function sentMinutesAfter(receiptFile, message, minutes = 10) {
  const at = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})-/.exec(path.basename(receiptFile));
  if (!at || !message.timestamp) return false;
  const [, y, mo, d, h, mi, s] = at.map(Number);
  const gap = message.timestamp * 1000 - new Date(y, mo - 1, d, h, mi, s).getTime();
  return gap >= 0 && gap <= minutes * 60 * 1000;
}

function extractRecordedTrailers(reply) {
  const trailers = [];
  const text = String(reply || '').replace(/(?:^|\r?\n)\[RECORDED\s+([^\]\r\n]+)\][ \t]*/g, (match, body) => {
    trailers.push(parseTrailerAttributes(body));
    return '\n';
  });
  return { text: text.trim(), trailers };
}

function parseTrailerAttributes(body) {
  const attrs = {};
  const re = /([a-zA-Z_][a-zA-Z0-9_]*)=("[^"]*"|\S+)/g;
  let match;
  while ((match = re.exec(body))) {
    attrs[match[1]] = match[2].replace(/^"|"$/g, '');
  }
  return attrs;
}

function moveRecordedReceipt(company, trailer, logEvent) {
  if (!trailer.file) return null;
  try {
    const source = safeResolve(company.workdir, trailer.file);
    const inbox = path.resolve(company.receiptsInboxDir);
    if (!source.startsWith(`${inbox}${path.sep}`)) throw new Error('recorded file is not in receipts/inbox');
    if (!fs.existsSync(source)) throw new Error('recorded file is missing from inbox');
    const destination = uniqueDestination(company.receiptsRecordedDir, path.basename(source));
    fs.renameSync(source, destination);
    logEvent('receipt_recorded', {
      company_slug: company.slug,
      groupId: company.groupId,
      file: trailer.file,
      recordedFile: toPosix(path.relative(company.workdir, destination)),
      amount: trailer.amount || '',
      currency: trailer.currency || '',
    });
    return {
      recordedFile: toPosix(path.relative(company.workdir, destination)),
      absolutePath: destination,
    };
  } catch (err) {
    logEvent('receipt_recorded', {
      company_slug: company.slug,
      groupId: company.groupId,
      file: trailer.file,
      amount: trailer.amount || '',
      currency: trailer.currency || '',
      moveError: err.message,
    });
    return null;
  }
}

function ensureDailyLedgerBackup(company, logEvent) {
  try {
    if (!fs.existsSync(company.ledgerPath)) return;
    fs.mkdirSync(company.backupsDir, { recursive: true });
    const today = new Date().toISOString().slice(0, 10);
    const backupPath = path.join(company.backupsDir, `${today}.csv`);
    if (!fs.existsSync(backupPath)) {
      fs.copyFileSync(company.ledgerPath, backupPath);
      logEvent('ledger_backup_created', {
        company_slug: company.slug,
        backup: toPosix(path.relative(company.workdir, backupPath)),
      });
    }
    rotateBackups(company.backupsDir, 30);
  } catch (err) {
    logEvent('ledger_backup_failed', { company_slug: company.slug, error: err.message });
  }
}

function rotateBackups(backupsDir, keep) {
  const backups = fs.readdirSync(backupsDir)
    .filter((name) => /^\d{4}-\d{2}-\d{2}\.csv$/.test(name))
    .sort();
  for (const name of backups.slice(0, Math.max(0, backups.length - keep))) {
    fs.unlinkSync(path.join(backupsDir, name));
  }
}

function extensionForMedia(mimetype, filename = '') {
  if (mimetype === 'application/pdf') return 'pdf';
  const fromName = path.extname(filename || '').replace(/^\./, '').toLowerCase();
  if (/^[a-z0-9]{1,8}$/.test(fromName)) return fromName;
  const map = {
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'image/heic': 'heic',
    'image/heif': 'heif',
  };
  return map[mimetype] || 'jpg';
}

function uniquePath(dir, base, ext, recordedDir) {
  fs.mkdirSync(dir, { recursive: true });
  for (let i = 0; i < 1000; i += 1) {
    const suffix = i === 0 ? '' : `-${i}`;
    const candidate = path.join(dir, `${base}${suffix}.${ext}`);
    if (!fs.existsSync(candidate) && !fs.existsSync(path.join(recordedDir, path.basename(candidate)))) return candidate;
  }
  throw new Error('could not allocate receipt filename');
}

function uniqueDestination(dir, basename) {
  fs.mkdirSync(dir, { recursive: true });
  const ext = path.extname(basename);
  const stem = basename.slice(0, basename.length - ext.length);
  for (let i = 0; i < 1000; i += 1) {
    const suffix = i === 0 ? '' : `-${i}`;
    const candidate = path.join(dir, `${stem}${suffix}${ext}`);
    if (!fs.existsSync(candidate)) return candidate;
  }
  throw new Error('could not allocate recorded receipt filename');
}

function safeResolve(root, relativePath) {
  const resolved = path.resolve(root, relativePath);
  const normalizedRoot = path.resolve(root);
  if (resolved !== normalizedRoot && !resolved.startsWith(`${normalizedRoot}${path.sep}`)) {
    throw new Error('path escapes company workspace');
  }
  return resolved;
}

function formatFileTimestamp(date) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function formatPromptTimestamp(date) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function toPosix(value) {
  return value.split(path.sep).join('/');
}

module.exports = {
  createCompanyMessageHandler,
  extractRecordedTrailers,
  isReceiptConfirmationAcknowledgment,
  receiptConfirmationReply,
};
