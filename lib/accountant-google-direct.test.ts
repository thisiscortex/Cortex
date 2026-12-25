import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-expect-error Bun supplies this module only to the fixture runner.
import { test } from 'bun:test';

test('Accountant uses the local Google grant, verifies values, and skips duplicate report rows', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-accountant-google-'));
  const previousData = process.env.CORTEX_DATA_DIR;
  const previousProject = process.env.CORTEX_PROJECT_DIR;
  const originalFetch = globalThis.fetch;
  process.env.CORTEX_DATA_DIR = root;
  process.env.CORTEX_PROJECT_DIR = root;
  try {
    const { installGoogleCloudCredentialKey } = await import('../scripts/google-cloud-mcp/credential-vault.mjs');
    const { googleCloudPaths } = await import('../scripts/google-cloud-mcp/paths.mjs');
    const { saveClient, validateClientInput, writeAdc } = await import('../scripts/google-cloud-mcp/credentials.mjs');
    const vaultState: { key: Buffer | null } = Reflect.get(globalThis, Symbol.for('cortex.googleAccount.credentialVault'));
    vaultState.key?.fill(0);
    vaultState.key = null;
    installGoogleCloudCredentialKey(randomBytes(32));
    const vault = googleCloudPaths(path.join(root, 'google-cloud'));
    const { getGoogleDriveConnectorState, saveGoogleSheetsConnection, syncAccountantConfigToGoogleSheets } = await import('./accountant-google-sheets');
    const { learnReportFormat, appendLedgerRowUsingLearnedFormat } = await import('./accountant-report-template');
    const { accountantDriveKey, createDriveFile, findDriveFile, openAccountantGoogle, sheetRange } = await import('./accountant-google-api');

    // A disconnected Account must be detected without attempting network.
    let networkCalls = 0;
    const configId = 'fixture_config_spreadsheet_id';
    const reportId = 'fixture_report_spreadsheet_id';
    const configHeader = ['group_id', 'company_slug', 'company_name', 'language', 'employees', 'reminder_cron', 'reminder_prompt', 'respond_to_mentions', 'report_template_url'];
    const reportHeader = ['Receipt file', 'Vendor', 'Amount', 'Description', 'Helper Formula'];
    const receiptFile = 'receipts/recorded/fixture.png';
    let configValues: string[][] = [];
    let reportValues: unknown[][] = [reportHeader, ['existing.png', 'Old vendor', 50, 'Older data', '=C2']];
    let configWrites = 0;
    let reportWrites = 0;
    let uploaded: Record<string, unknown> | null = null;
    const driveKey = accountantDriveKey('receipt', 'fixture', 'bucket/file.png');
    const requests: any[] = [];

    globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
      const target = new URL(input);
      networkCalls++;
      if (target.hostname === 'oauth2.googleapis.com') {
        assert.equal(target.pathname, '/token');
        const fields = init?.body as URLSearchParams;
        assert.equal(fields.get('refresh_token'), '1//fixture-only');
        return Response.json({ access_token: 'fixture-only', expires_in: 3600 });
      }
      assert.equal(init?.redirect, 'error');
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer fixture-only');
      if (target.hostname === 'www.googleapis.com') {
        if (target.pathname === '/upload/drive/v3/files') {
          assert.equal(target.searchParams.get('uploadType'), 'multipart');
          assert.match(new Headers(init?.headers).get('content-type') ?? '', /^multipart\/related; boundary=cortex-/);
          const content = await (init?.body as Blob).text();
          assert.match(content, /fixture receipt body/);
          assert.ok(content.includes(driveKey));
          uploaded = { id: 'receipt-id', name: 'file.png', mimeType: 'image/png', parents: ['day-folder'], appProperties: { cortexAccountant: driveKey } };
          return Response.json(uploaded);
        }
        assert.equal(target.pathname, '/drive/v3/files');
        assert.ok(target.searchParams.get('q')?.includes(driveKey));
        return Response.json({ files: uploaded ? [uploaded] : [] });
      }
      assert.equal(target.hostname, 'sheets.googleapis.com');
      const segments = target.pathname.split('/').map(decodeURIComponent);
      const id = segments[3].split(':')[0];
      assert.ok(id === configId || id === reportId);
      const isConfig = id === configId;
      const name = isConfig ? 'Cortex Config' : "Report's tab";
      if (segments[3].endsWith(':batchUpdate')) {
        const body = JSON.parse(String(init?.body));
        const operations = body.requests as any[];
        if (isConfig) {
          configWrites++;
          const update = operations.find(item => item.updateCells).updateCells;
          assert.deepEqual(update.range, { sheetId: 17, startRowIndex: 0, endRowIndex: 20, startColumnIndex: 0, endColumnIndex: 9 });
          configValues = update.rows.map((row: any) => row.values.map((cell: any) => cell.userEnteredValue.stringValue));
          assert.equal(operations.find(item => item.updateSheetProperties).updateSheetProperties.properties.gridProperties.frozenRowCount, 1);
        } else {
          reportWrites++;
          assert.deepEqual(operations.filter(item => item.copyPaste).map(item => item.copyPaste.pasteType), [
            'PASTE_FORMAT', 'PASTE_DATA_VALIDATION', 'PASTE_FORMULA',
          ]);
          assert.ok(operations.filter(item => item.copyPaste).every(item => item.copyPaste.destination.startRowIndex === 2));
          const row: unknown[] = [];
          for (const item of operations.filter(item => item.updateCells)) {
            const update = item.updateCells;
            assert.equal(update.start.rowIndex, 2);
            const value = update.rows[0].values[0].userEnteredValue;
            row[update.start.columnIndex] = value.stringValue ?? value.numberValue;
          }
          assert.deepEqual(row, [receiptFile, 'Fixture vendor', 123.45, 'Fixture receipt']);
          reportValues = [...reportValues, row];
        }
        requests.push({ id, operations });
        return Response.json({ spreadsheetId: id });
      }
      if (segments.length === 4) {
        return Response.json({ spreadsheetId: id, sheets: [{ properties: { title: name, sheetId: 17, gridProperties: { rowCount: 20, columnCount: 26 } } }] });
      }
      const range = segments[5];
      if (isConfig) {
        if (range === sheetRange(name, 'A1:I2') && !configWrites) return Response.json({ values: [] });
        assert.equal(range, sheetRange(name, 'A1:I2'));
        return Response.json({ values: configValues });
      }
      if (range === sheetRange(name, 'A1:Z20')) return Response.json({ values: reportValues });
      if (range === sheetRange(name, 'A1:E1')) return Response.json({ values: [reportHeader] });
      if (range === sheetRange(name, 'A1:A20')) return Response.json({ values: reportValues.map(row => [row[0]]) });
      if (range === sheetRange(name, 'A2:E20')) return Response.json({ values: reportValues.slice(1) });
      if (range === sheetRange(name, 'A3')) return Response.json({ values: [[reportValues[2][0]]] });
      assert.fail('Unexpected Google Sheets URI.');
    }) as typeof fetch;

    assert.equal((await getGoogleDriveConnectorState()).connected, false);
    assert.equal(networkCalls, 0);

    const client = validateClientInput({ clientId: '12345678-test.apps.googleusercontent.com', clientSecret: 'GOCSPX-fixture123', audience: 'internal' });
    saveClient(vault, client);
    writeAdc(vault, {
      client, refreshToken: '1//fixture-only', email: 'accountant@example.test',
      scopes: ['https://www.googleapis.com/auth/drive.file', 'https://www.googleapis.com/auth/spreadsheets'],
    });

    assert.equal((await getGoogleDriveConnectorState()).connected, true);
    saveGoogleSheetsConnection({ spreadsheetUrl: configId, sheetName: 'Cortex Config' });
    const status = await syncAccountantConfigToGoogleSheets([{
      groupId: 'fixture@g.us', slug: 'test', companyName: 'Test Company', language: 'vi',
      employeePhones: [], reminderCron: '', reminderPrompt: '=literal text', respondToMentions: true, reportTemplateUrl: '', provider: '',
    }]);
    assert.equal(status.lastError, null);
    assert.equal(status.connectorPluginId, 'cortex-google');
    assert.equal(configWrites, 1);
    assert.deepEqual(configValues[0], configHeader);
    assert.equal(configValues[1][6], '=literal text');

    const format = await learnReportFormat(`https://docs.google.com/spreadsheets/d/${reportId}/edit#gid=17`);
    assert.equal(format.sheetName, "Report's tab");
    assert.equal(format.identifierField, 'receipt_file');
    assert.equal(format.referenceRow, 2);
    const row = {
      recordedAt: '', receiptFile, receiptUrl: 'https://drive.google.com/file/d/fixture/view',
      vendor: 'Fixture vendor', description: 'Fixture receipt', amount: '123.45', currency: 'USD',
      billDate: '', submittedBy: '', status: '',
    };
    assert.equal((await appendLedgerRowUsingLearnedFormat(format, row)).appended, true);
    assert.equal((await appendLedgerRowUsingLearnedFormat(format, row)).appended, false);
    assert.equal(reportWrites, 1);
    assert.equal(requests.length, 2);

    const drive = await openAccountantGoogle('drive');
    const lookup = { key: driveKey, mimeType: 'image/png', parent: 'day-folder' };
    assert.equal(await findDriveFile(drive, lookup), undefined);
    const created = await createDriveFile(drive, { ...lookup, name: 'file.png' }, new TextEncoder().encode('fixture receipt body'));
    assert.equal(created.id, 'receipt-id');
    assert.equal((await findDriveFile(drive, lookup))?.id, created.id);

    writeAdc(vault, {
      client, refreshToken: '1//fixture-only', email: 'accountant@example.test',
      scopes: ['https://www.googleapis.com/auth/drive', 'https://www.googleapis.com/auth/spreadsheets'],
    });
    assert.equal((await getGoogleDriveConnectorState()).connected, true);
    assert.ok((await openAccountantGoogle('drive')).accountKey, 'the full Drive scope is accepted in place of drive.file');

    // Exercise actual disk state and the complete retry path, including two
    // lost acknowledgements (Drive create and Sheets batchUpdate).
    const { upsertAccountantCompany } = await import('./accountant-config');
    const { syncRecordedReceiptToGoogleDrive, syncAllRecordedReceiptsToGoogleDrive, getGoogleDriveReceiptStatus } =
      await import('./accountant-google-drive');
    const { companies } = upsertAccountantCompany({
      groupId: '123@g.us', slug: 'demo', companyName: 'Demo', language: 'en', employeePhones: [],
      reminderCron: 'off', reminderPrompt: 'Demo', respondToMentions: true, provider: 'codex',
    });
    const workspace = path.join(root, 'whatsapp-autoreply/companies/demo');
    const inbox = path.join(workspace, 'receipts/inbox');
    fs.mkdirSync(inbox, { recursive: true });
    fs.mkdirSync(path.join(workspace, 'receipts/recorded'), { recursive: true });
    fs.writeFileSync(path.join(workspace, 'ledger.csv'), 'recorded_at,receipt_file,vendor\n,receipts/recorded/a.png,Demo\n');
    fs.writeFileSync(path.join(inbox, 'a.png'), 'same receipt');
    fs.writeFileSync(path.join(inbox, 'ignored.png'), 'not recorded');
    const files = new Map<string, any>();
    const rows: string[][] = [];
    let reservations = 0, uploads = 0, writes = 0;
    globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
      const url = new URL(input);
      const route = decodeURIComponent(url.pathname);
      if (url.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'test' });
      if (route.endsWith('/generateIds')) return Response.json({ ids: ['reserved-' + ++reservations] });
      if (route.startsWith('/upload/drive/')) {
        const payload = await (init?.body as Blob).text();
        const metadata = JSON.parse(payload.split('\r\n\r\n')[1].split('\r\n')[0]);
        files.set(metadata.id, metadata);
        uploads++;
        return new Response(null, { status: 503 });
      }
      if (route === '/drive/v3/files') {
        if (init?.method !== 'POST') return Response.json({ files: [] });
        const file = { id: 'test-file-' + files.size, ...JSON.parse(String(init.body)) };
        files.set(file.id, file);
        return Response.json(file);
      }
      if (route.startsWith('/drive/v3/files/')) return Response.json(files.get(route.split('/').pop()!));
      const id = route.split('/')[3].split(':')[0];
      if (route.endsWith(':batchUpdate')) {
        const update = JSON.parse(String(init?.body)).requests[0].updateCells;
        rows[update.start.rowIndex] = update.rows[0].values.map((cell: any) => cell.userEnteredValue.stringValue);
        writes++;
        return new Response(null, { status: 503 });
      }
      if (route.includes('/values/')) {
        if (init?.method === 'PUT') rows[0] = JSON.parse(String(init.body)).values[0];
        return Response.json({ values: rows });
      }
      return Response.json({ spreadsheetId: id, sheets: [{ properties: {
        title: 'Report', sheetId: 1, gridProperties: { rowCount: 30, columnCount: 20 },
      } }] });
    }) as typeof fetch;
    const scan = () => syncAllRecordedReceiptsToGoogleDrive(companies);
    const statusNow = () => getGoogleDriveReceiptStatus({ connected: true, error: null });
    assert.equal((await statusNow()).pending, 1);
    assert.equal((await scan())[0].ok, false, 'lost Drive acknowledgement');
    assert.equal(uploads, 1);
    assert.equal((await scan())[0].ok, false, 'lost Sheets acknowledgement');
    assert.equal((await statusNow()).failed, 1);
    assert.equal(writes, 1);
    fs.appendFileSync(path.join(workspace, 'ledger.csv'), ',receipts/recorded/b.png,Demo\n');
    fs.writeFileSync(path.join(inbox, 'b.png'), 'same receipt');
    const [, , direct] = await Promise.all([scan(), scan(), syncRecordedReceiptToGoogleDrive(companies, {
      companySlug: 'demo', receiptFile: 'receipts/recorded/b.png',
    })]);
    assert.equal(direct.ok, true, direct.error ?? '');
    assert.deepEqual(fs.readdirSync(inbox), ['ignored.png']);
    assert.equal((await scan()).length, 1);
    const final = await statusNow();
    assert.deepEqual([final.pending, final.synced, final.failed], [0, 1, 0]);
    assert.deepEqual([reservations, uploads, writes, rows.length], [1, 1, 1, 2]);
  } finally {
    const vaultState: { key: Buffer | null } | undefined = Reflect.get(globalThis, Symbol.for('cortex.googleAccount.credentialVault'));
    if (vaultState) {
      vaultState.key?.fill(0);
      vaultState.key = null;
    }
    globalThis.fetch = originalFetch;
    if (previousData === undefined) delete process.env.CORTEX_DATA_DIR;
    else process.env.CORTEX_DATA_DIR = previousData;
    if (previousProject === undefined) delete process.env.CORTEX_PROJECT_DIR;
    else process.env.CORTEX_PROJECT_DIR = previousProject;
    fs.rmSync(root, { recursive: true, force: true });
  }
});
