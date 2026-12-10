'use strict';

// App Store app reports. Kept apart from policy.js so an app event can never be
// labelled as Cortex (or the reverse), and so loosening one cannot loosen the
// other. Every field is rebuilt from host-owned metadata; nothing an app wrote
// (messages, stacks, URLs, ports, paths) is carried. Shared in Node and tests.
const APP_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const APP_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]{1,32})?$/;
const SERVICE_ID = /^[a-z0-9][a-z0-9-]{0,31}$/;
// The release string readConfig builds: `<product>@<tag>+<commit>`.
const CORTEX_RELEASE = /^[a-z0-9-]{1,32}@[A-Za-z0-9.-]{1,48}\+[A-Za-z0-9]{1,40}$/;
const SURFACES = new Set(['app-service', 'app-mcp', 'app-window', 'app-settings', 'app-file-preview']);
const OPERATIONS = new Set(['startup', 'process_exit', 'process_crash', 'unresponsive', 'load', 'health_failed', 'reports_dropped']);
const REASONS = new Set(['crashed', 'oom', 'launch-failed', 'integrity-failure', 'abnormal-exit', 'killed', 'unknown']);
const CODES = new Set(['ENOENT', 'EACCES', 'EPERM', 'ENOSPC', 'ENOMEM', 'EMFILE', 'EADDRINUSE',
  'mcp_startup_failed', 'mcp_runtime_failed']);
const OPERATIONAL = new Set(['unresponsive', 'load', 'health_failed', 'reports_dropped']);

function boundedInteger(value) {
  const number = Number(value);
  return value !== undefined && value !== null && Number.isSafeInteger(number) && number >= -32768 && number <= 65535
    ? String(number) : null;
}

function sanitizeAppEvent(event, metadata = {}) {
  if (!event || typeof event !== 'object' || event.type && event.type !== 'error') return null;
  const source = { ...event.tags, ...metadata };
  if (!APP_ID.test(source.app_id ?? '')) return null;
  if (!OPERATIONS.has(source.operation)) return null;
  const tags = { runtime: 'app', app_id: source.app_id, observed_by: 'host', operation: source.operation };
  if (APP_VERSION.test(source.app_version ?? '')) tags.app_version = source.app_version;
  if (SURFACES.has(source.surface)) tags.surface = source.surface;
  if (SERVICE_ID.test(source.service ?? '')) tags.service = source.service;
  if (CORTEX_RELEASE.test(source.cortex_release ?? '')) tags.cortex_release = source.cortex_release;
  if (/^[a-z0-9-]{1,32}$/.test(source.product ?? '')) tags.product = source.product;
  if (REASONS.has(source.reason)) tags.reason = source.reason;
  if (CODES.has(source.code)) tags.code = source.code;
  const exitCode = boundedInteger(source.exit_code);
  if (exitCode !== null) tags.exit_code = exitCode;
  const dropped = boundedInteger(source.dropped);
  if (dropped !== null) tags.dropped = dropped;
  tags.category = OPERATIONAL.has(tags.operation) || source.category === 'operational' ? 'operational' : 'defect';
  const result = {
    ...(/^[a-f0-9]{32}$/i.test(event.event_id) ? { event_id: event.event_id } : {}),
    level: tags.category === 'operational' ? 'warning' : 'error',
    platform: 'other',
    tags,
    message: `App ${tags.app_id} ${tags.surface || 'unknown-surface'} ${tags.operation}${tags.code ? ` (${tags.code})` : ''}`,
    fingerprint: ['app', tags.app_id, tags.surface || 'no-surface', tags.service || 'no-service', tags.operation,
      tags.code || tags.reason || tags.exit_code || 'unknown'],
  };
  if (Number.isFinite(event.timestamp) && event.timestamp > 0) result.timestamp = event.timestamp;
  return result;
}

// Sentry release for an app event: the app's own installed version, never the
// Cortex build. The Cortex build that observed it is a separate tag.
function appRelease(clean) {
  return `${clean.tags.app_id}@${clean.tags.app_version || 'unknown'}`;
}

/**
 * Map a child process exit to a report, or null when it is not a failure.
 * A clean exit is ignored: on-demand services may stop themselves when idle.
 */
function classifyExit(code, signal) {
  if (signal) {
    if (['SIGSEGV', 'SIGBUS', 'SIGABRT', 'SIGILL', 'SIGFPE', 'SIGTRAP'].includes(signal)) {
      return { operation: 'process_crash', reason: 'crashed' };
    }
    return { operation: 'process_exit', reason: 'killed', category: 'operational' };
  }
  if (!Number.isSafeInteger(code) || code === 0) return null;
  // Windows reports crashes as NTSTATUS error values (0xC0000000–0xCFFFFFFF,
  // e.g. 0xC0000005), signed or unsigned, which do not fit the exit-code tag.
  const unsigned = code < 0 ? code + 2 ** 32 : code;
  if (unsigned >= 0xC0000000 && unsigned <= 0xCFFFFFFF) return { operation: 'process_crash', reason: 'crashed' };
  return { operation: 'process_exit', reason: 'abnormal-exit', exit_code: code };
}

module.exports = { sanitizeAppEvent, appRelease, classifyExit, APP_ID, APP_VERSION };
