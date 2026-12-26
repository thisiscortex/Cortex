import type { Program } from './author';
import type { Value } from './skill';

export type Reference = { framework: string; url: string; edition: string; accounts: string[][] };
export type Chart = {
  country: string;
  language: string;
  basis: string;
  markers: string[];
  account: number;
  counter: number;
  side: number;
  entries: [string, string, string, number][];
  reference?: Omit<Reference, 'accounts'> & { company?: boolean };
  retrieved?: string;
};
function clean(value: string, max: number) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\x00-\x1f]/.test(value))
    throw Error('Invalid account directory field.');
  return value.trim();
}
export function companyChart(ledger: Program['ledger'], width: number, rows: Value[][]): Chart | undefined {
  if (!ledger) return;
  const { account, counter, side, country, language, basis, markers, observed } = ledger;
  const columns = [account, counter, side].filter((i) => i !== -1);
  if (
    columns.some((i) => !Number.isInteger(i) || i < 0 || i >= width) ||
    new Set(columns).size !== columns.length ||
    (account === -1 && counter !== -1)
  )
    throw Error('Check ledger field indices.');
  if (account === -1) return;
  const counts = new Map<string, number>();
  for (const row of rows)
    for (const i of [account, counter]) {
      if (i < 0 || row[i] == null || row[i] === '') continue;
      const value = clean(String(row[i]), 48);
      if (markers.includes(value)) {
        if (i === account) throw Error('An account cannot be a split marker.');
        continue;
      }
      counts.set(value, (counts.get(value) || 0) + 1);
    }
  if (markers.some((m) => !rows.some((r) => r[counter] === m))) throw Error('Only use observed counter markers.');
  const names = new Map(observed.map(([code, use]) => [clean(code, 48), clean(use, 240)]));
  return {
    account,
    counter,
    side,
    country,
    language,
    basis,
    markers,
    entries: [...counts].map(([code, n]) => [code, names.get(code) || 'unknown', '', n]),
  };
}
export function mergeChart(chart: Chart, source: Reference): Chart {
  const url = new URL(source.url);
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    !source.accounts.length ||
    source.accounts.length > 1200
  )
    throw Error('Missing public chart of accounts.');
  const reference = {
    framework: clean(source.framework, 200),
    url: url.href,
    edition: clean(source.edition, 160),
  };
  const entries = new Map(
    chart.entries.map(([code, use, , n]) => [code, [code, use, '', n] as Chart['entries'][number]]),
  );
  for (const [raw, description] of source.accounts) {
    const code = clean(raw, 48),
      entry = entries.get(code) ?? [code, '', '', 0];
    const meaning = clean(description, 240);
    entry[2] = [...new Set([entry[2], meaning].filter(Boolean))].join(' / ');
    entries.set(code, entry);
  }
  if (!chart.entries.some(([code]) => entries.get(code)?.[2]))
    throw Error('No overlap with the company accounts. Check the jurisdiction.');
  const result = { ...chart, reference, entries: [...entries.values()], retrieved: new Date().toISOString() };
  if (JSON.stringify(result).length > 64000) throw Error('Account list exceeds the worker context limit.');
  return result;
}
export type Decision = { account: string; counter: string; side: string; reason: string; confirmation?: string };
export function validateDecisions(chart: Chart, rows: Value[][], decisions?: Decision[]) {
  const codes = new Map(chart.entries.map((e) => [e[0], e[3]]));
  if (!chart.reference || !Array.isArray(decisions) || decisions.length !== rows.length)
    throw Error('Explain each ledger line against the approved chart.');
  for (const [i, row] of rows.entries()) {
    const d = decisions[i],
      a = String(row[chart.account] ?? ''),
      b = String(row[chart.counter] ?? ''),
      s = String(row[chart.side] ?? '');
    if (
      !codes.has(a) ||
      (b && !codes.has(b) && !chart.markers.includes(b)) ||
      d?.account !== a ||
      d.counter !== b ||
      d.side !== s ||
      typeof d.reason !== 'string' ||
      !d.reason.trim() ||
      d.reason.length > 700
    )
      throw Error('Review account selection and evidence for line ' + (i + 1));
  }
}
