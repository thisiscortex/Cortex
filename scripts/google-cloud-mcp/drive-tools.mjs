import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { GoogleApiError, createGoogleApiClient, googleId, optionalString, requiredString, untrusted } from './google-api.mjs';

const DRIVE = 'https://www.googleapis.com/drive/v3';
const DOC = 'application/vnd.google-apps.document';
const SHEET = 'application/vnd.google-apps.spreadsheet';
const SLIDES = 'application/vnd.google-apps.presentation';
const FOLDER = 'application/vnd.google-apps.folder';

const exports = {
  pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  csv: 'text/csv', txt: 'text/plain',
};

function csv(rows) {
  return (rows || []).map(row => (row || []).map(value => {
    const text = String(value ?? '');
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }).join(',')).join('\n');
}

function docText(document) {
  const out = [];
  const walk = content => {
    for (const item of content || []) {
      if (item.paragraph) {
        const text = (item.paragraph.elements || []).map(element => element.textRun?.content || '').join('').trimEnd();
        if (text) {
          const heading = item.paragraph.paragraphStyle?.namedStyleType?.match(/^HEADING_(\d)$/)?.[1];
          out.push((heading ? '#'.repeat(Number(heading)) + ' ' : '') + text);
        }
      }
      if (item.table) for (const row of item.table.tableRows || []) out.push('| ' + (row.tableCells || []).map(cell => {
        const nested = [];
        for (const part of cell.content || []) if (part.paragraph) nested.push((part.paragraph.elements || []).map(element => element.textRun?.content || '').join('').trim());
        return nested.join(' ').replace(/\|/g, '\\|');
      }).join(' | ') + ' |');
    }
  };
  walk(document.body?.content);
  for (const tab of document.tabs || []) walk(tab.documentTab?.body?.content);
  return out.join('\n\n').slice(0, 500_000);
}

function localText(file, mimeType) {
  const run = (command, args) => {
    const result = spawnSync(command, args, { encoding: 'utf8', timeout: 20_000, maxBuffer: 2 * 1024 * 1024 });
    return result.status === 0 ? String(result.stdout || '').replace(/\u0000/g, '').trim().slice(0, 500_000) : '';
  };
  if (mimeType === 'application/pdf') return run('pdftotext', [file, '-']);
  if (mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
    const xml = run('unzip', ['-p', file, 'word/document.xml']);
    return xml.replace(/<w:tab\/?\s*>/g, '\t').replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, ' ').replace(/\s+\n/g, '\n').trim();
  }
  if (mimeType === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') {
    const xml = run('unzip', ['-p', file, 'xl/sharedStrings.xml', 'xl/worksheets/*.xml']);
    return xml.replace(/<\/row>/g, '\n').replace(/<\/c>/g, '\t').replace(/<[^>]+>/g, ' ').replace(/\s+\n/g, '\n').trim();
  }
  return '';
}

async function approve(callback, account, operation) {
  if (!callback || !await callback({ account, ...operation })) throw new GoogleApiError('approval_required');
}

