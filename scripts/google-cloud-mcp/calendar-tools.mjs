import { GoogleApiError, createGoogleApiClient, googleId, optionalString, requiredString, untrusted } from './google-api.mjs';

const API = 'https://www.googleapis.com/calendar/v3';
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/;
const HAS_ZONE = /(Z|[+-]\d{2}:\d{2})$/;

async function approve(callback, account, operation) {
  if (!callback || !await callback({ account, ...operation })) throw new GoogleApiError('approval_required');
}

// Calendar IDs are addresses ("team@group.calendar.google.com", holiday IDs
// with "#"), so they are encoded rather than matched like Drive IDs.
function calendarPath(value) {
  const id = optionalString(value, 320) || 'primary';
  if (id === '.' || id === '..') throw new GoogleApiError('invalid_google_id');
  return `${API}/calendars/${encodeURIComponent(id)}/events`;
}

/** A day makes an all-day event; a time needs an offset or a timeZone. */
function eventTime(value, timeZone) {
  const input = requiredString(value, 40, 'invalid_event_time');
  if (DAY.test(input)) return { date: input, dateTime: null, timeZone: null };
  if (!DATE_TIME.test(input) || (!HAS_ZONE.test(input) && !timeZone)) throw new GoogleApiError('invalid_event_time');
  return { date: null, dateTime: input.length === 16 ? `${input}:00` : input, timeZone: timeZone || null };
}

function instant(value) {
  const input = requiredString(value, 40, 'invalid_event_time');
  const full = DAY.test(input) ? `${input}T00:00:00Z` : input;
  if (!HAS_ZONE.test(full) || Number.isNaN(Date.parse(full))) throw new GoogleApiError('invalid_event_time');
  return new Date(full).toISOString();
}

function eventBody({ summary, description, location, start, end, timeZone, attendees }) {
  const zone = optionalString(timeZone, 100);
  const body = {};
  if (summary !== undefined) body.summary = optionalString(summary, 1000);
  if (description !== undefined) body.description = optionalString(description, 8000);
  if (location !== undefined) body.location = optionalString(location, 1000);
  if (start !== undefined) body.start = eventTime(start, zone);
  if (end !== undefined) body.end = eventTime(end, zone);
  if (attendees !== undefined) {
    if (!Array.isArray(attendees) || attendees.length > 100) throw new GoogleApiError('invalid_arguments');
    body.attendees = attendees.map(email => ({ email: requiredString(email, 320) }));
  }
  return body;
}

const updates = notify => `sendUpdates=${notify ? 'all' : 'none'}`;

export function createCalendarTools(paths, fetchImpl = fetch) {
  const api = createGoogleApiClient(paths, fetchImpl);
  return {
    async calendar_list({ pageToken } = {}) {
      const params = new URLSearchParams({ maxResults: '100', fields: 'nextPageToken,items(id,summary,primary,accessRole,timeZone)' });
      if (pageToken) params.set('pageToken', requiredString(pageToken, 1024));
      return untrusted('google-calendar-list', await api.json(`${API}/users/me/calendarList?${params}`));
    },
    async calendar_events({ calendarId, timeMin, timeMax, query, limit = 50, pageToken }) {
      const params = new URLSearchParams({
        singleEvents: 'true', orderBy: 'startTime',
        maxResults: String(Math.min(250, Math.max(1, limit || 50))),
        timeMin: timeMin ? instant(timeMin) : new Date().toISOString(),
      });
      if (timeMax) params.set('timeMax', instant(timeMax));
      if (query) params.set('q', requiredString(query, 500));
      if (pageToken) params.set('pageToken', requiredString(pageToken, 1024));
      return untrusted('google-calendar-events', await api.json(`${calendarPath(calendarId)}?${params}`));
    },
    async calendar_get({ calendarId, eventId }) {
      return untrusted('google-calendar-event', await api.json(`${calendarPath(calendarId)}/${googleId(eventId, 1024)}`));
    },
    async calendar_create({ calendarId, notify = false, ...fields }, approval) {
      const body = eventBody(fields);
      if (!body.summary || !body.start || !body.end) throw new GoogleApiError('invalid_arguments');
      const url = `${calendarPath(calendarId)}?${updates(notify)}`;
      await approve(approval, api.account(), { action: 'create-calendar-event', event: body, notify });
      return api.json(url, { method: 'POST', body });
    },
    async calendar_update({ calendarId, eventId, notify = false, ...fields }, approval) {
      const id = googleId(eventId, 1024);
      const body = eventBody(fields);
      if (!Object.keys(body).length) throw new GoogleApiError('invalid_arguments');
      const url = `${calendarPath(calendarId)}/${id}?${updates(notify)}`;
      await approve(approval, api.account(), { action: 'update-calendar-event', eventId: id, changes: body, notify });
      return api.json(url, { method: 'PATCH', body });
    },
    async calendar_delete({ calendarId, eventId, notify = false }, approval) {
      const id = googleId(eventId, 1024);
      const url = `${calendarPath(calendarId)}/${id}?${updates(notify)}`;
      await approve(approval, api.account(), { action: 'delete-calendar-event', eventId: id, notify });
      await api.json(url, { method: 'DELETE' });
      return { id, deleted: true };
    },
  };
}
