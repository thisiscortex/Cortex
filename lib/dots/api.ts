import { CodexApiError, codexGet, codexPost } from '../codex-web';
import {
  DOT_MESSAGE_MAX_LENGTH,
  type DotActivity,
  type DotActivityStatus,
  type DotLink,
  type DotMessage,
  type DotSummary,
} from './types';

/**
 * chatgpt.com Dots endpoints, all under /backend-api with the Codex Bearer
 * token (verified 2026-12-04, plans/dots-codex-findings.md §3.2–3.3):
 *   GET  /cloud-aeons                         list the account's dots
 *   GET  /messaging/rooms/{room}/messages     newest window, oldest first;
 *                                             ?limit=N&before=<message id> pages back
 *   POST /messaging/rooms/{room}/messages     {content:{text}, request_id}
 *   POST /messaging/rooms/{room}/read         {last_read_at}: read on every
 *                                             device, as the ChatGPT app does
 * Messages may carry link attachments (content.attachments, type "link") and
 * the dot's cloud-browser work (message_metadata.browser_activity, no text).
 * The API is private and can change without notice: every reader here is
 * defensive and drops anything it does not recognise.
 */

const ID_PATTERN = /^[A-Za-z0-9_.:~-]{1,200}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAGE_LIMIT = 30;

export interface RawDot {
  summary: DotSummary;
  ownerAccountUserId: string | null;
  /** The account's read mark for the room, from the dot list's room preview. */
  lastReadAt: string | null;
}

const ISO_TIME = /^\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:?\d{2})$/;

