const { io } = require('socket.io-client');
const { spawn, execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
loadDotEnv(path.join(ROOT, '.env'));

// The subscriber ships inside the app's data dir, so that dir IS the shared
// state — a development build must not read the released app's copy.
const SHARED_STATE_DIR = process.env.CORTEX_DATA_DIR
  || path.join(process.env.HOME || ROOT, '.cortex-ai-sessions-w3i');
const LOG_FILE = path.join(ROOT, 'subscriber.log');
const SETTINGS_FILE = path.join(ROOT, 'settings.json');
const PROJECTS_DIR = path.join(process.env.HOME || '', '.claude', 'projects');
const CODEX_SESSIONS_DIR = path.join(process.env.HOME || '', '.codex', 'sessions');
const LOCAL_CODEX_SESSIONS_DIR = path.join(ROOT, '.local-llm', 'codex-home', 'sessions');
const SESSION_ID_RE = /^[A-Za-z0-9_-]{8,128}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function normalizeEmail(raw) {
  const email = String(raw || '').trim().toLowerCase();
  return EMAIL_RE.test(email) ? email : null;
}

function loadDotEnv(filePath) {
  try {
    const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;

      const eq = trimmed.indexOf('=');
      if (eq === -1) continue;

      const key = trimmed.slice(0, eq).trim();
      let value = trimmed.slice(eq + 1).trim();
      if (!key || process.env[key] !== undefined) continue;

      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      process.env[key] = value;
    }
  } catch { /* .env is optional */ }
}

function findBin(envName, name) {
  if (process.env[envName]) return process.env[envName];
  const win = process.platform === 'win32';
  try {
    const out = execSync(`${win ? 'where' : 'which'} ${name}`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const lines = out.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    // spawn() cannot run a .cmd shim without a shell, so prefer the real .exe.
    const found = win ? (lines.find((line) => /\.exe$/i.test(line)) || lines[0]) : lines[0];
    if (found) return found;
  } catch { /* not on PATH */ }
  return path.join(require('os').homedir(), '.local', 'bin', name);
}

const CLAUDE_BIN = findBin('CLAUDE_BIN', 'claude');
const SOCKET_URL = process.env.SOCKET_SERVER_URL || process.env.SOCKET_URL || 'http://localhost:4000';
const queues = new Map();
const PROVIDERS = ['claude', 'codex', 'local'];

const ts = () => new Date().toLocaleTimeString();

function logEvent(event, data = {}) {
  const line = JSON.stringify({ ts: new Date().toISOString(), event, ...data });
  try {
    fs.appendFileSync(LOG_FILE, line + '\n');
  } catch (err) {
    console.error(`[${ts()}] Could not write to subscriber.log:`, err.message);
  }
}

function lockPathForEmail(email) {
  const safeEmail = email.replace(/[^a-z0-9._-]/gi, '_');
  return path.join(SHARED_STATE_DIR, `resume-subscriber-${safeEmail}.pid`);
}

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// Layer 1 of the sidecar orphan protection: the worker is started by the app and
// must not outlive it (a stranded worker keeps the account lock and answers
// webhooks beside the next app run). Stop once the parent that started us is gone.
const PARENT_PID = process.ppid;
function watchParent() {
  // No usable parent (started by init, or an embedding without one): nothing to watch.
  if (!Number.isInteger(PARENT_PID) || PARENT_PID <= 1) return;
  const tick = () => {
    let parentGone = process.ppid !== PARENT_PID;
    if (!parentGone) {
      try { process.kill(PARENT_PID, 0); } catch { parentGone = true; }
    }
    if (parentGone) {
      logEvent('shutdown', { reason: 'parent_exited' });
      process.exit(0);
    }
    setTimeout(tick, 5000).unref();
  };
  setTimeout(tick, 5000).unref();
}

function acquireSingleInstance(email) {
  try {
    fs.mkdirSync(SHARED_STATE_DIR, { recursive: true });
  } catch {
    // If the shared dir cannot be created, continue without the guard.
    return;
  }

  const lockFile = lockPathForEmail(email);
  try {
    const existingPid = Number(fs.readFileSync(lockFile, 'utf8').trim());
    if (existingPid !== process.pid && isProcessAlive(existingPid)) {
      logEvent('startup_failed', { reason: 'subscriber_already_running', pid: existingPid });
      console.error(`[${ts()}] Resume subscriber already running as pid ${existingPid}`);
      process.exit(0);
    }
  } catch {
    // Missing or unreadable lock file is treated as stale.
  }

  try {
    fs.writeFileSync(lockFile, String(process.pid));
  } catch {
    return;
  }

  const release = () => {
    try {
      if (fs.readFileSync(lockFile, 'utf8').trim() === String(process.pid)) {
        fs.unlinkSync(lockFile);
      }
    } catch {
      // Lock cleanup is best effort.
    }
  };

  process.on('exit', release);
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
      release();
      process.exit(0);
    });
  }
}

