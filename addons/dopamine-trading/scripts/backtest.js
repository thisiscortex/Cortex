#!/usr/bin/env node
const fs = require('fs');
const path = require('path');

function argValue(name, fallback) {
  const idx = process.argv.indexOf(name);
  if (idx >= 0 && process.argv[idx + 1]) return process.argv[idx + 1];
  return fallback;
}

const inputPath = path.resolve(process.cwd(), argValue('--input', './references/sample-pnl-stream.json'));
const rulesPath = path.resolve(process.cwd(), argValue('--rules', './config/rules.json'));

const ticks = JSON.parse(fs.readFileSync(inputPath, 'utf8'));
const rulesRoot = JSON.parse(fs.readFileSync(rulesPath, 'utf8'));
if (!rulesRoot || !Array.isArray(rulesRoot.rules)) {
  throw new Error('rules.json must use strict format: {"rules":[...]}');
}

const rules = rulesRoot.rules;
const triggered = {};

function checkCondition(pnl, cond) {
  if (!cond) return false;
  const v = Number(cond.pnl);
  switch (cond.operator) {
    case 'gte': return pnl >= v;
    case 'gt': return pnl > v;
    case 'lte': return pnl <= v;
    case 'lt': return pnl < v;
    case 'eq': return pnl === v;
    default: return false;
  }
}

for (const tick of ticks) {
  const pid = tick.positionId;
  if (!triggered[pid]) triggered[pid] = new Set();

  const candidates = rules.filter((r) =>
    Array.isArray(r.position) && r.position.includes(tick.side) && checkCondition(Number(tick.pnl), r.doWhen)
  );

  for (const rule of candidates) {
    if (triggered[pid].has(rule.id)) continue;
    triggered[pid].add(rule.id);
    console.log(JSON.stringify({
      ts: tick.ts,
      positionId: pid,
      pnl: tick.pnl,
      ruleId: rule.id,
      action: rule.action
    }));
  }
}