export function createDriveTools(paths, fetchImpl = fetch) {
  const api = createGoogleApiClient(paths, fetchImpl);
  const fileFields = 'id,name,mimeType,size,createdTime,modifiedTime,owners(displayName,emailAddress),parents,webViewLink,shared,trashed,driveId,capabilities(canEdit,canShare,canDelete)';

  async function metadata(id, fields = fileFields) {
    return api.json(`${DRIVE}/files/${googleId(id)}?supportsAllDrives=true&fields=${encodeURIComponent(fields)}`);
  }

  async function multipartUpload(file, metadataBody, fileId) {
    const boundary = 'cortex-upload-' + randomUUID();
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadataBody)}\r\n`),
      Buffer.from(`--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`), file.bytes,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const endpoint = `https://www.googleapis.com/upload/drive/v3/files${fileId ? '/' + googleId(fileId) : ''}?uploadType=multipart&supportsAllDrives=true&fields=${encodeURIComponent(fileFields)}`;
    return api.json(endpoint, { method: fileId ? 'PATCH' : 'POST', body, contentType: `multipart/related; boundary=${boundary}`, maxBytes: 512 * 1024 });
  }

  return {
    async drive_search({ query = '', mimeTypes = [], owner, folderId, driveId, pageToken, limit = 50 }) {
      const clauses = ['trashed = false'];
      if (query) clauses.push(`name contains '${requiredString(query, 300).replace(/['\\]/g, '\\$&')}'`);
      if (folderId) clauses.push(`'${googleId(folderId)}' in parents`);
      if (owner === 'me') clauses.push(`'me' in owners`);
      if (Array.isArray(mimeTypes) && mimeTypes.length) clauses.push('(' + mimeTypes.slice(0, 20).map(type => `mimeType = '${requiredString(type, 160).replace(/'/g, '')}'`).join(' or ') + ')');
      const params = new URLSearchParams({ q: clauses.join(' and '), pageSize: String(Math.min(100, Math.max(1, limit || 50))), fields: `nextPageToken,files(${fileFields})`, supportsAllDrives: 'true', includeItemsFromAllDrives: 'true' });
      if (driveId) { params.set('corpora', 'drive'); params.set('driveId', googleId(driveId)); }
      if (pageToken) params.set('pageToken', requiredString(pageToken, 1024));
      const result = await api.json(`${DRIVE}/files?${params}`);
      return untrusted('drive-search', result.files || [], { nextPageToken: result.nextPageToken || null });
    },
    async drive_recent({ limit = 50, pageToken } = {}) {
      const params = new URLSearchParams({ q: 'trashed = false', orderBy: 'modifiedTime desc', pageSize: String(Math.min(100, Math.max(1, limit || 50))), fields: `nextPageToken,files(${fileFields})`, supportsAllDrives: 'true', includeItemsFromAllDrives: 'true' });
      if (pageToken) params.set('pageToken', requiredString(pageToken, 1024));
      const result = await api.json(`${DRIVE}/files?${params}`);
      return untrusted('drive-recent', result.files || [], { nextPageToken: result.nextPageToken || null });
    },
    async drive_list({ folderId, sharedDrives = false, pageToken, limit = 100 } = {}) {
      if (sharedDrives) {
        const params = new URLSearchParams({ pageSize: String(Math.min(100, Math.max(1, limit || 100))) });
        if (pageToken) params.set('pageToken', requiredString(pageToken, 1024));
        return untrusted('shared-drives', await api.json(`${DRIVE}/drives?${params}`));
      }
      const params = new URLSearchParams({ q: `'${folderId ? googleId(folderId) : 'root'}' in parents and trashed = false`, pageSize: String(Math.min(100, Math.max(1, limit || 100))), fields: `nextPageToken,files(${fileFields})`, supportsAllDrives: 'true', includeItemsFromAllDrives: 'true' });
      if (pageToken) params.set('pageToken', requiredString(pageToken, 1024));
      const result = await api.json(`${DRIVE}/files?${params}`);
      return untrusted('drive-folder', result.files || [], { nextPageToken: result.nextPageToken || null });
    },
    async drive_metadata({ id }) {
      const file = await metadata(id, fileFields + ',permissions(id,type,role,emailAddress,domain,allowFileDiscovery)');
      const pathRows = [];
      let current = file;
      for (let depth = 0; depth < 20 && current?.parents?.[0]; depth++) {
        current = await metadata(current.parents[0], 'id,name,parents');
        pathRows.unshift({ id: current.id, name: current.name });
      }
      return untrusted('drive-metadata', { ...file, path: [...pathRows, { id: file.id, name: file.name }] });
    },
    async drive_fetch({ id, saveOriginal = false, exportFormat }, _approval, context = {}) {
      const file = await metadata(id);
      if (file.mimeType === DOC) {
        const document = await api.json(`https://docs.googleapis.com/v1/documents/${file.id}?includeTabsContent=true`);
        const markdown = docText(document);
        return untrusted('drive-document', { metadata: file, markdown }, { truncated: markdown.length >= 500_000 });
      }
      if (file.mimeType === SHEET) {
        const sheet = await api.json(`https://sheets.googleapis.com/v4/spreadsheets/${file.id}?fields=properties(title),sheets(properties(sheetId,title,gridProperties))`);
        const tabs = [];
        for (const tab of (sheet.sheets || []).slice(0, 50)) {
          const title = tab.properties?.title || 'Sheet1';
          const values = await api.json(`https://sheets.googleapis.com/v4/spreadsheets/${file.id}/values/${encodeURIComponent(title)}`);
          tabs.push({ title, csv: csv(values.values || []).slice(0, 500_000) });
        }
        return untrusted('drive-spreadsheet', { metadata: file, tabs });
      }
      if (file.mimeType === SLIDES) {
        const bytes = await api.buffer(`${DRIVE}/files/${file.id}/export?mimeType=${encodeURIComponent('text/plain')}`);
        return untrusted('drive-presentation', { metadata: file, text: bytes.toString('utf8').slice(0, 500_000) });
      }
      if (file.mimeType === FOLDER) return this.drive_list({ folderId: file.id });
      const bytes = await api.buffer(`${DRIVE}/files/${file.id}?alt=media&supportsAllDrives=true`);
      const textual = /^text\//.test(file.mimeType || '') || /(?:json|xml|csv|javascript)$/.test(file.mimeType || '');
      const savedPath = saveOriginal || !textual ? api.save(context.workspaceRoot, file.name, bytes) : null;
      const extracted = textual ? bytes.toString('utf8').slice(0, 500_000) : savedPath ? localText(savedPath, file.mimeType) : '';
      return untrusted('drive-file', { metadata: file, ...(extracted ? { text: extracted } : {}), ...(savedPath ? { path: savedPath } : {}), extracted: Boolean(extracted) });
    },
    async drive_export({ id, format }, _approval, context = {}) {
      const file = await metadata(id);
      const key = requiredString(format, 10).toLowerCase();
      const mimeType = exports[key];
      if (!mimeType) throw new GoogleApiError('invalid_export_format');
      const bytes = file.mimeType?.startsWith('application/vnd.google-apps.')
        ? await api.buffer(`${DRIVE}/files/${file.id}/export?mimeType=${encodeURIComponent(mimeType)}`)
        : await api.buffer(`${DRIVE}/files/${file.id}?alt=media&supportsAllDrives=true`);
      return { path: api.save(context.workspaceRoot, `${file.name}.${key}`, bytes), bytes: bytes.length, mimeType };
    },
    async drive_upload({ path: localPath, name, parentId, convertTo }, approval, context = {}) {
      const file = api.localFile(context.workspaceRoot, localPath);
      const targetMime = convertTo === 'doc' ? DOC : convertTo === 'sheet' ? SHEET : convertTo === 'slides' ? SLIDES : undefined;
      const metadataBody = { name: name ? requiredString(name, 300) : file.name, ...(parentId ? { parents: [googleId(parentId)] } : {}), ...(targetMime ? { mimeType: targetMime } : {}) };
      await approve(approval, api.account(), { action: 'upload-drive-file', localPath: file.path, name: metadataBody.name, parentId: parentId || null, convertTo: convertTo || null });
      return multipartUpload(file, metadataBody);
    },
    async drive_create({ name, mimeType = 'folder', parentId, markdown, headers = [], tabs = [] }, approval) {
      const target = mimeType === 'folder' ? FOLDER : mimeType === 'doc' ? DOC : mimeType === 'sheet' ? SHEET : mimeType === 'slides' ? SLIDES : mimeType;
      if (![FOLDER, DOC, SHEET, SLIDES].includes(target)) throw new GoogleApiError('invalid_mime_type');
      const body = { name: requiredString(name, 300), mimeType: target, ...(parentId ? { parents: [googleId(parentId)] } : {}) };
      await approve(approval, api.account(), { action: 'create-drive-file', ...body, initialContent: Boolean(markdown || headers.length || tabs.length) });
      const created = await api.json(`${DRIVE}/files?fields=${encodeURIComponent(fileFields)}`, { method: 'POST', body });
      if (target === DOC && markdown) await api.json(`https://docs.googleapis.com/v1/documents/${created.id}:batchUpdate`, { method: 'POST', body: { requests: [{ insertText: { location: { index: 1 }, text: String(markdown).slice(0, 200_000) } }] } });
      if (target === SHEET && (headers.length || tabs.length)) {
        const names = Array.isArray(tabs) ? tabs.slice(0, 50).map(item => requiredString(item, 200)) : [];
        let firstTitle = 'Sheet1';
        if (names.length) {
          const meta = await api.json(`https://sheets.googleapis.com/v4/spreadsheets/${created.id}?fields=sheets(properties(sheetId,title))`);
          const first = meta.sheets?.[0]?.properties;
          if (first) {
            firstTitle = names[0];
            const requests = [{ updateSheetProperties: { properties: { sheetId: first.sheetId, title: firstTitle }, fields: 'title' } },
              ...names.slice(1).map(title => ({ addSheet: { properties: { title } } }))];
            await api.json(`https://sheets.googleapis.com/v4/spreadsheets/${created.id}:batchUpdate`, { method: 'POST', body: { requests } });
          }
        }
        if (headers.length) await api.json(`https://sheets.googleapis.com/v4/spreadsheets/${created.id}/values/${encodeURIComponent(firstTitle + '!A1')}?valueInputOption=RAW`, { method: 'PUT', body: { values: [headers] } });
      }
      return created;
    },
    async drive_copy({ id, name, parentId }, approval) {
      const source = await metadata(id, 'id,name,mimeType');
      const body = { name: name ? requiredString(name, 300) : `Copy of ${source.name}`, ...(parentId ? { parents: [googleId(parentId)] } : {}) };
      await approve(approval, api.account(), { action: 'copy-drive-file', source, ...body });
      return api.json(`${DRIVE}/files/${source.id}/copy?supportsAllDrives=true&fields=${encodeURIComponent(fileFields)}`, { method: 'POST', body });
    },
    async drive_update({ id, name, addParentId, removeParentId, localPath }, approval, context = {}) {
      const file = await metadata(id, 'id,name,mimeType,parents');
      await approve(approval, api.account(), { action: 'update-drive-file', file, name: name || null, addParentId: addParentId || null, removeParentId: removeParentId || null, localPath: localPath || null });
      if (localPath) return multipartUpload(api.localFile(context.workspaceRoot, localPath), { ...(name ? { name: requiredString(name, 300) } : {}) }, file.id);
      const params = new URLSearchParams({ supportsAllDrives: 'true', fields: fileFields });
      if (addParentId) params.set('addParents', googleId(addParentId));
      if (removeParentId) params.set('removeParents', googleId(removeParentId));
      return api.json(`${DRIVE}/files/${file.id}?${params}`, { method: 'PATCH', body: name ? { name: requiredString(name, 300) } : {} });
    },
    async drive_share({ id, email, role = 'reader', anyone = false, allowDiscovery = false }, approval) {
      if (!['reader', 'commenter', 'writer'].includes(role)) throw new GoogleApiError('invalid_share_role');
      const file = await metadata(id, 'id,name,mimeType');
      const body = anyone ? { type: 'anyone', role, allowFileDiscovery: Boolean(allowDiscovery) }
        : { type: 'user', role, emailAddress: requiredString(email, 320) };
      await approve(approval, api.account(), { action: 'share-drive-file', file, recipient: anyone ? 'anyone-with-link' : body.emailAddress, role, allowDiscovery: Boolean(allowDiscovery) });
      return api.json(`${DRIVE}/files/${file.id}/permissions?supportsAllDrives=true&sendNotificationEmail=${anyone ? 'false' : 'true'}&fields=id,type,role,emailAddress,domain`, { method: 'POST', body });
    },
    async drive_delete({ id }, approval) {
      const file = await metadata(id, 'id,name,mimeType,parents');
      await approve(approval, api.account(), { action: 'trash-drive-file', file });
      return api.json(`${DRIVE}/files/${file.id}?supportsAllDrives=true&fields=id,name,trashed`, { method: 'PATCH', body: { trashed: true } });
    },
  };
}