function loadSettings() {
  try {
    const raw = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
    const legacyResumeEnabled = raw.resumeSubscriberEnabled === true;
    return {
      resumeSubscriberProviders: {
        claude: typeof raw.resumeSubscriberProviders?.claude === 'boolean'
          ? raw.resumeSubscriberProviders.claude
          : legacyResumeEnabled,
        codex: typeof raw.resumeSubscriberProviders?.codex === 'boolean'
          ? raw.resumeSubscriberProviders.codex
          : false,
        local: typeof raw.resumeSubscriberProviders?.local === 'boolean'
          ? raw.resumeSubscriberProviders.local
          : false,
      },
    };
  } catch {
    return { resumeSubscriberProviders: { claude: false, codex: false, local: false } };
  }
}

const USER_EMAIL = normalizeEmail(process.env.RESUME_USER_EMAIL || process.env.CLAUDE_USER_EMAIL);
if (!USER_EMAIL) {
  logEvent('startup_failed', { reason: 'missing_email' });
  console.error(`[${ts()}] Missing or invalid RESUME_USER_EMAIL`);
  process.exit(1);
}
acquireSingleInstance(USER_EMAIL);
watchParent();

function parseTranscriptCwd(filePath) {
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    const buffer = Buffer.alloc(64 * 1024);
    const bytesRead = fs.readSync(fd, buffer, 0, buffer.length, 0);
    const lines = buffer.toString('utf8', 0, bytesRead).split(/\r?\n/).slice(0, 20);

    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const entry = JSON.parse(line);
        if (entry?.cwd && fs.existsSync(entry.cwd)) return entry.cwd;
      } catch { /* ignore malformed transcript lines */ }
    }
  } catch {
    return null;
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch { /* non-fatal */ }
    }
  }
  return null;
}

function dfsPath(slug, pos, current) {
  if (pos === slug.length) return fs.existsSync(current) ? current : null;

  const ch = slug[pos];
  if (ch !== '-') return dfsPath(slug, pos + 1, current + ch);

  if (current !== '/' && fs.existsSync(current)) {
    const withSeparator = dfsPath(slug, pos + 1, current + '/');
    if (withSeparator) return withSeparator;
  }
  return dfsPath(slug, pos + 1, current + '-');
}

function slugToCwd(slug) {
  if (!slug.startsWith('-')) return null;
  return dfsPath(slug, 1, '/');
}

function findSessionCwd(sessionId) {
  if (!SESSION_ID_RE.test(sessionId) || !fs.existsSync(PROJECTS_DIR)) return null;

  const projectSlugs = fs.readdirSync(PROJECTS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);

  for (const slug of projectSlugs) {
    const transcript = path.join(PROJECTS_DIR, slug, `${sessionId}.jsonl`);
    if (!fs.existsSync(transcript)) continue;

    const cwd = parseTranscriptCwd(transcript) || slugToCwd(slug);
    if (cwd) return cwd;
  }

  return null;
}

function findCodexSessionCwd(sessionId, sessionsDir = CODEX_SESSIONS_DIR) {
  if (!SESSION_ID_RE.test(sessionId) || !fs.existsSync(sessionsDir)) return null;
  const files = walk(sessionsDir).filter((filePath) => /(^|[\\/])rollout-.*\.jsonl(\.zst)?$/.test(filePath));

  for (const filePath of files) {
    const header = readCodexHeader(filePath);
    if (!header) continue;
    if (header.sessionId === sessionId && header.cwd && fs.existsSync(header.cwd)) return header.cwd;
  }
  return null;
}

