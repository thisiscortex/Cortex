import type { ReportProgress } from './progress';
import { parse } from 'csv-parse/sync';
import {
  openAccountantGoogle,
  sheetColumn,
  sheetRange,
  sheetTabs,
  spreadsheetPath,
} from '../accountant-google-api';
import { compile, checkLayout, type Layout, type Cell, type Value } from './skill';
import { author, type Program } from './author';
import type { AccountantCompany } from '../accountant-config';

type GridCell = Cell & {
  userEnteredValue?: { numberValue?: number; stringValue?: string; boolValue?: boolean; formulaValue?: string };
};
function formula(value?: string) {
  if (
    value &&
    (!/^=[A-Z0-9$+*/(),. :%-]+$/i.test(value) ||
      /[a-z_]+\s*\(/gi.test(value.replace(/\b(SUM|ROUND|IF|ABS|MIN|MAX)\(/gi, '(')))
  )
    throw Error('Unsupported formula. External references are disabled.');
  return value;
}
function finish(grid: GridCell[][], extra: Partial<Layout> = {}): Layout {
  while (grid.length && !grid.at(-1)?.some((c) => c.userEnteredValue)) grid.pop();
  const width = grid[0]?.length;
  if (!width || grid.some((r) => r.slice(width).some((c) => c.userEnteredValue)))
    throw Error('Review header and occupied columns.');
  const values = grid.map((r) =>
    Array.from({ length: width }, (_, i) => {
      const v = r[i]?.userEnteredValue;
      return v?.numberValue ?? v?.stringValue ?? v?.boolValue ?? null;
    }),
  );
  const styles = grid.map((row) =>
    Array.from({ length: width }, (_, i) => {
      const c = row[i] || {};
      if (c.dataValidation && JSON.stringify(c.dataValidation).includes('='))
        throw Error('Validation references another range. Review this template.');
      return {
        userEnteredFormat: c.userEnteredFormat,
        dataValidation: c.dataValidation,
        formula: formula(c.userEnteredValue?.formulaValue),
      };
    }),
  );
  let footer;
  if (styles.length > 2 && styles.at(-1)?.some((c) => /^=SUM\(\$?[A-Z]+\$?2:/i.test(c.formula || ''))) {
    const last = values.pop()!;
    footer = styles.pop()!.map((c, i) => ({ ...c, label: last[i] }));
  }
  if (styles[0].some((c) => c.formula)) throw Error('Header formulas are unsupported.');
  return { header: values[0], rows: values.slice(1), styles, footer, ...extra };
}
export async function readSheet(url: string) {
  const google = await openAccountantGoogle('sheets');
  const id = url.match(/\/d\/([\w-]+)/)?.[1];
  if (!id) throw Error('Invalid template.');
  const gid = url.match(/gid=(\d+)/)?.[1];
  const tabs = (await sheetTabs(google, id)).filter((t) => gid === undefined || t.sheetId === Number(gid));
  if (tabs.length !== 1) throw Error('Choose a specific tab using its Google Sheets URL.');
  const tab = tabs[0],
    size = tab.gridProperties!;
  if (size.rowCount > 10000 || size.columnCount > 100)
    throw Error('Review a smaller template (10,000 rows × 100 columns maximum).');
  const grid: GridCell[][] = [];
  let widths: number[] | undefined, locale: string | undefined;
  for (let start = 1; start <= size.rowCount; start += 500) {
    const ranges = sheetRange(
      tab.title,
      'A' + start + ':' + sheetColumn(size.columnCount) + Math.min(start + 499, size.rowCount),
    );
    const q = new URLSearchParams({
      ranges,
      fields:
        'spreadsheetId,properties(locale),sheets(properties(sheetId),merges,protectedRanges,conditionalFormats,data(columnMetadata(pixelSize),rowData(values(userEnteredFormat,userEnteredValue,dataValidation))))',
    });
    type GridResponse = {
      spreadsheetId: string;
      properties: { locale: string };
      sheets: {
        properties: { sheetId: number };
        merges?: unknown[];
        protectedRanges?: unknown[];
        conditionalFormats?: unknown[];
        data?: { columnMetadata?: { pixelSize: number }[]; rowData?: { values?: GridCell[] }[] }[];
      }[];
    };
    const body: GridResponse = await google.sheets<GridResponse>(spreadsheetPath(id) + '?' + q);
    const sheet = body.sheets[0];
    if (
      body.spreadsheetId !== id ||
      sheet?.properties.sheetId !== tab.sheetId ||
      sheet.merges?.length ||
      sheet.protectedRanges?.length ||
      sheet.conditionalFormats?.length
    )
      throw Error('Review merged, protected or conditional ranges before enabling this layout.');
    const d = sheet.data?.[0];
    widths ??= d?.columnMetadata?.map((c) => c.pixelSize);
    locale = body.properties.locale;
    for (const [i, row] of (d?.rowData || []).entries()) grid[start + i - 1] = row.values || [];
  }
  return finish(
    Array.from(grid, (r) => r || []),
    { widths, locale },
  );
}
export async function readUpload(bytes: Buffer, name: string): Promise<Layout> {
  if (bytes.length > 2_000_000) throw Error('Template exceeds 2 MB.');
  if (/\.csv$/i.test(name)) {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    const separator = [',', ';', '\t'].sort(
      (a, b) => text.split(/\r?\n/)[0].split(b).length - text.split(/\r?\n/)[0].split(a).length,
    )[0];
    const [header, ...rows] = parse(text, { delimiter: separator, skip_empty_lines: true }) as string[][];
    if (!header || rows.length > 10000) throw Error('Expected a UTF-8 CSV with up to 10,000 records.');
    return {
      header,
      rows,
      styles: [],
      separator,
      bom: bytes[0] === 239,
      eol: text.includes('\r\n') ? '\r\n' : '\n',
      quote: text.startsWith('"'),
    };
  }
  if (!/\.xlsx$/i.test(name)) throw Error('Select CSV or XLSX.');
  const { Workbook } = await import('exceljs');
  const workbook = new Workbook();
  await workbook.xlsx.load(bytes as unknown as Parameters<typeof workbook.xlsx.load>[0]);
  const sheet = workbook.worksheets[0];
  if (
    workbook.worksheets.length !== 1 ||
    sheet.rowCount > 10000 ||
    sheet.columnCount > 100 ||
    sheet.model.merges?.length
  )
    throw Error('Use a single flat XLSX table.');
  const grid: GridCell[][] = [];
  sheet.eachRow((row, i) => {
    const cells: GridCell[] = [];
    row.eachCell({ includeEmpty: true }, (c, j) => {
      const v = c.value;
      if (c.dataValidation || c.fill?.type === 'gradient')
        throw Error('Review XLSX validation or gradient before importing.');
      const fmt: Record<string, unknown> = { textFormat: { bold: !!c.font?.bold, italic: !!c.font?.italic } };
      if (c.numFmt) fmt.numberFormat = { type: v instanceof Date ? 'DATE' : 'NUMBER', pattern: c.numFmt };
      const userEnteredValue = c.formula
        ? { formulaValue: '=' + c.formula }
        : typeof v === 'number'
          ? { numberValue: v }
          : typeof v === 'boolean'
            ? { boolValue: v }
            : { stringValue: c.text };
      cells[j - 1] = { userEnteredValue, userEnteredFormat: fmt };
    });
    grid[i - 1] = cells;
  });
  return finish(
    Array.from(grid, (r) => r || []),
    { widths: sheet.columns.map((c) => Math.round((c.width || 10) * 7)) },
  );
}
export async function learn(
  layout: Layout,
  provider?: AccountantCompany['provider'],
  generate = author,
  report?: ReportProgress,
) {
  checkLayout(layout);
  let repair: { program: Program; failure: string } | undefined;
  for (let attempt = 1; attempt <= 3; attempt++) {
    report?.({
      stage: attempt === 1 ? 'writing' : 'repairing',
      attempt,
      rows: layout.rows.length,
      columns: layout.header.length,
    });
    const program = await generate(layout, provider, repair);
    try {
      return await compile(layout, program, attempt, report);
    } catch (e) {
      repair = { program, failure: String(e).slice(0, 500) };
    }
  }
  throw Error('Skill failed verification after three attempts. Existing skill unchanged. ' + repair?.failure);
}
