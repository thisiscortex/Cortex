// Permissions the user can grant, by friendly name. Each entry also names the
// Google API that must be enabled in the Cloud project before the permission
// does anything, so the setup guide can enable it first.

const auth = (suffix) => `https://www.googleapis.com/auth/${suffix}`;

export const SCOPE_CATALOG = {
  'analytics.readonly': { scope: auth('analytics.readonly'), apis: ['analyticsadmin.googleapis.com', 'analyticsdata.googleapis.com'], access: 'read', label: 'Google Analytics: read reports and account structure' },
  'analytics.edit': { scope: auth('analytics.edit'), apis: ['analyticsadmin.googleapis.com'], access: 'write', label: 'Google Analytics: change properties and settings' },
  'searchconsole.readonly': { scope: auth('webmasters.readonly'), apis: ['searchconsole.googleapis.com'], access: 'read', label: 'Search Console: read search performance' },
  'gmail.readonly': { scope: auth('gmail.readonly'), apis: ['gmail.googleapis.com'], access: 'read', label: 'Gmail: read mail and settings' },
  'gmail.modify': { scope: auth('gmail.modify'), apis: ['gmail.googleapis.com'], access: 'write', label: 'Gmail: read mail, manage labels, archive and trash' },
  'gmail.send': { scope: auth('gmail.send'), apis: ['gmail.googleapis.com'], access: 'write', label: 'Gmail: send mail' },
  'gmail.compose': { scope: auth('gmail.compose'), apis: ['gmail.googleapis.com'], access: 'write', label: 'Gmail: create drafts and send mail' },
  'drive.readonly': { scope: auth('drive.readonly'), apis: ['drive.googleapis.com'], access: 'read', label: 'Drive: read all files' },
  'drive.file': { scope: auth('drive.file'), apis: ['drive.googleapis.com'], access: 'write', label: 'Drive: only files this app creates or opens' },
  drive: { scope: auth('drive'), apis: ['drive.googleapis.com'], access: 'write', label: 'Drive: read, change and delete all files' },
  'sheets.readonly': { scope: auth('spreadsheets.readonly'), apis: ['sheets.googleapis.com'], access: 'read', label: 'Sheets: read spreadsheets' },
  sheets: { scope: auth('spreadsheets'), apis: ['sheets.googleapis.com'], access: 'write', label: 'Sheets: read and change spreadsheets' },
  'docs.readonly': { scope: auth('documents.readonly'), apis: ['docs.googleapis.com'], access: 'read', label: 'Docs: read documents' },
  docs: { scope: auth('documents'), apis: ['docs.googleapis.com'], access: 'write', label: 'Docs: read and change documents' },
  'calendar.readonly': { scope: auth('calendar.readonly'), apis: ['calendar-json.googleapis.com'], access: 'read', label: 'Calendar: read events' },
  calendar: { scope: auth('calendar'), apis: ['calendar-json.googleapis.com'], access: 'write', label: 'Calendar: read and change events' },
  'contacts.readonly': { scope: auth('contacts.readonly'), apis: ['people.googleapis.com'], access: 'read', label: 'Contacts: read contacts' },
  'tasks': { scope: auth('tasks'), apis: ['tasks.googleapis.com'], access: 'write', label: 'Tasks: read and change task lists' },
  'youtube.readonly': { scope: auth('youtube.readonly'), apis: ['youtube.googleapis.com'], access: 'read', label: 'YouTube: read channel and video data' },
  androidpublisher: { scope: auth('androidpublisher'), apis: ['androidpublisher.googleapis.com'], access: 'write', label: 'Google Play Console: manage apps, listings, releases, reviews and in-app products' },
  'playdeveloperreporting': { scope: auth('playdeveloperreporting'), apis: ['playdeveloperreporting.googleapis.com'], access: 'read', label: 'Google Play: read app list, vitals and crash data' },
  'cloud-platform': { scope: auth('cloud-platform'), apis: [], access: 'write', label: 'Google Cloud: full access to every enabled Cloud API' },
};

/** Sign-in scopes every grant carries, to learn which account approved. */
export const IDENTITY_SCOPES = ['openid', 'email'];

const RAW_SCOPE = /^https:\/\/www\.googleapis\.com\/auth\/[a-z0-9._/-]{1,120}$/;

/**
 * Resolves catalog names and raw googleapis.com scope URLs to scope URLs. A
 * scope outside www.googleapis.com/auth is refused: the consent screen would
 * show it, but this tool should never ask for one it cannot describe.
 */
export function resolveScopes(requested) {
  if (!Array.isArray(requested) || requested.length === 0) {
    throw new ScopeError('Pass at least one permission in scopes; see google_cloud_scopes for the names.');
  }
  const resolved = [];
  const apis = new Set();
  const unknown = [];
  for (const raw of requested) {
    const item = String(raw ?? '').trim();
    const entry = SCOPE_CATALOG[item];
    if (entry) {
      resolved.push({ name: item, scope: entry.scope, access: entry.access, label: entry.label });
      entry.apis.forEach((api) => apis.add(api));
    } else if (RAW_SCOPE.test(item)) {
      const byUrl = Object.entries(SCOPE_CATALOG).find(([, value]) => value.scope === item);
      resolved.push({ name: byUrl?.[0] ?? item, scope: item, access: byUrl?.[1].access ?? 'unknown', label: byUrl?.[1].label ?? item });
      byUrl?.[1].apis.forEach((api) => apis.add(api));
    } else {
      unknown.push(item);
    }
  }
  if (unknown.length) throw new ScopeError(`Unknown permission: ${unknown.join(', ')}. Use a name from google_cloud_scopes or a https://www.googleapis.com/auth/… URL.`);
  const seen = new Set();
  const unique = resolved.filter((entry) => (seen.has(entry.scope) ? false : seen.add(entry.scope)));
  return { scopes: unique, apis: [...apis].sort() };
}

export class ScopeError extends Error {
  constructor(message) {
    super(message);
    this.code = 'invalid_scopes';
  }
}

export function listCatalog() {
  return Object.entries(SCOPE_CATALOG).map(([name, entry]) => ({ name, access: entry.access, label: entry.label, apis: entry.apis }));
}