function walk(dir) {
  let out = [];
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out = out.concat(walk(full));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

function readCodexHeader(filePath) {
  let text = '';
  try {
    if (filePath.endsWith('.zst')) {
      text = execSync(`zstd -dc ${JSON.stringify(filePath)} 2>/dev/null | head -n 40`, {
        encoding: 'utf8',
        maxBuffer: 1024 * 1024,
      });
    } else {
      const fd = fs.openSync(filePath, 'r');
      const buffer = Buffer.alloc(64 * 1024);
      const bytesRead = fs.readSync(fd, buffer, 0, buffer.length, 0);
      fs.closeSync(fd);
      text = buffer.toString('utf8', 0, bytesRead);
    }
  } catch {
    return null;
  }

  const header = { sessionId: null, cwd: null };
  for (const line of text.split(/\r?\n/).slice(0, 40)) {
    if (!line.trim()) continue;
    try {
      const entry = JSON.parse(line);
      const payload = entry.payload && typeof entry.payload === 'object' ? entry.payload : entry;
      const type = String(entry.type || payload.type || '');
      const metaId = type === 'session_meta' || type === 'thread.started' ? payload.id : null;
      header.sessionId = header.sessionId || entry.thread_id || payload.thread_id || payload.session_id || payload.sessionId || metaId || null;
      header.cwd = header.cwd || payload.cwd || entry.cwd || null;
    } catch { /* ignore malformed lines */ }
  }
  return header.sessionId ? header : null;
}

function findSessionTarget(sessionId, requestedProvider) {
  if (requestedProvider === 'codex') {
    const cwd = findCodexSessionCwd(sessionId);
    return cwd ? { provider: 'codex', cwd } : null;
  }
  if (requestedProvider === 'local') {
    const cwd = findCodexSessionCwd(sessionId, LOCAL_CODEX_SESSIONS_DIR);
    return cwd ? { provider: 'local', cwd } : null;
  }

  const claudeCwd = findSessionCwd(sessionId);
  if (claudeCwd) return { provider: 'claude', cwd: claudeCwd };

  const codexCwd = findCodexSessionCwd(sessionId);
  if (codexCwd) return { provider: 'codex', cwd: codexCwd };

  return null;
}

function resumeSession(payload) {
  return new Promise((resolve) => {
    const sessionId = payload?.session_id;
    const eventId = payload?.event_id || null;
    const message = typeof payload?.message === 'string' ? payload.message : '';
    const requestedProvider = PROVIDERS.includes(payload?.provider) ? payload.provider : null;

    if (!SESSION_ID_RE.test(sessionId || '')) {
      logEvent('resume_failed', { event_id: eventId, session_id: sessionId || null, reason: 'invalid_session_id' });
      return resolve();
    }

    if (!message.trim()) {
      logEvent('resume_failed', { event_id: eventId, session_id: sessionId, reason: 'missing_message' });
      return resolve();
    }

    const target = findSessionTarget(sessionId, requestedProvider);
    if (!target) {
      logEvent('resume_failed', { event_id: eventId, session_id: sessionId, reason: 'session_cwd_unresolved' });
      return resolve();
    }

    const settings = loadSettings();
    if (settings.resumeSubscriberProviders[target.provider] !== true) {
      logEvent('resume_failed', {
        event_id: eventId,
        session_id: sessionId,
        provider: target.provider,
        reason: 'provider_disabled',
      });
      return resolve();
    }

    // Cortex's app-server owns Codex's paginated threads and warm writers.
    // Use its normal turn path rather than a second `codex exec resume`.
    if (target.provider === 'local' || target.provider === 'codex') {
      logEvent('resume_started', { event_id: eventId, session_id: sessionId, cwd: target.cwd, provider: target.provider });
      postCortexNdjson(`/api/session/${encodeURIComponent(cwdToSlug(target.cwd))}/${encodeURIComponent(sessionId)}?provider=${target.provider}`, {
        message,
        provider: target.provider,
        ...(target.provider === 'codex' ? { permissionMode: 'default' } : {}),
      }).then((result) => {
        logEvent('resume_done', {
          event_id: eventId,
          session_id: sessionId,
          new_session_id: result.sessionId || null,
          provider: target.provider,
          code: 0,
        });
        resolve();
      }).catch((err) => {
        logEvent('resume_failed', {
          event_id: eventId,
          session_id: sessionId,
          reason: `${target.provider}_http_error`,
          provider: target.provider,
          error: err.message,
        });
        resolve();
      });
      return;
    }

    const args = ['--resume', sessionId, '-p', message, '--output-format', 'json'];

    logEvent('resume_started', { event_id: eventId, session_id: sessionId, cwd: target.cwd, provider: target.provider });
    console.log(`[${ts()}] Resuming Claude session ${sessionId}${eventId ? ` for event ${eventId}` : ''}`);

    const proc = spawn(CLAUDE_BIN, args, {
      cwd: target.cwd,
      detached: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      // Cortex Reflex is ordinary Claude work, not an explicit update action.
      env: { ...process.env, DISABLE_AUTOUPDATER: '1' },
    });

    let stdout = '';
    let stderr = '';
    proc.stdout.on('data', (data) => { stdout += data; });
    proc.stderr.on('data', (data) => { stderr += data; });

    proc.on('close', (code) => {
      let result = null;
      if (stdout.trim()) {
        try {
          result = JSON.parse(stdout);
        } catch {
          // Keep raw output out of logs; it can contain user prompt or model output.
        }
      }

      if (code === 0) {
        logEvent('resume_done', {
          event_id: eventId,
          session_id: sessionId,
          new_session_id: result?.session_id || null,
          provider: target.provider,
          code,
        });
      } else {
        logEvent('resume_failed', {
          event_id: eventId,
          session_id: sessionId,
          reason: 'claude_exit',
          provider: target.provider,
          code,
          stderr: stderr.trim().slice(0, 1000),
        });
      }
      resolve();
    });

    proc.on('error', (err) => {
      logEvent('resume_failed', {
        event_id: eventId,
        session_id: sessionId,
        reason: 'spawn_error',
        provider: target.provider,
        error: err.message,
      });
      resolve();
    });
  });
}

async function postCortexNdjson(pathname, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120000);
  try {
    const res = await fetch(`${cortexAppUrl()}${pathname}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-cortex-notification-owner': 'remote-resume' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await res.text();
    if (!res.ok) {
      let parsed = null;
      try { parsed = JSON.parse(text); } catch { parsed = null; }
      throw new Error(parsed?.error || text || `Cortex returned HTTP ${res.status}`);
    }

    const result = { sessionId: null, slug: null, reply: '' };
    let completed = false;
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      if (msg.type === 'error') throw new Error(msg.error || 'Cortex turn failed');
      if (msg.type === 'done') {
        completed = true;
        if (typeof msg.reply === 'string') result.reply = msg.reply;
        if (typeof msg.sessionId === 'string') result.sessionId = msg.sessionId;
        if (typeof msg.slug === 'string') result.slug = msg.slug;
      }
    }
    if (!completed) throw new Error('Cortex stream ended before the turn completed');
    return result;
  } finally {
    clearTimeout(timer);
  }
}

function cortexAppUrl() {
  return (process.env.CORTEX_APP_URL || `http://127.0.0.1:${process.env.PORT || 3000}`).replace(/\/$/, '');
}

function cwdToSlug(cwd) {
  return String(cwd || '').replace(/[^a-zA-Z0-9]/g, '-');
}

function enqueue(sessionId, job) {
  const previous = queues.get(sessionId) || Promise.resolve();
  const next = previous
    .catch(() => {})
    .then(job)
    .finally(() => {
      if (queues.get(sessionId) === next) queues.delete(sessionId);
    });

  queues.set(sessionId, next);
  return next;
}

const socket = io(SOCKET_URL, {
  auth: { token: process.env.SOCKET_SHARED_SECRET, email: USER_EMAIL },
  reconnection: true,
  reconnectionDelay: 1000,
  reconnectionDelayMax: 15000,
});

socket.on('connect', () => {
  console.log(`[${ts()}] Connected to socket server ${SOCKET_URL} (${socket.id})`);
  logEvent('connect', { socket_id: socket.id, url: SOCKET_URL, email: USER_EMAIL });
});

socket.on('disconnect', (reason) => {
  console.log(`[${ts()}] Disconnected from socket server: ${reason}`);
  logEvent('disconnect', { reason });
});

socket.on('connect_error', (err) => {
  console.error(`[${ts()}] Socket connect error:`, err.message);
  logEvent('connect_error', { error: err.message });
});

socket.on('session:resume', (payload) => {
  const sessionId = payload?.session_id;
  if (!SESSION_ID_RE.test(sessionId || '')) {
    logEvent('resume_failed', {
      event_id: payload?.event_id || null,
      session_id: sessionId || null,
      reason: 'invalid_session_id',
    });
    return;
  }

  enqueue(sessionId, () => resumeSession(payload));
});

console.log(`[${ts()}] Claude session subscriber starting; connecting to ${SOCKET_URL}`);
