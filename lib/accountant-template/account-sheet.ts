import { openAccountantGoogle, sheetRange, sheetTabs, sheetValues } from '../accountant-google-api';
import type { Chart } from './chart';

/** A company's own account codes, which replace the public chart lookup. */
export type AccountList = [code: string, description: string][];

const CODE_HEADER = /^(account ?(code|no\.?|number)?|code|kto|konto|kontonr\.?|compte|n[°o]\.?|number|nr\.?|mã( ?(tk|tài khoản))?|số ?(tk|tài khoản)|tài khoản)$/i;
const TEXT_HEADER = /(name|description|use|purpose|libell|intitul|bezeichnung|reference|tên|diễn giải|mô tả)/i;
const cell = (value: unknown) => String(value ?? '').replace(/[\x00-\x1f]+/g, ' ').trim();

export function parseAccountRows(values: unknown[][]): AccountList {
  const rows = values.map((row) => row.map(cell)).filter((row) => row.some(Boolean));
  const header = rows.slice(0, 10).findIndex((row) => row.some((v) => CODE_HEADER.test(v)));
  const codeColumn = header < 0 ? 0 : rows[header].findIndex((v) => CODE_HEADER.test(v));
  let textColumns = header < 0 ? [] : rows[header].flatMap((v, i) => (i !== codeColumn && TEXT_HEADER.test(v) ? [i] : []));
  if (!textColumns.length) textColumns = [codeColumn + 1];
  const accounts = new Map<string, string>();
  for (const row of rows.slice(header + 1)) {
    const code = row[codeColumn] ?? '';
    // Headings and ranges are not posting accounts.
    if (!/\d/.test(code) || code.length > 48 || /\d\s*[-–]\s*\d{3,}/.test(code)) continue;
    const text = [...new Set(textColumns.map((i) => row[i]).filter(Boolean))].join(' / ').slice(0, 240);
    accounts.set(code, accounts.get(code) || text);
  }
  if (!accounts.size) throw Error('No account codes found. Put codes and their descriptions in two columns.');
  if (accounts.size > 1200) throw Error('The account code sheet exceeds 1200 accounts.');
  return [...accounts];
}

export async function readAccountSheet(url: string): Promise<AccountList> {
  const id = url.match(/\/d\/([\w-]+)/)?.[1];
  if (!id) throw Error('Invalid account code sheet.');
  const google = await openAccountantGoogle('sheets');
  const gid = url.match(/gid=(\d+)/)?.[1];
  const tabs = await sheetTabs(google, id);
  const tab = gid === undefined ? tabs[0] : tabs.find((t) => t.sheetId === Number(gid));
  if (!tab) throw Error('The account code sheet tab was not found.');
  return parseAccountRows(await sheetValues(google, id, sheetRange(tab.title, 'A1:Z2000')));
}

// The sheet is authoritative. Accounts the company posted historically stay
// listed (bank and counter accounts), without a description from the sheet.
export function applyAccountSheet(chart: Chart, accounts: AccountList, url: string): Chart {
  const history = new Map(chart.entries.filter((e) => e[3] > 0).map((e) => [e[0], e]));
  const entries: Chart['entries'] = accounts.map(([code, text]) => {
    const seen = history.get(code);
    history.delete(code);
    return [code, seen?.[1] || text || 'unknown', text || 'listed in the company sheet', seen?.[3] || 0];
  });
  for (const [code, use, , count] of history.values()) entries.push([code, use, '', count]);
  const result: Chart = {
    ...chart,
    entries,
    reference: { framework: 'Company account code sheet', url, edition: 'company sheet', company: true },
    retrieved: new Date().toISOString(),
  };
  if (JSON.stringify(result).length > 64000) throw Error('Account list exceeds the worker context limit.');
  return result;
}
