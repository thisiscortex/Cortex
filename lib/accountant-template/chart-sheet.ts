import {
  accountantDriveKey,
  createDriveFile,
  findDriveFile,
  GOOGLE_DRIVE_SHEET,
  jsonGoogle,
  sheetRange,
  sheetTabs,
  sheetValues,
  spreadsheetPath,
  type AccountantGoogle,
} from '../accountant-google-api';
import type { Chart } from './chart';
import { assertSeparate } from './guard';
import type { AccountantCompany } from '../accountant-config';

export function directoryRows(chart: Chart, version: string) {
  const ref = chart.reference;
  if (!ref) throw Error('Research accounts before activation.');
  return [
    [
      'Code',
      'Company use (inferred)',
      'Public reference',
      'Occurrences',
      'Country',
      'Framework',
      'Edition',
      'Source',
      'Retrieved',
      'Skill version',
    ],
    ...chart.entries.map(([code, use, description, count]) => [
      code,
      use,
      description,
      String(count),
      chart.country,
      ref.framework,
      ref.edition,
      ref.url,
      chart.retrieved || '',
      version,
    ]),
  ];
}
export async function chartSheet(
  google: AccountantGoogle,
  account: string,
  company: AccountantCompany,
  folder: string,
  chart: Chart,
  version: string,
  companies: () => AccountantCompany[],
  expected?: string,
) {
  const key = accountantDriveKey('chart', account, company.slug, company.groupId, version);
  const options = { key, parent: folder, mimeType: GOOGLE_DRIVE_SHEET };
  const values = directoryRows(chart, version);
  const existing = await findDriveFile(google, options);
  if (expected && existing?.id !== expected) throw Error('Account directory was moved or removed.');
  const file =
    existing ??
    (await createDriveFile(google, {
      ...options,
      name: company.companyName + ' · Chart of accounts · ' + version.slice(0, 8),
    }));
  if (
    !file.id ||
    file.appProperties?.cortexAccountant !== key ||
    !file.parents?.includes(folder) ||
    file.mimeType !== options.mimeType
  )
    throw Error('Check account directory ownership.');
  const id = file.id;
  assertSeparate(id, companies());
  const tabs = await sheetTabs(google, id);
  if (tabs.length !== 1) throw Error('Unexpected account directory tabs.');
  const range = sheetRange(tabs[0].title, 'A:J');
  const read = () => sheetValues(google, id, range, 'FORMULA');
  let actual = await read();
  if (!actual.length && !expected) {
    assertSeparate(id, companies());
    const rows = values.map((line, i) => ({
      values: line.map((stringValue) => ({
        userEnteredValue: { stringValue },
        userEnteredFormat: i
          ? {}
          : { textFormat: { bold: true }, backgroundColor: { red: 0.8, green: 0.91, blue: 0.98 } },
      })),
    }));
    const sheetId = tabs[0].sheetId;
    const requests = [
      {
        updateSheetProperties: {
          properties: {
            sheetId,
            gridProperties: {
              frozenRowCount: 1,
              rowCount: Math.max(values.length, tabs[0].gridProperties?.rowCount || 1000),
            },
          },
          fields: 'gridProperties.frozenRowCount,gridProperties.rowCount',
        },
      },
      {
        updateCells: {
          start: { sheetId, rowIndex: 0, columnIndex: 0 },
          rows,
          fields: 'userEnteredValue,userEnteredFormat',
        },
      },
      ...[100, 340, 320, 110, 95, 260, 140, 260, 190, 170].map((pixelSize, i) => ({
        updateDimensionProperties: {
          range: { sheetId, dimension: 'COLUMNS', startIndex: i, endIndex: i + 1 },
          properties: { pixelSize },
          fields: 'pixelSize',
        },
      })),
    ];
    await google.sheets(spreadsheetPath(id) + ':batchUpdate', jsonGoogle('POST', { requests }));
    actual = await read();
  }
  if (JSON.stringify(actual) !== JSON.stringify(values))
    throw Error('Account directory differs from the approved version. Review before posting.');
  return id;
}