function str(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

export function isDotsId(value: unknown): value is string {
  return typeof value === 'string' && ID_PATTERN.test(value);
}

export function isSendRequestId(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

/** True when the Codex login itself is the problem (missing, expired, or refused). */
export function isDotsAuthError(error: unknown): boolean {
  if (error instanceof CodexApiError) return error.status === 401 || error.status === 403;
  const message = error instanceof Error ? error.message : String(error);
  return /auth\.json|not logged in|No access token|token rejected/i.test(message);
}

function parseDot(value: unknown): RawDot | null {
  if (!value || typeof value !== 'object') return null;
  const item = value as Record<string, unknown>;
  const id = str(item.id);
  const roomId = str(item.messaging_room_id);
  if (!isDotsId(id) || !isDotsId(roomId)) return null;
  if (item.status !== undefined && item.status !== 'active') return null;
  const avatarUrl = str(item.avatar_url);
  return {
    summary: {
      id,
      roomId,
      name: (str(item.display_name) ?? 'Dot').slice(0, 60),
      avatarUrl: avatarUrl && /^https:\/\/[a-z0-9.-]+\.oaiusercontent\.com\//i.test(avatarUrl) ? avatarUrl : null,
      color: str(item.color)?.slice(0, 24) ?? null,
      isPrimary: item.is_primary === true,
      paused: item.is_paused === true || item.is_admin_paused === true,
    },
    ownerAccountUserId: str(item.owner_account_user_id),
    lastReadAt: isoTime((item.messaging_room_preview as Record<string, unknown> | undefined)?.last_read_at),
  };
}

function isoTime(value: unknown): string | null {
  return typeof value === 'string' && value.length <= 40 && ISO_TIME.test(value) ? value : null;
}

function clip(value: unknown, max: number): string | null {
  const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  return text ? text.slice(0, max) : null;
}

function webUrl(value: unknown, protocols: readonly string[]): string | null {
  if (typeof value !== 'string' || value.length > 2_048) return null;
  try {
    const url = new URL(value);
    return protocols.includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

function parseLink(value: unknown): DotLink | null {
  if (!value || typeof value !== 'object') return null;
  const item = value as Record<string, unknown>;
  if (item.type !== 'link') return null;
  const url = webUrl(item.url, ['https:', 'http:']);
  if (!url) return null;
  return {
    url,
    title: clip(item.title, 200),
    description: clip(item.description, 300),
    thumbnailUrl: webUrl(item.thumbnail_url, ['https:']),
  };
}

function activityStatus(value: unknown): DotActivityStatus {
  const status = typeof value === 'string' ? value.toLowerCase() : '';
  // No status at all is treated as finished, so an odd record never spins forever.
  if (!status || /^(completed?|succeeded|success|done|finished)$/.test(status)) return 'done';
  if (/fail|error|cancel|interrupt|stop|abort/.test(status)) return 'failed';
  return 'running';
}

function parseActivity(metadata: unknown): DotActivity | null {
  if (!metadata || typeof metadata !== 'object') return null;
  const activity = (metadata as Record<string, unknown>).browser_activity;
  if (!activity || typeof activity !== 'object') return null;
  const item = activity as Record<string, unknown>;
  if (item.preview_only === true) return null;
  const title = clip(item.activity_title, 160);
  if (!title) return null;
  return { title, status: activityStatus(item.status), summary: clip(item.completion_summary, 300) };
}

export async function fetchDots(): Promise<RawDot[]> {
  const result = await codexGet('/backend-api/cloud-aeons');
  const items = Array.isArray(result?.items) ? result.items : [];
  const dots = items.map(parseDot).filter((dot: RawDot | null): dot is RawDot => !!dot);
  // The primary dot first; the rest keep the server's order.
  return dots.sort((a: RawDot, b: RawDot) => Number(b.summary.isPrimary) - Number(a.summary.isPrimary));
}

function parseMessage(value: unknown, ownerAccountUserId: string | null): DotMessage | null {
  if (!value || typeof value !== 'object') return null;
  const item = value as Record<string, unknown>;
  const id = str(item.id);
  const createdAt = str(item.created_at);
  if (!id || id.length > 400 || !createdAt || item.deleted_at) return null;
  const content = item.content as Record<string, unknown> | undefined;
  const text = typeof content?.text === 'string' ? content.text : '';
  const links = (Array.isArray(content?.attachments) ? content.attachments : [])
    .map(parseLink)
    .filter((link): link is DotLink => !!link)
    .slice(0, 6);
  const activity = parseActivity(item.message_metadata);
  // Empty placeholders (the dot's draft, superseded by its next message) are dropped.
  if (!text.trim() && !links.length && !activity) return null;
  const sender = str(item.account_user_id);
  return {
    id,
    // Both sides carry role "user"; the dot is whoever is not the owner.
    fromDot: !!sender && !!ownerAccountUserId && sender !== ownerAccountUserId,
    text,
    createdAt,
    requestId: str(item.request_id),
    ...(links.length ? { links } : {}),
    ...(activity ? { activity } : {}),
  };
}

/** Moves the account's read mark for a room forward, so phone badges clear too. */
export async function markDotRoomRead(roomId: string, lastReadAt: string): Promise<void> {
  if (!isDotsId(roomId)) throw new Error('Invalid dot room.');
  if (!isoTime(lastReadAt)) throw new Error('Invalid read time.');
  await codexPost(`/backend-api/messaging/rooms/${encodeURIComponent(roomId)}/read`, { last_read_at: lastReadAt });
}

export async function fetchDotMessages(
  roomId: string,
  ownerAccountUserId: string | null,
  before?: string,
): Promise<DotMessage[]> {
  if (!isDotsId(roomId)) throw new Error('Invalid dot room.');
  const query = new URLSearchParams({ limit: String(PAGE_LIMIT) });
  if (before) query.set('before', before);
  const result = await codexGet(`/backend-api/messaging/rooms/${encodeURIComponent(roomId)}/messages?${query}`);
  const items = Array.isArray(result?.items) ? result.items : [];
  return items
    .map((item: unknown) => parseMessage(item, ownerAccountUserId))
    .filter((message: DotMessage | null): message is DotMessage => !!message)
    .sort((a: DotMessage, b: DotMessage) => a.createdAt.localeCompare(b.createdAt));
}

export async function postDotMessage(
  roomId: string,
  ownerAccountUserId: string | null,
  text: string,
  requestId: string,
): Promise<DotMessage> {
  if (!isDotsId(roomId)) throw new Error('Invalid dot room.');
  if (!isSendRequestId(requestId)) throw new Error('Invalid send id.');
  const body = text.trim();
  if (!body || body.length > DOT_MESSAGE_MAX_LENGTH) throw new Error('Message is empty or too long.');
  // request_id is the server's "stable send identifier": a retry with the
  // same id is the same message, never a duplicate.
  const result = await codexPost(`/backend-api/messaging/rooms/${encodeURIComponent(roomId)}/messages`, {
    content: { text: body },
    request_id: requestId,
  });
  const message = parseMessage(result, ownerAccountUserId);
  return message ?? { id: `local:${requestId}`, fromDot: false, text: body, createdAt: new Date().toISOString(), requestId };
}
