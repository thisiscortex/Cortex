'use strict';

// Pure policy for pointer context: input validation, the in-memory mark store
// and the geometry that decides whether a mark still describes the screen.
// No Electron, no native addon — everything here is unit tested directly.

const MARK_TTL_MS = 30 * 60 * 1000;
const MAX_MARKS = 50;
// A mark belongs to the user turn it was recorded for: the renderer records it
// just before sending, so it precedes the turn's start by the upload/routing
// time. A voice turn adds transcription time. Matching by time (not by session
// id) also covers a new session's first turn, which has no id when it is sent.
const MARK_BEFORE_TURN_MS = 30 * 1000;
const MARK_AFTER_TURN_MS = 2 * 1000;
const SPEECH_POINT_TTL_MS = 60 * 1000;
const CURSOR_MOVED_THRESHOLD_PT = 3;
const BOUNDS_TOLERANCE_PT = 1;
const MARK_SOURCES = new Set(['enter', 'voice']);
const HOLLOW_ROLES = new Set(['AXWindow', 'AXGroup', 'AXScrollArea', 'AXWebArea', 'AXSplitGroup', 'AXLayoutArea', 'AXUnknown']);

class PointerContextError extends Error {
  constructor(code, message, status = 200) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

function isFinitePoint(value) {
  return !!value && Number.isFinite(value.x) && Number.isFinite(value.y);
}

function validateMarkRequest(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new PointerContextError('invalid_request', 'Expected an object.', 400);
  const source = input.source === undefined ? 'enter' : input.source;
  if (!MARK_SOURCES.has(source)) throw new PointerContextError('invalid_request', 'Invalid mark source.', 400);
  if (input.cursorOverComposer !== undefined && typeof input.cursorOverComposer !== 'boolean') {
    throw new PointerContextError('invalid_request', 'cursorOverComposer must be a boolean.', 400);
  }
  return { source, cursorOverComposer: input.cursorOverComposer === true };
}

function validateResolveRequest(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new PointerContextError('invalid_request', 'Expected an object.', 400);
  if (!Number.isSafeInteger(input.turnStartedAt) || input.turnStartedAt <= 0) {
    throw new PointerContextError('invalid_request', 'turnStartedAt must be a millisecond timestamp.', 400);
  }
  for (const key of ['fresh', 'includeWindowImage']) {
    if (input[key] !== undefined && typeof input[key] !== 'boolean') throw new PointerContextError('invalid_request', `${key} must be a boolean.`, 400);
  }
  return { turnStartedAt: input.turnStartedAt, fresh: input.fresh === true, includeWindowImage: input.includeWindowImage !== false };
}

/**
 * Picks the point a mark records. A voice turn uses where the cursor was when
 * speech started (the user points, then talks), if that was recent; otherwise
 * the cursor at send time. The composer check only applies to the send-time
 * point: a speech-start point was not taken while the user was in the composer.
 */
function chooseMarkPoint({ source, cursorOverComposer, cursorPoint, speechStart, now }) {
  if (source === 'voice' && speechStart && isFinitePoint(speechStart.point) && now - speechStart.t >= 0 && now - speechStart.t <= SPEECH_POINT_TTL_MS) {
    return { point: { x: speechStart.point.x, y: speechStart.point.y }, skipped: null };
  }
  if (cursorOverComposer) return { point: null, skipped: 'composer' };
  if (!isFinitePoint(cursorPoint)) return { point: null, skipped: 'no_cursor' };
  return { point: { x: cursorPoint.x, y: cursorPoint.y }, skipped: null };
}

/** Recent marks in memory only, newest last, expiring and bounded. */
function createMarkStore({ ttlMs = MARK_TTL_MS, maxMarks = MAX_MARKS, now = Date.now } = {}) {
  let marks = [];
  function prune() {
    const cutoff = now() - ttlMs;
    marks = marks.filter((mark) => mark.t >= cutoff);
    if (marks.length > maxMarks) marks = marks.slice(marks.length - maxMarks);
  }
  return {
    add(mark) {
      marks.push(mark);
      prune();
    },
    /** The newest mark recorded for a turn that started at turnStartedAt. */
    forTurn(turnStartedAt) {
      prune();
      if (turnStartedAt < now() - ttlMs) return { mark: null, expired: true };
      for (let index = marks.length - 1; index >= 0; index--) {
        const mark = marks[index];
        if (mark.t > turnStartedAt + MARK_AFTER_TURN_MS) continue;
        if (mark.t < turnStartedAt - MARK_BEFORE_TURN_MS) break;
        return { mark, expired: false };
      }
      return { mark: null, expired: false };
    },
    clear() { marks = []; },
    get size() { return marks.length; },
  };
}

function sameBounds(a, b) {
  if (!a || !b) return false;
  return ['x', 'y', 'width', 'height'].every((key) => Math.abs(a[key] - b[key]) <= BOUNDS_TOLERANCE_PT);
}

/**
 * Keeps the marked spot attached to its window: if the window moved since the
 * mark, the same window-relative point is used. A resize keeps the offset from
 * the top-left corner, clamped inside the window, and is reported to the agent.
 */
function translatePoint(point, markedBounds, currentBounds) {
  if (!markedBounds || !currentBounds) return { x: point.x, y: point.y };
  const localX = Math.min(Math.max(point.x - markedBounds.x, 0), currentBounds.width);
  const localY = Math.min(Math.max(point.y - markedBounds.y, 0), currentBounds.height);
  return { x: currentBounds.x + localX, y: currentBounds.y + localY };
}

function cursorMoved(markPoint, cursorPoint) {
  if (!isFinitePoint(markPoint) || !isFinitePoint(cursorPoint)) return false;
  return Math.hypot(markPoint.x - cursorPoint.x, markPoint.y - cursorPoint.y) > CURSOR_MOVED_THRESHOLD_PT;
}

function hasText(node) {
  return !!(node && (node.title || node.value || node.description || node.text));
}

/**
 * A hit that is only a container with no readable text, and no readable
 * neighbours, usually means Chromium has not built its web tree yet.
 */
function isHollowElement(element) {
  if (!element) return true;
  if (hasText(element)) return false;
  if (Array.isArray(element.siblings) && element.siblings.some(hasText)) return false;
  return HOLLOW_ROLES.has(element.role);
}

/** Electron's getMediaSourceId() is "window:<CGWindowID>:<n>". */
function windowIdFromMediaSourceId(value) {
  const match = /^window:(\d+):/.exec(String(value || ''));
  if (!match) return null;
  const id = Number(match[1]);
  return Number.isSafeInteger(id) && id > 0 && id <= 0xffffffff ? id : null;
}

module.exports = {
  MARK_TTL_MS,
  MAX_MARKS,
  MARK_BEFORE_TURN_MS,
  MARK_AFTER_TURN_MS,
  SPEECH_POINT_TTL_MS,
  PointerContextError,
  validateMarkRequest,
  validateResolveRequest,
  chooseMarkPoint,
  createMarkStore,
  sameBounds,
  translatePoint,
  cursorMoved,
  isHollowElement,
  windowIdFromMediaSourceId,
};
