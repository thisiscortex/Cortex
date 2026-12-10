#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CALLS = new Set(['function_call', 'custom_tool_call']);
const OUTPUTS = new Set(['function_call_output', 'custom_tool_call_output']);
const time = (row) => Date.parse(row.timestamp);
const round = (ms) => Math.round(ms) / 1000;

/** Metadata only: never return prompt text, tool arguments, output bodies or credentials. */
export function analyzeToolCallLatency(rows) {
  const turns = [];
  let active = null;
  for (const row of rows) {
    const p = row.payload ?? {};
    if (row.type === 'event_msg' && p.type === 'task_started') {
      active = { id: p.turn_id, start: time(row), end: time(row), complete: false, calls: [], outputs: new Map(), usage: null };
      turns.push(active);
    }
    if (!active) continue;
    if (Number.isFinite(time(row))) active.end = time(row);
    if (row.type === 'response_item' && CALLS.has(p.type)) active.calls.push(row);
    if (row.type === 'response_item' && OUTPUTS.has(p.type)) active.outputs.set(p.call_id, row);
    if (row.type === 'token_usage_record') active.usage = p.turn_token_usage ?? null;
    if (row.type === 'event_msg' && p.type === 'task_complete') {
      active.complete = true;
      active.duration = p.duration_ms;
      active = null;
    }
  }
  return turns.map((turn) => {
    const durations = [], intervals = [], names = {}, nested = {};
    let failed = 0;
    for (const row of turn.calls) {
      const p = row.payload;
      names[p.name] = (names[p.name] ?? 0) + 1;
      for (const match of String(p.arguments ?? p.input ?? '').matchAll(/\btools\.([A-Za-z0-9_]+)\s*\(/g)) {
        nested[match[1]] = (nested[match[1]] ?? 0) + 1;
      }
      const output = turn.outputs.get(p.call_id);
      if (!output) continue;
      const start = time(row), end = time(output);
      if (Number.isFinite(start) && Number.isFinite(end) && end >= start) {
        durations.push(end - start);
        intervals.push([start, end]);
      }
      const value = output.payload.output;
      const body = typeof value === 'string' ? value
        : Array.isArray(value) ? value.map((entry) => entry.text ?? '').join('\n') : JSON.stringify(value);
      // Error count is a best-effort signal, not an interpretation of tool success.
      if (/Script (?:failed|error)|"isError"\s*:\s*true|(?:\\?"error\\?")\s*:|(?:\\?"exit_code\\?")\s*:\s*[1-9]/.test(body ?? '')) failed += 1;
    }
    // Union intervals so parallel tools do not double-count wall time.
    let toolMs = 0, previous = null;
    for (const current of intervals.sort((a, b) => a[0] - b[0])) {
      if (previous && current[0] <= previous[1]) previous[1] = Math.max(previous[1], current[1]);
      else {
        if (previous) toolMs += previous[1] - previous[0];
        previous = [...current];
      }
    }
    if (previous) toolMs += previous[1] - previous[0];
    const total = Number.isFinite(turn.duration) ? turn.duration : turn.end - turn.start;
    return {
      turn_id: turn.id, complete: turn.complete, elapsed_seconds: round(total),
      tool_calls: turn.calls.length, matched_outputs: durations.length,
      tool_wall_seconds: round(toolMs), outside_tool_seconds: round(Math.max(0, total - toolMs)),
      mean_tool_seconds: durations.length ? round(durations.reduce((a, b) => a + b, 0) / durations.length) : 0,
      error_signals: failed, tool_names: names, nested_tool_references: nested,
      ...(turn.usage ? { tokens: turn.usage } : {}),
    };
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const file = process.argv[2];
    if (process.argv.length !== 3 || !path.isAbsolute(file ?? '')) throw new Error('Use an absolute rollout JSONL path.');
    const rows = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((line) => line.trim()).map((line) => JSON.parse(line));
    process.stdout.write(JSON.stringify(analyzeToolCallLatency(rows), null, 2) + '\n');
  } catch {
    process.stderr.write('Could not analyze rollout; supply a readable, valid JSONL transcript.\n');
    process.exitCode = 1;
  }
}
