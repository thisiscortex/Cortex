import type { ReportProgress } from './progress';
import { companyChart, validateDecisions, type Decision } from './chart';
import { createHash } from 'node:crypto';

export type Value = string | number | boolean | null;
export type Cell = {
  label?: Value;
  userEnteredFormat?: Record<string, unknown>;
  dataValidation?: Record<string, unknown>;
  formula?: string;
};
export type Layout = {
  header: Value[];
  rows: Value[][];
  styles: Cell[][];
  widths?: number[];
  separator?: string;
  eol?: string;
  bom?: boolean;
  quote?: boolean;
  locale?: string;
  footer?: Cell[];
};
export type Invoice = {
  amount: string;
  billDate: string;
  description: string;
  vendor: string;
  currency: string;
  receiptFile: string;
  receiptUrl: string;
  submittedBy: string;
  recordedAt: string;
  status: string;
};
import type { Program } from './author';
import { isolate, type Runner } from './isolate';

export type Posting = {
  partialRows?: Value[][];
  uncertainFields?: string[];
  decisions?: Decision[];
  pattern?: number;
  invoice?: string;
  version?: string;
  distinct?: boolean;
  input?: Record<string, unknown>;
};
export function digest(data: unknown) {
  return createHash('sha256').update(JSON.stringify(data)).digest('hex');
}
function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function checkRows(result: unknown, width: number, allowLinkOnly = false): asserts result is Value[][] {
  if (
    !Array.isArray(result) ||
    !result.length ||
    result.length > 250 ||
    result.some(
      (r) =>
        !Array.isArray(r) ||
        r.length !== width ||
        (!allowLinkOnly && r.every((c) => c === null || c === '')) ||
        r.some(
          (c) =>
            !(
              c === null ||
              typeof c === 'boolean' ||
              (typeof c === 'number' && Number.isFinite(c)) ||
              (typeof c === 'string' &&
                c.length <= 32000 &&
                !/^\s*[=+@-]/.test(c.replace(/^[-+]\d+(\.\d+)?$/, '')))
            ),
        ),
    )
  )
    throw Error('Expected safe scalar cells in complete rows of width ' + width);
}
function generate(run: Runner, program: Program, input: unknown, serial: unknown, pattern: unknown) {
  if (
    !object(input) ||
    !Number.isInteger(pattern) ||
    !program.scenarios[Number(pattern)] ||
    !Number.isSafeInteger(serial)
  )
    throw Error('Expected {input:object, serial:integer, pattern:zero-based index}.');
  const rows = run('build', input, serial, pattern);
  checkRows(rows, program.columns.length);
  if (run('validate', rows) !== true) throw Error('Generated validation rejected this block.');
  return rows;
}
function compare(actual: Value[][], expected: Value[][]) {
  if (expected.length !== actual.length)
    throw Error('Expected ' + expected.length + ' rows, got ' + actual.length);
  for (const [i, row] of expected.entries())
    for (const [j, value] of row.entries())
      if (actual[i][j] !== value)
        throw Error(
          'Row ' +
            (i + 1) +
            ' column ' +
            (j + 1) +
            ' expected ' +
            JSON.stringify(value)?.slice(0, 90) +
            ' got ' +
            JSON.stringify(actual[i][j])?.slice(0, 90),
        );
}
export function checkLayout({ header, rows }: Layout) {
  if (
    !header?.length ||
    header.length > 100 ||
    header.some((h) => typeof h !== 'string' || !h.trim()) ||
    new Set(header).size !== header.length
  )
    throw Error('Use one header row with distinct names, up to 100 columns.');
  if (rows.length > 10000 || rows.length * header.length > 300000 || rows.some((r) => r.length !== header.length))
    throw Error('Check template size and row widths.');
}
export async function compile(layout: Layout, program: Program, attempt = 1, report?: ReportProgress) {
  report?.({ stage: 'testing', attempt });
  checkLayout(layout);
  const { header, rows, styles, ...base } = layout;
  if (
    !program ||
    JSON.stringify(program).length > 96000 ||
    !Array.isArray(program.columns) ||
    program.columns.length !== header.length ||
    !program.columns.every((x) => typeof x === 'string' && x.trim()) ||
    !Array.isArray(program.groupBy) ||
    !program.groupBy.every((i) => Number.isInteger(i) && i >= 0 && i < header.length) ||
    !Array.isArray(program.scenarios) ||
    !program.scenarios.length ||
    program.scenarios.length > 80 ||
    !Array.isArray(program.questions) ||
    !program.questions.every((q) => typeof q === 'string') ||
    ![program.instructions, program.build, program.decode, program.validate].every(
      (x) => typeof x === 'string' && x.trim(),
    )
  )
    throw Error('Incomplete generated skill or column definitions.');
  const run = await isolate(program);
  const deadline = Date.now() + 20000;
  const patterns = program.scenarios.map(({ name, when, inputJson, invalidJson, expectedJson }, index) => {
    try {
      if (typeof name !== 'string' || !name.trim() || typeof when !== 'string' || !when.trim())
        throw Error('Missing scenario instructions.');
      const input = JSON.parse(inputJson),
        invalid = JSON.parse(invalidJson),
        expected = JSON.parse(expectedJson);
      checkRows(expected, header.length);
      const test = generate(run, program, input, 701, index);
      compare(test, expected);
      compare(generate(run, program, input, 701, index), test);
      if (!object(invalid)) throw Error('Invalid test must be an object.');
      let rejected = false;
      try {
        generate(run, program, invalid, 701, index);
      } catch (error) {
        if (/interrupted|out of memory|stack overflow|input too large/i.test(String(error))) throw error;
        rejected = true;
      }
      if (!rejected) throw Error('Negative test accepted invalid input.');
      if (run('validate', []) === true) throw Error('Validator accepts empty blocks.');
      return { kind: name, examples: [when], input, lines: test, formats: [] as Cell[][], count: 0 };
    } catch (e) {
      throw Error('Scenario ' + index + ': ' + String(e));
    }
  });
  const groups = new Map<string, number[]>();
  rows.forEach((r, i) => {
    const key = program.groupBy.length ? JSON.stringify(program.groupBy.map((j) => r[j])) : String(i);
    const indices = groups.get(key) || [];
    indices.push(i);
    groups.set(key, indices);
  });
  const sizes: Record<string, number> = {};
  let completed = 0;
  const interval = Math.max(1, Math.ceil(groups.size / 40));
  for (const ids of groups.values()) {
    if (Date.now() > deadline) throw Error('Replay exceeded time limit.');
    if (ids.length > 250) throw Error('Check grouping columns. Block exceeds row limit.');
    const block = ids.map((i) => rows[i]);
    sizes[block.length] = (sizes[block.length] || 0) + 1;
    try {
      const decoded = run('decode', block);
      if (!object(decoded)) throw Error('decode must return an object');
      const result = generate(run, program, decoded.input, decoded.serial, decoded.pattern);
      compare(result, block);
      const p = patterns[Number(decoded.pattern)];
      if (!p.count) p.formats = ids.map((i) => styles[i + 1] || []);
      p.count++;
    } catch (e) {
      throw Error('Replay at source row ' + (ids[0] + 2) + ': ' + String(e));
    }
    completed++;
    if (completed % interval === 0 || completed === groups.size)
      report?.({ stage: 'replaying', completed, total: groups.size, attempt });
    if (completed % 50 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
  }
  for (const p of patterns) {
    if (rows.length && !p.count) throw Error('Scenario missing historical evidence: ' + p.kind);
    if (!p.formats.length) p.formats = [styles[1] || []];
    for (const [i, line] of p.lines.entries()) checkFormulaSlots(line, p.formats[i] || p.formats[0]);
  }
  const skill = {
    chart: companyChart(program.ledger, header.length, rows),
    ...base,
    header,
    headerStyle: styles[0] || [],
    roles: program.columns,
    program,
    sourceHash: digest(layout),
    patterns,
    sizes,
    documents: groups.size,
    records: rows.length,
    evidence: header.map((_, j) => [...new Set(rows.map((r) => r[j]).filter((v) => v != null))].slice(0, 3)),
    tests: { attempt, positive: patterns.length, negative: patterns.length, replayed: groups.size },
  };
  return { ...skill, version: digest(skill) };
}
function checkFormulaSlots(row: Value[], format: Cell[]) {
  if (row.some((v, j) => format[j]?.formula && v !== null)) throw Error('Generated data overwrites a formula.');
}
export type Skill = Awaited<ReturnType<typeof compile>>;
export async function render(skill: Skill, receipt: Invoice, post: Posting, serial: number) {
  if (!['recorded', 'needs_review'].includes(receipt.status)) throw Error('Invalid receipt status.');
  if (!skill.program || !skill.tests || post.version !== skill.version)
    throw Error('Relearn and approve this template.');
  const pattern = skill.patterns[post.pattern!];
  if (!pattern) throw Error('Unknown posting pattern.');
  const formats = pattern.formats;
  let rows: Value[][];
  if (post.partialRows !== undefined) {
    if (
      !Array.isArray(post.uncertainFields) ||
      !post.uncertainFields.length ||
      !post.uncertainFields.every((field) => typeof field === 'string' && field.trim())
    )
      throw Error('Name uncertain fields for incomplete receipts.');
    checkRows(post.partialRows, skill.header.length, !!receipt.receiptUrl && post.partialRows.length === 1);
    rows = post.partialRows.map((row) => row.map((v) => (v === '$serial' ? serial : v)));
    const chart = skill.chart;
    if (chart) {
      const allowed = new Set(chart.entries.map(([code]) => code));
      for (const row of rows) {
        if (row.some((v) => v !== null && v !== '') && !String(row[chart.account] ?? '').trim())
          throw Error('Assign the closest account code to every ledger line.');
        for (const i of [chart.account, chart.counter]) {
          const code = String(row[i] ?? '');
          if (code && !allowed.has(code) && !(i === chart.counter && chart.markers.includes(code)))
            throw Error('Unknown chart code.');
        }
      }
    }
  } else {
    rows = generate(await isolate(skill.program), skill.program, post.input, serial, post.pattern);
    if (skill.chart) validateDecisions(skill.chart, rows, post.decisions);
  }
  rows.forEach((r, i) => checkFormulaSlots(r, formats[i] || formats[0]));
  return rows;
}
