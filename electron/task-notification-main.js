'use strict';

const appLocale = require('./app-locale');

const ENGINE_KINDS = new Set(['claude', 'codex', 'meta', 'local', 'antigravity', 'grok', 'kimi']);
const KINDS = new Set(['task_completed', 'approval_required', 'question_required', 'dot_message']);
// Each poll is a full request through the local Next server, polled even
// while every window is in the background; a few seconds of notification
// latency is the trade for keeping that idle load low.
const POLL_INTERVAL_MS = 3_000;
const MAX_IDENTITY_LENGTH = 512;

const providerLabels = {
  claude: 'Claude', codex: 'Codex', meta: 'Meta', local: 'Local',
  antigravity: 'Antigravity', grok: 'Grok', kimi: 'Kimi',
};

function isBoundedString(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_IDENTITY_LENGTH && !/[\u0000-\u001f\u007f]/.test(value);
}

function isActivation(value) {
  if (!value || typeof value !== 'object' || !ENGINE_KINDS.has(value.provider)) return false;
  if (value.type === 'durable') return isBoundedString(value.slug) && isBoundedString(value.sessionId);
  return value.type === 'draft' && isBoundedString(value.draftId);
}

// A ChatGPT dot message opens that dot's panel; it never names a session.
function isDotActivation(value) {
  return !!value && typeof value === 'object' && value.type === 'dot'
    && isBoundedString(value.dotId) && Object.keys(value).length === 2;
}

function isNotificationEvent(value) {
  return !!value && typeof value === 'object'
    && Number.isSafeInteger(value.seq) && value.seq > 0
    && KINDS.has(value.kind)
    && (value.kind === 'dot_message' ? isDotActivation(value.activation) : isActivation(value.activation))
    && typeof value.label === 'string' && value.label.length <= 120 && !/[\u0000-\u001f\u007f]/.test(value.label)
    && typeof value.body === 'string' && value.body.length <= 180 && !/[\u0000-\u001f\u007f]/.test(value.body)
    && (value.action === undefined || value.kind === 'approval_required'
      && value.action?.type === 'allow_once' && isBoundedString(value.action.token))
    && Number.isFinite(value.emittedAt);
}

function isFeedResponse(value) {
  return !!value && typeof value === 'object'
    && Number.isSafeInteger(value.latestSeq) && value.latestSeq >= 0
    && typeof value.reset === 'boolean' && Array.isArray(value.events)
    && (value.epoch === undefined || (typeof value.epoch === 'string' && value.epoch.length > 0 && value.epoch.length <= 128));
}

function sameActivation(left, right) {
  if (!isActivation(left) || !isActivation(right) || left.type !== right.type || left.provider !== right.provider) return false;
  return left.type === 'durable'
    ? left.slug === right.slug && left.sessionId === right.sessionId
    : left.draftId === right.draftId;
}

function notificationCopy(event) {
  if (event.kind === 'dot_message') return { title: event.label || appLocale.t('notifDotTitle'), body: event.body || appLocale.t('notifNewMessage') };
  const provider = providerLabels[event.activation.provider];
  const title = event.label || appLocale.t('notifSession', { provider });
  if (event.kind === 'approval_required') return { title, body: appLocale.t('notifApproval', { provider }) };
  if (event.kind === 'question_required') return { title, body: appLocale.t('notifQuestion', { provider }) };
  return { title, body: event.body || appLocale.t('notifTaskComplete') };
}

function attentionKind(event) {
  return event.kind === 'approval_required' ? 'approval' : event.kind === 'question_required' ? 'question' : null;
}

/**
 * Polls the local Next notification feed from Electron main. Renderer state is
 * not a lifecycle owner, so only this process creates native Notification
 * objects. All native copy is fixed here, never supplied by a renderer.
 */
