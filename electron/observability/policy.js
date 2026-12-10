'use strict';

// Shared in Node, the isolated preload and the browser. No I/O and no SDK scope
// is forwarded: reconstruct a small event instead of trying to blacklist secrets.
const sourceFiles = new Set(require('../../lib/observability/source-files.json'));
const routes = require('../../lib/observability/route-templates.json');
const channels = new Set(require('../../lib/observability/channels.json'));
const METHODS = new Set(['GET', 'HEAD', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS']);
const PROVIDERS = new Set(['claude', 'codex', 'meta', 'local', 'antigravity', 'grok', 'kimi']);
const RUNTIMES = new Set(['main', 'preload', 'renderer', 'next']);
const SURFACES = new Set(['workspace', 'chat-popup', 'chat-hud', 'pet', 'auxiliary', 'server', 'utility', 'gpu']);
const OPERATIONS = new Set(['exception', 'request', 'turn', 'worker', 'ipc', 'startup', 'load',
  'process_exit', 'process_crash', 'unresponsive', 'recovered', 'previous_run_unclean', 'event_loop_block', 'background', 'reports_dropped']);
const NATIVE_CODES = new Set(['ENOENT', 'EACCES', 'EPERM', 'ENOSPC', 'ENOMEM', 'EIO', 'EMFILE',
  'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EPIPE', 'ERR_WORKER_OUT_OF_MEMORY',
  'ERR_WORKER_NOT_RUNNING', 'ERR_IPC_CHANNEL_CLOSED', 'ERR_NETWORK', 'ERR_CONNECTION_REFUSED',
  'ERR_CONNECTION_RESET', 'ERR_TIMED_OUT', 'ERR_FILE_NOT_FOUND']);
const WORKER_CODES = new Set(['worker_failed', 'worker_protocol', 'worker_resource_exhausted',
  'worker_startup_timeout', 'worker_timeout', 'worker_unavailable', 'worker_queue_full']);
const FEATURE_CODES = new Set(['computer_use_preview_invalid_image', 'computer_use_preview_cache_failed']);
const OPERATIONAL_CODES = new Set(['CLAUDE_CLI_LOGIN_REQUIRED', 'CODEX_CLI_LOGIN_REQUIRED',
  'ANTIGRAVITY_CLI_LOGIN_REQUIRED', 'ANTIGRAVITY_CLI_NOT_INSTALLED', 'GROK_CLI_LOGIN_REQUIRED',
  'GROK_CLI_NOT_INSTALLED', 'KIMI_CLI_LOGIN_REQUIRED', 'KIMI_CLI_NOT_INSTALLED', 'KIMI_CLI_PURCHASE_REQUIRED',
  'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'ENOSPC', 'EACCES', 'EPERM']);
const TYPES = new Set(['Error', 'TypeError', 'RangeError', 'ReferenceError', 'SyntaxError', 'URIError',
  'AggregateError', 'TimeoutError', 'AbortError', 'SessionTranscriptWorkerError']);
const REASONS = new Set(['crashed', 'oom', 'launch-failed', 'integrity-failure', 'abnormal-exit',
  'killed', 'clean-exit', 'pending', 'unknown']);
const nativeStackGetter = Object.getOwnPropertyDescriptor(new Error(), 'stack')?.get;

function routeTemplate(raw) {
  if (typeof raw !== 'string' || raw.length > 8192) return null;
  let pathname;
  try { pathname = new URL(raw, 'http://cortex.invalid').pathname; } catch { return null; }
  for (const template of routes) {
    const expression = template.split('/').map(part => /^\[\[\.\.\./.test(part) ? '.*'
      : /^\[\.\.\./.test(part) ? '.+' : /^\[/.test(part) ? '[^/]+'
        : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('/');
    if (new RegExp(`^${expression}/?$`).test(pathname)) return template;
  }
  return null;
}

function codeFile(raw) {
  if (typeof raw !== 'string' || raw.length > 4096) return null;
  let normalized = raw.replace(/\\/g, '/').split(/[?#]/, 1)[0];
  try { normalized = decodeURIComponent(normalized); } catch { return null; }
  // Sender, queue and uploader all project again. Canonical server artifacts
  // must survive those boundaries just like canonical source/client paths.
  if (normalized.startsWith('app:///server/')) normalized = `/.next/server/${normalized.slice('app:///server/'.length)}`;
  // Accept only checked-in code names. Never send a filesystem prefix or a
  // dynamic route value. Also handles webpack-internal module filenames.
  for (const marker of ['electron/', 'lib/', 'components/', 'app/', 'scripts/']) {
    const at = normalized.lastIndexOf(marker);
    if (at < 0) continue;
    const candidate = normalized.slice(at);
    if (sourceFiles.has(candidate)) return `app:///${candidate}`;
    if (normalized.includes('/.next') && candidate.endsWith('.js')
      && [candidate.replace(/\.js$/, '.ts'), candidate.replace(/\.js$/, '.tsx')].some(file => sourceFiles.has(file))) {
      return `app:///server/${candidate}`;
    }
  }
  const chunk = normalized.match(/(?:\/|^)(?:_next\/static|\.next(?:-dev\/\d+)?\/static)\/chunks\/([^?#]+\.js)$/);
  if (chunk && !chunk[1].includes('..')) {
    const hashed = chunk[1].match(/^(.+)[.-][a-f0-9]{8,}\.js$/);
    const prefix = hashed?.[1];
    if (prefix && (/^(?:[0-9]+|[a-f0-9]{8,}|webpack|framework|polyfills|main|main-app|app-pages-internals)$/.test(prefix)
      || sourceFiles.has(`${prefix}.tsx`) || sourceFiles.has(`${prefix}.ts`))) {
      return `app:///_next/static/chunks/${chunk[1]}`;
    }
  }
  // Server output chunk names are build artifacts, never request paths.
  const server = normalized.match(/\/\.next(?:-dev\/\d+)?\/server\/(?:chunks\/(?:ssr\/)?)?([0-9a-f_.-]+\.js)$/i);
  return server ? `app:///server/${server[1]}` : null;
}

function cleanFrames(frames) {
  if (!Array.isArray(frames)) return [];
  return frames.slice(-40).flatMap(frame => {
    const filename = codeFile(frame?.filename ?? frame?.abs_path);
    if (!filename) return [];
    const result = { filename, in_app: true };
    for (const key of ['lineno', 'colno']) {
      if (Number.isSafeInteger(frame[key]) && frame[key] > 0 && frame[key] < 1e8) result[key] = frame[key];
    }
    return [result];
  });
}

function safeCode(value) {
  return NATIVE_CODES.has(value) || WORKER_CODES.has(value) || FEATURE_CODES.has(value) || OPERATIONAL_CODES.has(value) ? value : null;
}

function sanitizeEvent(event, metadata = {}) {
  if (!event || typeof event !== 'object' || event.type && event.type !== 'error') return null;
  const source = { ...event.tags, ...metadata };
  const tags = {};
  tags.runtime = RUNTIMES.has(source.runtime) ? source.runtime : 'next';
  if (SURFACES.has(source.surface)) tags.surface = source.surface;
  tags.operation = OPERATIONS.has(source.operation) ? source.operation : 'exception';
  tags.category = source.category === 'operational' ? 'operational' : 'defect';
  if (PROVIDERS.has(source.provider)) tags.provider = source.provider;
  if (METHODS.has(source.method)) tags.method = source.method;
  if (channels.has(source.channel)) tags.channel = source.channel;
  const route = routeTemplate(source.route);
  if (route) tags.route = route;
  const code = safeCode(source.code);
  if (code) tags.code = code;
  if (OPERATIONAL_CODES.has(code)) tags.category = 'operational';
  if (REASONS.has(source.reason)) tags.reason = source.reason;
  for (const key of ['status', 'exit_code', 'attempt', 'dropped']) {
    const value = Number(source[key]);
    if (source[key] !== undefined && Number.isSafeInteger(value) && value >= -32768 && value <= 65535) tags[key] = String(value);
  }
  if (typeof source.recovered === 'boolean') tags.recovered = String(source.recovered);
  // Products can share one Sentry project; the host sets this, never a scope.
  if (/^[a-z0-9-]{1,32}$/.test(source.product)) tags.product = source.product;
  const uuid = /^[a-f0-9]{32}$/i;
  const result = {
    ...(uuid.test(event.event_id) ? { event_id: event.event_id } : {}),
    level: tags.category === 'operational' ? 'warning' : 'error',
    platform: 'javascript', tags,
    message: `Cortex ${tags.runtime} ${tags.operation}${code ? ` (${code})` : ''}`,
  };
  if (Number.isFinite(event.timestamp) && event.timestamp > 0) result.timestamp = event.timestamp;
  const values = event.exception?.values;
  if (Array.isArray(values)) {
    result.exception = { values: values.slice(-5).map(value => ({
      type: TYPES.has(value?.type) ? value.type : 'Error',
      value: 'Error details withheld',
      stacktrace: { frames: cleanFrames(value?.stacktrace?.frames) },
      mechanism: { type: 'generic', handled: value?.mechanism?.handled !== false },
    })) };
  }
  if (!result.exception?.values?.some(value => value.stacktrace.frames.length)) {
    result.fingerprint = [tags.product || 'cortex', tags.runtime, tags.operation, tags.surface || 'no-surface', tags.route || tags.channel || 'no-route', tags.code || 'no-code', tags.reason || tags.status || 'unknown'];
  }
  // Debug IDs are needed for source-map resolution. Keep only IDs attached to
  // a retained app artifact, never full debug metadata or arbitrary images.
  const images = event.debug_meta?.images;
  if (Array.isArray(images)) {
    const clean = images.slice(0, 20).flatMap(item => {
      const code_file = codeFile(item?.code_file);
      if (!code_file || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(item.debug_id)) return [];
      return [{ type: 'sourcemap', code_file, debug_id: item.debug_id }];
    });
    if (clean.length) result.debug_meta = { images: clean };
  }
  return result;
}

function exceptionEvent(error, metadata) {
  try {
    const values = [];
    const seen = new Set();
    let current = error;
    let code;
    for (let depth = 0; depth < 5 && current && typeof current === 'object' && !seen.has(current); depth++) {
      seen.add(current);
      // A fatal monitor must not invoke custom stack/cause getters or a custom
      // inspector, which could recurse into the same failure/source mapper.
      const stackDescriptor = Object.getOwnPropertyDescriptor(current, 'stack');
      const name = Object.getOwnPropertyDescriptor(current, 'name')?.value
        ?? Object.getOwnPropertyDescriptor(Object.getPrototypeOf(current) || {}, 'name')?.value;
      const ownCode = Object.getOwnPropertyDescriptor(current, 'code')?.value;
      // Node 22/24 expose the standard V8 stack as an accessor. Only this
      // intrinsic is allowed, never a user-defined getter. Skip pipe failures:
      // repeatedly asking Next's source mapper for EPIPE stacks caused an
      // exception/console loop in the existing dev launcher incident.
      const stack = stackDescriptor?.value ?? (ownCode !== 'EPIPE' && nativeStackGetter
        && stackDescriptor?.get === nativeStackGetter ? Reflect.apply(nativeStackGetter, current, []) : undefined);
      if (depth === 0) code = safeCode(ownCode);
      const frames = [];
      if (typeof stack === 'string') for (const line of stack.split('\n').slice(1, 45)) {
        const match = line.match(/(?:\(|at\s+)(.+):(\d+):(\d+)\)?$/);
        if (match) frames.unshift({ filename: match[1], lineno: +match[2], colno: +match[3] });
      }
      values.unshift({ type: name, stacktrace: { frames }, mechanism: { handled: metadata?.handled !== false } });
      current = Object.getOwnPropertyDescriptor(current, 'cause')?.value;
    }
    // Fatal capture cannot await SDK enrichment. Build-injected Debug IDs are
    // available synchronously; retain only images matching this error's frames.
    const retained = new Set(values.flatMap(value => cleanFrames(value.stacktrace.frames).map(frame => frame.filename)));
    const images = [];
    const registry = Object.getOwnPropertyDescriptor(globalThis, '_sentryDebugIds')?.value;
    if (registry && typeof registry === 'object') for (const stack of Object.keys(registry)) {
      const debug_id = Object.getOwnPropertyDescriptor(registry, stack)?.value;
      if (typeof stack !== 'string' || stack.length > 16384 || typeof debug_id !== 'string') continue;
      for (const line of stack.split('\n').slice(1, 45)) {
        const match = line.match(/(?:\(|at\s+)(.+):(\d+):(\d+)\)?$/);
        const code_file = match && codeFile(match[1]);
        if (!code_file) continue;
        if (retained.has(code_file) && !images.some(image => image.code_file === code_file)) images.push({ code_file, debug_id });
        // The first app frame owns this injected ID; callers in the registry
        // stack belong to other artifacts and must not inherit its ID.
        break;
      }
      if (images.length >= 20) break;
    }
    return sanitizeEvent({ exception: { values }, debug_meta: { images } }, { ...metadata, code: code ?? metadata?.code });
  } catch { return sanitizeEvent({}, metadata); }
}

module.exports = { sanitizeEvent, exceptionEvent, routeTemplate, codeFile, safeCode };
