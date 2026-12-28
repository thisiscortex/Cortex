'use strict';

// Foreign bills are booked in the company currency at the official rate of the
// bill date. The host looks the rate up, so the agent never guesses one.
// Source: Swiss customs (BAZG), CHF per unit; only the date is sent.
const fs = require('fs');
const path = require('path');
const { parseCsv } = require('./config');

const RATES_URL = 'https://www.backend-rates.bazg.admin.ch/api/xmldaily?d=';

function parseRates(xml) {
  const date = /<datum>\s*(\d{2}\.\d{2}\.\d{4})/.exec(xml)?.[1];
  const rates = new Map([['CHF', 1]]);
  for (const [, code, body] of xml.matchAll(/<devise code="([a-z]{3})">([\s\S]*?)<\/devise>/g)) {
    const units = Number(/<waehrung>\s*(\d+)/.exec(body)?.[1]);
    const rate = Number(/<kurs>\s*([\d.]+)/.exec(body)?.[1]);
    if (units > 0 && rate > 0) rates.set(code.toUpperCase(), rate / units);
  }
  return { date, rates };
}

async function fetchRates(day, fetchImpl = fetch) {
  const response = await fetchImpl(RATES_URL + day.replaceAll('-', ''), { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error('Exchange rate service answered HTTP ' + response.status + '.');
  const parsed = parseRates(await response.text());
  if (!parsed.date) throw new Error('No official rate for ' + day + '.');
  return parsed;
}

function convert(amount, from, to, { rates, date }) {
  if (!rates.has(from) || !rates.has(to)) throw new Error('No official rate for ' + from + ' to ' + to + '.');
  const rate = rates.get(from) / rates.get(to);
  const digits = new Intl.NumberFormat('en', { style: 'currency', currency: to }).resolvedOptions().maximumFractionDigits;
  return { from, to, amount, rate: Number(rate.toPrecision(6)), date, value: Number((amount * rate).toFixed(digits)) };
}

// How the report's posting text states a conversion, e.g. "EUR 31.50 → CHF 29.38".
function money(amount, currency) {
  const digits = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits;
  return currency + ' ' + amount.toFixed(digits);
}

function memo(c) {
  return money(c.amount, c.from) + ' → ' + money(c.value, c.to);
}

// The figure and the memo are both in the posting.
function applied(post, c) {
  return holds(post, c.value) && JSON.stringify([post.partialRows, post.input]).includes(memo(c));
}

function ledgerRows(company) {
  try {
    const [header, ...rows] = parseCsv(fs.readFileSync(company.ledgerPath, 'utf8'));
    return rows.map((row) => Object.fromEntries(header.map((name, i) => [name, String(row[i] ?? '').trim()])));
  } catch {
    return [];
  }
}

function postingPath(company, receiptFile) {
  return path.join(company.workdir, path.basename(receiptFile) + '.posting.json');
}

function readPosting(company, receiptFile) {
  try {
    return JSON.parse(fs.readFileSync(postingPath(company, receiptFile), 'utf8'));
  } catch {
    return null;
  }
}

// Whether the posting carries the converted figure the host asked for.
// Templates take it either as written or in minor units (93.28 or 9328).
function holds(post, value) {
  const forms = new Set([value, Math.round(value * 100)]);
  const has = (node) =>
    forms.has(node) || (!!node && typeof node === 'object' && Object.values(node).some(has));
  return has(post?.partialRows) || has(post?.input);
}

// The report refuses hand-written rows that name nothing uncertain, and the
// agent is told a pending conversion is not. With `failed`, also remember that
// there is no rate, so the bill is not asked about again on every later turn.
function settle(company, receiptFile, reason, failed) {
  const post = readPosting(company, receiptFile);
  if (!post) return;
  const next = { ...post };
  if (post.partialRows && !post.uncertainFields?.length) next.uncertainFields = [reason];
  if (failed) next.fx = failed;
  if (JSON.stringify(next) !== JSON.stringify(post)) {
    fs.writeFileSync(postingPath(company, receiptFile), JSON.stringify(next));
  }
}

// Ledger rows in a foreign currency that still need the company-currency figure.
// With a report template, the posting remembers what was applied, so a row that
// was missed earlier is picked up on a later turn. Without one, only this turn's.
function foreignRows(company, changed) {
  if (!company.currency) return [];
  return ledgerRows(company)
    .filter((row) => {
      const amount = Number(row.amount);
      if (!row.receipt_file || !/^[A-Z]{3}$/.test(row.currency) || row.currency === company.currency) return false;
      if (!(amount > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(row.bill_date)) return false;
      if (company.autoCorrectOldRecords === false && !changed.has(row.receipt_file)) return false;
      if (!company.reportTemplateUrl) return changed.has(row.receipt_file);
      const post = readPosting(company, row.receipt_file);
      if (!post) return false;
      const same = post.fx?.from === row.currency && post.fx.amount === amount;
      return !(same && (post.fx.unavailable || applied(post, post.fx)));
    })
    .slice(-3);
}

// Keeps what was applied, only once the figure is really in the posting.
function markApplied(company, receiptFile, conversion) {
  const post = readPosting(company, receiptFile);
  if (!applied(post, conversion)) return false;
  if (post.partialRows && !post.uncertainFields?.length) post.uncertainFields = ['company-currency amount converted by the host'];
  fs.writeFileSync(postingPath(company, receiptFile), JSON.stringify({ ...post, fx: conversion }));
  return true;
}

function note(row, c) {
  return `💱 ${row.vendor ? row.vendor + ': ' : ''}${c.from} ${c.amount} = ${c.to} ${c.value} (1 ${c.from} = ${c.rate} ${c.to}, BAZG ${c.date})`;
}

// The bill is recorded, but the report lacks its company-currency figure.
function missing(row, to) {
  return `⚠️ ${row.vendor ? row.vendor + ': ' : ''}${row.currency} ${Number(row.amount)} → ${to} ?`;
}

module.exports = { convert, fetchRates, foreignRows, markApplied, memo, missing, note, parseRates, settle };