function createTaskNotificationController({
  Notification,
  getAppUrl,
  openSession,
  canDeliver = async () => false,
  getPreferences = () => ({
    whenFocused: 'other-sessions',
    focusedStyle: 'in-app',
    kinds: { task_completed: true, approval_required: true, question_required: true, dot_message: true },
    sound: { id: 'builtin:chime', volume: 0.8 },
  }),
  getFocusedAttention = () => ({ chatFocused: false, surface: null, activation: null, pendingKind: null }),
  reportActivity = () => {},
  presentInApp = () => false,
  playSound = () => {},
  approveAction = async () => false,
  hostToken = '',
  onDeliveryFailure = () => {},
  fetchImpl = global.fetch,
  setTimeoutImpl = setTimeout,
  clearTimeoutImpl = clearTimeout,
  logger = console,
  pollIntervalMs = POLL_INTERVAL_MS,
}) {
  if (typeof Notification !== 'function' || typeof getAppUrl !== 'function' || typeof openSession !== 'function' || typeof fetchImpl !== 'function') {
    throw new Error('Task notification controller requires Notification, app URL, session opener, and fetch.');
  }

  let cursor = null;
  // The feed lives in the Next server's memory and numbers from 1 again after
  // that server restarts, while this process keeps its cursor. A changed epoch
  // is how a stale cursor is told apart from one that is simply up to date.
  let epoch = null;
  let timer = null;
  let started = false;
  let disposed = false;
  let inFlight = false;
  let requestController = null;
  const liveNotifications = new Set();

  function schedule() {
    if (!started || disposed || timer) return;
    timer = setTimeoutImpl(() => { timer = null; void poll(); }, pollIntervalMs);
    timer.unref?.();
  }

  function isSuppressed(event, focused, preferences) {
    if (preferences?.kinds?.[event.kind] === false) return true;
    if (focused?.chatFocused !== true) return false;
    if (preferences?.whenFocused === 'off') return true;
    if (preferences?.whenFocused === 'all') return false;
    // The server already drops a dot's messages while its panel is open.
    if (event.kind === 'dot_message') return false;
    if (event.kind === 'task_completed') {
      return sameActivation(focused?.activation, event.activation);
    }
    return sameActivation(focused?.activation, event.activation) && focused?.pendingKind === attentionKind(event);
  }

  async function show(event, canDeliverForBatch = canDeliver) {
    // In-app delivery is app-owned. Native delivery still requires fresh OS
    // permission readback; consumed events are never replayed after a grant.
    if (disposed) return;
    const preferences = getPreferences();
    const focused = getFocusedAttention();
    if (isSuppressed(event, focused, preferences)) return;
    const copy = notificationCopy(event);
    if (focused?.surface === 'workspace' && preferences?.focusedStyle === 'in-app') {
      try {
        const presented = presentInApp({
          kind: event.kind,
          providerLabel: event.kind === 'dot_message' ? 'ChatGPT' : providerLabels[event.activation.provider],
          label: event.label,
          body: event.body,
          ...(event.action ? { action: event.action } : {}),
          activation: event.activation,
          pendingKind: attentionKind(event),
          emittedAt: event.emittedAt,
        });
        if (presented !== false) {
          if (preferences?.sound?.id !== 'none') {
            try { playSound(preferences.sound); } catch { logger.warn?.('[task-notifications] Sound delivery failed.'); }
          }
          return;
        }
      } catch {
        logger.warn?.('[task-notifications] In-app delivery failed.');
      }
    }
    if (!await canDeliverForBatch() || disposed) return;
    if (typeof Notification.isSupported === 'function' && !Notification.isSupported()) return;
    let notification;
    try {
      notification = new Notification({
        ...copy,
        ...(event.action ? { actions: [{ type: 'button', text: appLocale.t('btnAllowOnce') }] } : {}),
        silent: true,
      });
      liveNotifications.add(notification);
      const release = () => liveNotifications.delete(notification);
      notification.on?.('close', release);
      notification.on?.('failed', () => {
        release();
        onDeliveryFailure('failed');
        logger.warn?.('[task-notifications] Native delivery failed.');
      });
      notification.on?.('click', () => {
        release();
        void Promise.resolve(openSession(event.activation, attentionKind(event)))
          .catch(() => logger.warn?.('[task-notifications] Notification activation failed.'));
      });
      notification.on?.('action', (details, legacyIndex) => {
        const actionIndex = Number.isInteger(details?.actionIndex) ? details.actionIndex : legacyIndex;
        if (actionIndex !== 0 || !event.action) return;
        release();
        void Promise.resolve(approveAction(event.action))
          .then((ok) => { if (!ok) return openSession(event.activation, attentionKind(event)); })
          .catch(() => openSession(event.activation, attentionKind(event)))
          .catch(() => logger.warn?.('[task-notifications] Notification approval action failed.'));
      });
      notification.show();
    } catch {
      liveNotifications.delete(notification);
      onDeliveryFailure('failed');
      logger.warn?.('[task-notifications] Native delivery failed.');
      return;
    }
    // A sound failure is not an OS delivery failure; keep it out of the
    // permission controller's failure accounting.
    if (preferences?.sound?.id !== 'none') {
      try { playSound(preferences.sound); } catch { logger.warn?.('[task-notifications] Sound delivery failed.'); }
    }
  }

  async function poll() {
    if (!started || disposed || inFlight) return;
    inFlight = true;
    requestController = new AbortController();
    const timeout = setTimeout(() => requestController?.abort(), 5000);
    try {
      const url = new URL('/api/session/notifications', getAppUrl());
      if (cursor !== null) url.searchParams.set('after', String(cursor));
      const response = await fetchImpl(url.toString(), {
        cache: 'no-store', signal: requestController.signal,
        ...(hostToken ? { headers: { 'x-cortex-task-notification-token': hostToken } } : {}),
      });
      if (!response?.ok) throw new Error('notification feed unavailable');
      const payload = await response.json();
      if (!isFeedResponse(payload)) throw new Error('notification feed invalid');
      if (disposed) return;
      if (cursor === null || payload.reset) {
        cursor = payload.latestSeq;
        epoch = payload.epoch ?? epoch;
        return;
      }
      if (epoch !== null && payload.epoch !== undefined && payload.epoch !== epoch) {
        // This response was filtered against a cursor from the previous feed,
        // so it can be missing events. Everything in the new feed happened
        // after this process last read, so re-read it from the start.
        epoch = payload.epoch;
        cursor = 0;
        return;
      }
      if (epoch === null && payload.epoch !== undefined) epoch = payload.epoch;
      if (!payload.events.length) { cursor = payload.latestSeq; return; }
      let permissionRead = null;
      const canDeliverForBatch = () => {
        if (!permissionRead) permissionRead = Promise.resolve().then(canDeliver).catch(() => false);
        return permissionRead;
      };
      let delivered = cursor;
      for (const event of payload.events) {
        if (!isNotificationEvent(event) || event.seq <= cursor || event.seq > payload.latestSeq) continue;
        if (disposed) break;
        try { reportActivity(event); }
        catch { logger.warn?.('[task-notifications] Session activity delivery failed.'); }
        try { await show(event, canDeliverForBatch); }
        catch { logger.warn?.('[task-notifications] Notification delivery failed.'); }
        if (disposed) break;
        delivered = event.seq;
      }
      cursor = disposed ? delivered : payload.latestSeq;
    } catch {
      logger.warn?.('[task-notifications] Notification feed poll failed.');
    } finally {
      clearTimeout(timeout);
      requestController = null;
      inFlight = false;
      schedule();
    }
  }

  return {
    start() { if (!started && !disposed) { started = true; void poll(); } },
    poll,
    dispose() {
      disposed = true;
      started = false;
      if (timer) clearTimeoutImpl(timer);
      timer = null;
      requestController?.abort();
      for (const notification of liveNotifications) notification.close?.();
      liveNotifications.clear();
    },
    status() { return { cursor, inFlight, liveNotificationCount: liveNotifications.size }; },
  };
}

module.exports = {
  POLL_INTERVAL_MS,
  createTaskNotificationController,
  isNotificationEvent,
  isFeedResponse,
  notificationCopy,
  sameActivation,
};
