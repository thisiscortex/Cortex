import { GoogleApiError, createGoogleApiClient, googleId, requiredString, untrusted } from './google-api.mjs';

const API = 'https://docs.googleapis.com/v1/documents';

function endIndex(document) {
  let last = 1;
  for (const item of document.body?.content || []) if (Number.isInteger(item.endIndex)) last = Math.max(last, item.endIndex);
  return last;
}

async function approve(callback, account, operation) {
  if (!callback || !await callback({ account, ...operation })) throw new GoogleApiError('approval_required');
}

export function createDocsTools(paths, fetchImpl = fetch) {
  const api = createGoogleApiClient(paths, fetchImpl);
  return {
    async docs_get({ id, includeTabs = true }) {
      const document = await api.json(`${API}/${googleId(id)}?includeTabsContent=${includeTabs ? 'true' : 'false'}`);
      return untrusted('google-doc', document);
    },
    async docs_edit({ id, action, text, afterText }, approval) {
      const documentId = googleId(id);
      const content = requiredString(text, 200_000);
      const document = await api.json(`${API}/${documentId}`);
      const requests = [];
      if (action === 'replace') {
        const end = endIndex(document);
        if (end > 2) requests.push({ deleteContentRange: { range: { startIndex: 1, endIndex: end - 1 } } });
        requests.push({ insertText: { location: { index: 1 }, text: content } });
      } else if (action === 'append' || action === 'markdown') {
        requests.push({ insertText: { endOfSegmentLocation: {}, text: '\n' + content } });
      } else if (action === 'insert_after') {
        const needle = requiredString(afterText, 10_000);
        const raw = JSON.stringify(document.body?.content || []);
        const position = raw.indexOf(needle);
        if (position < 0) throw new GoogleApiError('text_not_found');
        // Exact structural positions vary by Docs tabs; replaceAll with a
        // unique sentinel keeps the edit bounded to the reviewed phrase.
        requests.push({ replaceAllText: { containsText: { text: needle, matchCase: true }, replaceText: needle + content } });
      } else throw new GoogleApiError('invalid_edit_action');
      await approve(approval, api.account(), { action: 'edit-google-doc', documentId, edit: action, preview: content.slice(0, 1000) });
      return api.json(`${API}/${documentId}:batchUpdate`, { method: 'POST', body: { requests } });
    },
    async docs_batch_update({ id, requests }, approval) {
      const documentId = googleId(id);
      if (!Array.isArray(requests) || !requests.length || requests.length > 50 || JSON.stringify(requests).length > 200_000) throw new GoogleApiError('invalid_batch_update');
      await approve(approval, api.account(), { action: 'docs-batch-update', documentId, requestCount: requests.length, requests });
      return api.json(`${API}/${documentId}:batchUpdate`, { method: 'POST', body: { requests } });
    },
  };
}
