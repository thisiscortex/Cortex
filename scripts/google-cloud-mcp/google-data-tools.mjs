import { exchangeRefresh, readAdc } from './credentials.mjs';
import { readJson } from './paths.mjs';

export class GoogleDataError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

function googleId(id) {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,200}$/.test(id)) throw new GoogleDataError('invalid_google_id');
  return id;
}

function requiredText(value, maxLength) {
  if (typeof value !== 'string' || !value.trim() || value.length > maxLength) throw new GoogleDataError('invalid_arguments');
  return value;
}

export function createGoogleDataTools(paths, fetchImpl = fetch) {
  async function request(url, method = 'GET', body, expectedGrant) {
    if (expectedGrant && readAdc(paths)?.refresh_token !== expectedGrant) throw new GoogleDataError('google_account_changed');
    const access = await exchangeRefresh(paths, fetchImpl);
    if (!access.ok) throw new GoogleDataError(access.error);
    if (expectedGrant && readAdc(paths)?.refresh_token !== expectedGrant) throw new GoogleDataError('google_account_changed');
    let response;
    try {
      response = await fetchImpl(url, {
        headers: { authorization: 'Bearer ' + access.token, ...(body ? { 'content-type': 'application/json' } : {}) },
        method, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(20_000), redirect: 'error',
      });
    } catch {
      throw new GoogleDataError(method === 'GET' ? 'google_network_error' : 'google_write_uncertain');
    }
    if (!response.ok) throw new GoogleDataError(response.status === 403 ? 'google_permission_required'
      : response.status === 401 ? 'reauthorization_required' : response.status === 404 ? 'not_found'
        : method !== 'GET' && response.status >= 500 ? 'google_write_uncertain' : 'google_request_failed');
    const content = response.body?.getReader();
    if (!content) throw new GoogleDataError('google_request_failed');
    const chunks = [];
    let bytes = 0;
    for (;;) {
      const chunk = await content.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > 256 * 1024) {
        await content.cancel().catch(() => {});
        throw new GoogleDataError('google_response_too_large');
      }
      chunks.push(Buffer.from(chunk.value));
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }

  async function permission(approve, operation) {
    const grant = readAdc(paths)?.refresh_token;
    if (!grant) throw new GoogleDataError('not_configured');
    if (!approve || !await approve({ account: readJson(paths.meta)?.email ?? null, ...operation })) throw new GoogleDataError('approval_required');
    return grant;
  }

  return {
    async drive_search({ query, pageToken }) {
      const q = typeof query === 'string' && query ? 'trashed = false and (' + requiredText(query, 1000) + ')' : 'trashed = false';
      const params = new URLSearchParams({ q, pageSize: '40', fields: 'nextPageToken,files(id,name,mimeType,webViewLink,modifiedTime)' });
      if (pageToken) params.set('pageToken', requiredText(pageToken, 1024));
      return request('https://www.googleapis.com/drive/v3/files?' + params);
    },
    async drive_create({ name, mimeType, parentId }, approve) {
      const body = {
        name: requiredText(name, 300),
        mimeType: requiredText(mimeType, 120),
        ...(parentId ? { parents: [googleId(parentId)] } : {}),
      };
      if (!['application/vnd.google-apps.folder', 'application/vnd.google-apps.spreadsheet', 'application/vnd.google-apps.document'].includes(body.mimeType)) {
        throw new GoogleDataError('invalid_mime_type');
      }
      const grant = await permission(approve, body);
      return request('https://www.googleapis.com/drive/v3/files?fields=id,name,mimeType,webViewLink', 'POST', body, grant);
    },
    async sheets_read({ spreadsheetId, range }) {
      return request('https://sheets.googleapis.com/v4/spreadsheets/' + googleId(spreadsheetId) + '/values/' + encodeURIComponent(requiredText(range, 250)));
    },
    async sheets_write({ spreadsheetId, range, values }, approve) {
      const id = googleId(spreadsheetId);
      const target = requiredText(range, 250);
      if (!Array.isArray(values) || values.length > 100 || !values.every(row => Array.isArray(row) && row.length <= 40
        && row.every(value => value === null || ['string', 'number', 'boolean'].includes(typeof value)))) {
        throw new GoogleDataError('invalid_values');
      }
      const grant = await permission(approve, { spreadsheetId: id, range: target, values });
      return request('https://sheets.googleapis.com/v4/spreadsheets/' + id + '/values/' + encodeURIComponent(target) + '?valueInputOption=RAW',
        'PUT', { values }, grant);
    },
    async docs_read({ id }) {
      const paragraph = 'paragraph(elements(textRun(content)),paragraphStyle(headingId))';
      const fields = new URLSearchParams({ fields: `documentId,title,body(content(${paragraph},table(tableRows(tableCells(content(${paragraph}))))))` });
      return request('https://docs.googleapis.com/v1/documents/' + googleId(id) + '?' + fields);
    },
  };
}
