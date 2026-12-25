import { createHash } from 'node:crypto';
import {
  accountantDriveKey,
  createDriveFile,
  DRIVE_FIELDS,
  findDriveFile,
  GOOGLE_DRIVE_FOLDER,
  GOOGLE_DRIVE_SHEET,
  jsonGoogle,
  sheetColumn,
  sheetTabs,
  sheetRange,
  sheetValues,
  spreadsheetPath,
  type AccountantGoogle,
  type DriveFile,
} from '../accountant-google-api';
import { digest, type Value, type Cell, type Skill } from './skill';
import type { Book, Entry } from './store';

export function csv(rows: Value[][], skill: Skill) {
  const sep = skill.separator || ',',
    eol = skill.eol || '\r\n';
  return (
    (skill.bom ? '\uFEFF' : '') +
    rows
      .map((row) =>
        row
          .map((value) => {
            const text = String(value ?? '');
            if (typeof value === 'string' && /^\s*[=+@-]/.test(text) && !/^[-+]\d+(\.\d+)?$/.test(text))
              throw Error('Review formula-like CSV text.');
            return skill.quote || text.includes(sep) || /["\r\n]/.test(text)
              ? '"' + text.replaceAll('"', '""') + '"'
              : text;
          })
          .join(sep),
      )
      .join(eol) +
    eol
  );
}
function entered(value: Value) {
  if (value === null || value === '') return undefined;
  if (typeof value === 'number') return { numberValue: value };
  if (typeof value === 'boolean') return { boolValue: value };
  return { stringValue: value };
}
function trim(rows: unknown[][]) {
  return rows.map((row) => {
    const copy = row.map((c) => c ?? '');
    while (copy.at(-1) === '') copy.pop();
    return copy;
  });
}
// Link metadata belongs to the host, outside the generated accounting program.
export function receiptLayout(skill: Skill) {
  const existing = skill.header.findIndex((h) => String(h).trim().toLowerCase() === 'receipt_url');
  const column = existing < 0 ? skill.header.length : existing;
  const header = existing < 0 ? [...skill.header, 'receipt_url'] : skill.header;
  function linked(row: Value[], url: string) {
    const copy = [...row];
    copy[column] = url;
    return copy;
  }
  return { column, header, linked };
}

function grid(skill: Skill, entries: Entry[], versions: Record<string, { skill: Skill }>) {
  const values: Value[][] = [],
    formatted: { values: unknown[] }[] = [];
  const { column, header, linked } = receiptLayout(skill);
  function add(row: Value[], styles: Cell[], footer = false) {
    const n = values.length + 1;
    const raw: Value[] = [];
    const cells = row.map((v, i) => {
      if (i === column && n > 1 && !footer) {
        const uri = String(v);
        raw.push(uri);
        return {
          userEnteredValue: { stringValue: uri },
          userEnteredFormat: { textFormat: { link: { uri } }, hyperlinkDisplayType: 'LINKED' },
        };
      }
      const { userEnteredFormat, dataValidation, formula } = styles[i] || {};
      const f = footer
        ? formula?.replace(/:([A-Z]+)\$?\d+/g, ':$1' + (n - 1))
        : formula?.replace(/(\$?[A-Z]+)(\d+)\b/g, (_, c) => c + n);
      raw.push(f ?? v);
      return { userEnteredValue: f ? { formulaValue: f } : entered(v), userEnteredFormat, dataValidation };
    });
    values.push(raw);
    formatted.push({ values: cells });
  }
  const styles = [...skill.headerStyle];
  if (column === skill.header.length) styles[column] = { userEnteredFormat: styles.at(-1)?.userEnteredFormat };
  add(header, styles);
  for (const e of entries) {
    const pattern = versions[e.version].skill.patterns[e.pattern];
    const url = e.receiptUrl;
    if (!url || !/^https:\/\/drive\.google\.com\/file\/d\/[a-zA-Z0-9_-]+\/view$/.test(url))
      throw Error('Missing or invalid Drive receipt link.');
    e.lines.forEach((r, i) => add(linked(r, url), pattern.formats[i] || pattern.formats[0] || []));
  }
  if (skill.footer)
    add(
      header.map((_, i) => skill.footer![i]?.label ?? null),
      skill.footer,
      true,
    );
  return { values, formatted };
}
type Verified = DriveFile & { trashed?: boolean; md5Checksum?: string };
export async function deliver(
  google: AccountantGoogle,
  account: string,
  slug: string,
  name: string,
  folder: string,
  book: Book,
  skill: Skill,
  versions: Record<string, { source: string; skill: Skill }>,
  commit: () => void,
) {
  const pending = book.pending;
  if (!folder || (book.folder && folder !== book.folder)) throw Error('Company Drive folder changed.');
  const get = (id: string) =>
    google.drive<Verified>(
      '/files/' + encodeURIComponent(id) + '?fields=' + DRIVE_FIELDS + ',trashed,md5Checksum',
    );
  const parent = await get(folder);
  if (
    parent.id !== folder ||
    parent.trashed ||
    parent.mimeType !== GOOGLE_DRIVE_FOLDER ||
    parent.appProperties?.cortexAccountant !==
      accountantDriveKey('folder', 'account:' + account + '/company:' + slug)
  )
    throw Error('Cannot verify company Drive folder.');
  if (book.id && Object.values(versions).some((v) => v.source.includes('/d/' + book.id + '/')))
    throw Error('Template is read-only.');
  if (!pending) throw Error('Missing receipt to deliver.');
  book.folder = folder;
  async function target(kind: 'id' | 'csvId', mimeType: string, filename: string) {
    const key = accountantDriveKey('template-output', account, slug, kind);
    let id = book[kind];
    if (!id) {
      const found = await findDriveFile(google, { key, mimeType });
      if (!found && book.creating === kind)
        throw Error('Awaiting Google confirmation of file creation. Retry after reconciliation.');
      if (!found) {
        book.creating = kind;
        commit();
      }
      id = (found ?? (await createDriveFile(google, { key, mimeType, name: filename, parent: folder }))).id;
    }
    if (!id || Object.values(versions).some((v) => v.source.includes('/d/' + id + '/')))
      throw Error('Template is read-only.');
    const file = await get(id);
    if (
      file.id !== id ||
      file.trashed ||
      file.mimeType !== mimeType ||
      file.appProperties?.cortexAccountant !== key ||
      !file.parents?.includes(folder)
    )
      throw Error('Report moved or ownership changed.');
    book[kind] = id;
    if (book.creating === kind) delete book.creating;
    commit();
    return file;
  }
  const sheet = await target('id', GOOGLE_DRIVE_SHEET, name + ' Accounting Report');
  const tabs = await sheetTabs(google, sheet.id);
  const tab = tabs[0];
  if (tabs.length !== 1 || !tab.gridProperties || (book.tab !== undefined && book.tab !== tab.sheetId))
    throw Error('Report layout changed.');
  book.tab = tab.sheetId;
  commit();
  const entries = [...book.entries.filter((e) => e.file !== pending.file), pending];
  entries.sort((a, b) => a.serial - b.serial);
  const { values, formatted } = grid(skill, entries, versions);
  // Reject unsafe CSV text before the first sheet write, even on corrections.
  csv([skill.header, ...entries.flatMap((e) => e.lines)], skill);
  const width = values[0].length;
  const reportRange = sheetRange(tab.title, 'A:' + sheetColumn(tab.gridProperties.columnCount));
  const read = () => sheetValues(google, sheet.id, reportRange, 'FORMULA');
  const before = trim(await read());
  const desired = digest(trim(values));
  const current = digest(before);
  if (current !== desired && current !== (book.sheetHash || digest([])))
    throw Error('Sheet changed outside Accountant. Review before retry.');
  if (current !== desired) {
    const sheetId = tab.sheetId;
    const requests: unknown[] = [];
    for (const [dimension, extra] of [
      ['ROWS', formatted.length - tab.gridProperties.rowCount],
      ['COLUMNS', width - tab.gridProperties.columnCount],
    ] as const)
      if (extra > 0) requests.push({ appendDimension: { sheetId, dimension, length: extra } });
    if (!book.sheetHash) {
      if (skill.locale)
        requests.push({ updateSpreadsheetProperties: { properties: { locale: skill.locale }, fields: 'locale' } });
      skill.widths?.slice(0, width).forEach((pixelSize, i) => {
        if (pixelSize)
          requests.push({
            updateDimensionProperties: {
              range: { sheetId, dimension: 'COLUMNS', startIndex: i, endIndex: i + 1 },
              properties: { pixelSize },
              fields: 'pixelSize',
            },
          });
      });
    }
    // On an existing report only touch the new column when all accounting values match.
    const linksOnly =
      width > skill.header.length && current === digest(trim(values.map((row) => row.slice(0, -1))));
    let start = 0;
    while (start < before.length && digest(before[start]) === digest(trim([values[start] || []])[0])) start++;
    requests.push({
      updateCells: {
        range: {
          sheetId,
          startRowIndex: start,
          endRowIndex: Math.max(formatted.length, before.length),
          startColumnIndex: linksOnly ? width - 1 : 0,
          endColumnIndex: width,
        },
        rows: linksOnly
          ? formatted.slice(start).map((row) => ({ values: row.values.slice(-1) }))
          : formatted.slice(start),
        fields: 'userEnteredValue,userEnteredFormat,dataValidation',
      },
    });
    await google.sheets(spreadsheetPath(sheet.id) + ':batchUpdate', jsonGoogle('POST', { requests }));
    if (
      digest(
        trim(
          await sheetValues(
            google,
            sheet.id,
            sheetRange(tab.title, 'A:' + sheetColumn(Math.max(width, tab.gridProperties.columnCount))),
            'FORMULA',
          ),
        ),
      ) !== desired
    )
      throw Error('Sheet readback mismatch.');
  }
  book.sheetHash = desired;
  commit();
  const calculated = await sheetValues(
    google,
    sheet.id,
    sheetRange(tab.title, 'A:' + sheetColumn(Math.max(width, tab.gridProperties!.columnCount))),
  );
  if (
    calculated.length !== values.length ||
    calculated.some((row) =>
      row.some((x) => typeof x === 'string' && /^#(REF!|DIV\/0!|VALUE!|N\/A|ERROR!)/.test(x)),
    )
  )
    throw Error('Check report formulas.');
  const content = csv(
    values.map((r, i) => r.map((v, j) => (String(v).startsWith('=') ? (calculated[i][j] as Value) : v))),
    skill,
  );
  const checksum = (s: string) => createHash('md5').update(s).digest('hex');
  const file = await target('csvId', 'text/csv', name + ' Accounting Report.csv');
  if (file.md5Checksum !== checksum(content)) {
    if ((file.md5Checksum || checksum('')) !== (book.csvHash || checksum('')))
      throw Error('CSV changed outside Accountant.');
    await google.driveUpload('/files/' + encodeURIComponent(file.id) + '?uploadType=media&fields=id', {
      method: 'PATCH',
      headers: { 'content-type': 'text/csv; charset=utf-8' },
      body: content,
    });
    if ((await get(file.id)).md5Checksum !== checksum(content)) throw Error('CSV readback mismatch.');
  }
  book.csvHash = checksum(content);
  const old = book.entries.find((e) => e.file === pending.file);
  if (old && old.hash !== pending.hash) book.history.push(old);
  book.entries = entries;
  delete book.pending;
  commit();
  return sheet.id;
}
