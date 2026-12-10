import { GoogleApiError, createGoogleApiClient, googleId, optionalString, requiredString, untrusted } from './google-api.mjs';

const API = 'https://sheets.googleapis.com/v4/spreadsheets';

async function approve(callback, account, operation) {
  if (!callback || !await callback({ account, ...operation })) throw new GoogleApiError('approval_required');
}

function values(value, rows = 1000, columns = 100) {
  if (!Array.isArray(value) || value.length > rows || !value.every(row => Array.isArray(row) && row.length <= columns
    && row.every(cell => cell === null || ['string', 'number', 'boolean'].includes(typeof cell)))) throw new GoogleApiError('invalid_values');
  return value;
}

export function createSheetsTools(paths, fetchImpl = fetch) {
  const api = createGoogleApiClient(paths, fetchImpl);
  return {
    async sheets_metadata({ spreadsheetId }) {
      const result = await api.json(`${API}/${googleId(spreadsheetId)}?fields=spreadsheetId,properties,sheets(properties),namedRanges`);
      return untrusted('google-sheet-metadata', result);
    },
    async sheets_read({ spreadsheetId, ranges, range, formulas = false }) {
      const id = googleId(spreadsheetId);
      const selected = Array.isArray(ranges) ? ranges : range ? [range] : [];
      if (!selected.length || selected.length > 50) throw new GoogleApiError('invalid_ranges');
      const params = new URLSearchParams({ valueRenderOption: formulas ? 'FORMULA' : 'FORMATTED_VALUE' });
      for (const item of selected) params.append('ranges', requiredString(item, 250));
      return untrusted('google-sheet-values', await api.json(`${API}/${id}/values:batchGet?${params}`));
    },
    async sheets_search_rows({ spreadsheetId, range, query, caseSensitive = false, limit = 100 }) {
      const id = googleId(spreadsheetId);
      const target = requiredString(range, 250);
      const needle = requiredString(query, 500);
      const result = await api.json(`${API}/${id}/values/${encodeURIComponent(target)}`);
      const match = caseSensitive ? needle : needle.toLowerCase();
      const rows = [];
      for (let index = 0; index < (result.values || []).length && rows.length < Math.min(500, Math.max(1, limit || 100)); index++) {
        const row = result.values[index];
        if (row.some(cell => (caseSensitive ? String(cell) : String(cell).toLowerCase()).includes(match))) rows.push({ row: index + 1, values: row });
      }
      return untrusted('google-sheet-search', rows, { truncated: rows.length >= Math.min(500, Math.max(1, limit || 100)) });
    },
    async sheets_write({ spreadsheetId, range, values: rows, input = 'RAW' }, approval) {
      const id = googleId(spreadsheetId);
      const target = requiredString(range, 250);
      const data = values(rows);
      const mode = input === 'USER_ENTERED' ? input : 'RAW';
      await approve(approval, api.account(), { action: 'write-sheet-range', spreadsheetId: id, range: target, rowCount: data.length, values: data });
      return api.json(`${API}/${id}/values/${encodeURIComponent(target)}?valueInputOption=${mode}`, { method: 'PUT', body: { values: data } });
    },
    async sheets_append({ spreadsheetId, range, values: rows, input = 'RAW' }, approval) {
      const id = googleId(spreadsheetId);
      const target = requiredString(range, 250);
      const data = values(rows);
      const mode = input === 'USER_ENTERED' ? input : 'RAW';
      await approve(approval, api.account(), { action: 'append-sheet-rows', spreadsheetId: id, range: target, rowCount: data.length, values: data });
      return api.json(`${API}/${id}/values/${encodeURIComponent(target)}:append?valueInputOption=${mode}&insertDataOption=INSERT_ROWS`, { method: 'POST', body: { values: data } });
    },
    async sheets_batch_update({ spreadsheetId, requests }, approval) {
      const id = googleId(spreadsheetId);
      if (!Array.isArray(requests) || !requests.length || requests.length > 100 || JSON.stringify(requests).length > 300_000) throw new GoogleApiError('invalid_batch_update');
      await approve(approval, api.account(), { action: 'sheets-batch-update', spreadsheetId: id, requestCount: requests.length, requests });
      return api.json(`${API}/${id}:batchUpdate`, { method: 'POST', body: { requests } });
    },
  };
}
