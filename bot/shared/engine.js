const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { ts } = require('./state');
const { isCodexWriterConflict, requestCodexThreadRelease } = require('./codex-release');
const { getSessionId, getSessionProvider, getSessionSlug } = require('./settings');
const { codexIsolationArgs, claudeIsolation, claudeSupports } = require('./isolation');
const { createContactSpace } = require('./contact-space');

function findBin(envName, name) {
  if (process.env[envName]) return process.env[envName];
  const win = process.platform === 'win32';
  try {
    const out = require('child_process').execSync(`${win ? 'where' : 'which'} ${name}`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const lines = out.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    // spawn() cannot run a .cmd shim without a shell, so prefer the real .exe.
    const found = win ? (lines.find((line) => /\.exe$/i.test(line)) || lines[0]) : lines[0];
    if (found) return found;
  } catch { /* not on PATH */ }
  return path.join(require('os').homedir(), '.local', 'bin', name);
}

function cortexAppUrl() {
  return (process.env.CORTEX_APP_URL || `http://127.0.0.1:${process.env.PORT || 3000}`).replace(/\/$/, '');
}

function parseCodexOutput(stdout) {
  const result = { session_id: null, result: '' };
  for (const line of stdout.split('\n')) {
    if (!line.trim()) continue;
    try {
      const entry = JSON.parse(line);
      const payload = entry.payload && typeof entry.payload === 'object' ? entry.payload : entry;
      const type = String(entry.type || payload.type || '');
      const metaId = type === 'session_meta' || type === 'thread.started' ? payload.id : null;
      result.session_id = result.session_id || entry.thread_id || payload.thread_id || payload.session_id || payload.sessionId || metaId || null;
      const text = payload.message || payload.text || payload.content;
      if (typeof text === 'string') result.result = text;
    } catch { /* ignore non-JSON lines */ }
  }
  return result;
}

// Newer Claude CLIs record the system prompt on a conversation's first request
// and replay that record on every resume, ignoring a different --system-prompt.
// Turning the snapshot off makes a persona edit reach existing contacts too.
// Older CLIs reject the unknown flag, so it is only passed when supported.
const snapshotSupport = new Map();
function claudeSupportsSnapshotFlag(claudeBin) {
  if (snapshotSupport.has(claudeBin)) return snapshotSupport.get(claudeBin);
  const supported = claudeSupports(claudeBin, '--system-prompt-snapshot');
  snapshotSupport.set(claudeBin, supported);
  return supported;
}

// The persona is passed on every turn, including resumes, so an edit applies
// to the next reply of every contact rather than only to new ones.
function buildClaudeArgs({ existingSessionId, systemPrompt, message, snapshotFlag, isolationArgs = [] }) {
  return [
    ...(existingSessionId ? ['--resume', existingSessionId] : []),
    '--system-prompt', systemPrompt,
    ...(existingSessionId && snapshotFlag ? ['--system-prompt-snapshot', 'off'] : []),
    ...isolationArgs,
    '-p', message,
    '--output-format', 'json',
  ];
}

// A detached child (Codex) leads its own process group, so the whole group is
// signalled. Claude stays in the worker's group so the sidecar orphan reaper
// still covers it; only the CLI itself is signalled there.
function killEngineProcess(proc, detached, signal) {
  try {
    if (detached && proc.pid) process.kill(-proc.pid, signal);
    else proc.kill(signal);
  } catch {
    try { proc.kill(signal); } catch { /* already gone */ }
  }
}

// The folder a Codex session was started in, from its rollout's first line.
// Cortex files a Codex session under that folder, so resuming it from a
// renamed contact folder would list it under a project whose page cannot
// open; such a turn starts a new session instead. Null when unknown.
const codexSessionCwds = new Map();
function codexSessionCwd(sessionId, codexHome = process.env.CODEX_HOME || path.join(require('os').homedir(), '.codex')) {
  if (codexSessionCwds.has(sessionId)) return codexSessionCwds.get(sessionId);
  let cwd = null;
  const stack = [path.join(codexHome, 'sessions')];
  let visited = 0;
  search: while (stack.length && visited < 5000) {
    const dir = stack.pop();
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      visited += 1;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.isFile() && entry.name.endsWith(`${sessionId}.jsonl`)) {
        try {
          const fd = fs.openSync(full, 'r');
          const buffer = Buffer.alloc(64 * 1024);
          const read = fs.readSync(fd, buffer, 0, buffer.length, 0);
          fs.closeSync(fd);
          const first = JSON.parse(buffer.subarray(0, read).toString('utf8').split('\n')[0]);
          const value = first && first.payload && first.payload.cwd;
          if (typeof value === 'string' && path.isAbsolute(value)) cwd = value;
        } catch { /* unreadable: treat as unknown */ }
        break search;
      }
    }
  }
  codexSessionCwds.set(sessionId, cwd);
  return cwd;
}

function samePath(a, b) {
  const real = (value) => { try { return fs.realpathSync(value); } catch { return path.resolve(value); } };
  return real(a) === real(b);
}

function readReplyFile(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8').trim();
  } catch {
    return '';
  }
}

// Codex has no system-prompt flag, so we drop the persona into an AGENTS.md in
// the run directory — Codex picks it up automatically as instructions. This
// keeps the prompt out of the user message (which would otherwise show up
// verbatim in the conversation bubble). Claude still gets it via
// --system-prompt. Rewritten on every message so persona edits apply without a
// bot restart.
function writeAgentsMd(cwd, systemPrompt) {
  try {
    fs.writeFileSync(path.join(cwd, 'AGENTS.md'), systemPrompt + '\n');
  } catch (err) {
    console.error('⚠️  Could not write AGENTS.md:', err.message);
  }
}

// One auto-reply turn, shared by every messenger sidecar. `cwd` is the
// platform's dedicated run directory, so each platform's CLI transcripts form
// their own project group instead of mixing together or with the interactive
// sessions started from the repo root.
function createEngine({
  root,
  cwd,
  claudeBin,
  codexBin,
  codexTimeoutMs,
  claudeTimeoutMs = codexTimeoutMs,
  sessions,
  logEvent = () => {},
  onContactTurnStart = () => {},
  onContactTurnEnd = () => {},
  hostProvider,
}) {
  // Every engine turn is bounded: a hung CLI would otherwise hold its
  // contact's queue forever and no later message from that person is answered.
  const timeouts = {
    codex: Number(codexTimeoutMs) > 0 ? Number(codexTimeoutMs) : 120000,
    claude: Number(claudeTimeoutMs) > 0 ? Number(claudeTimeoutMs) : 120000,
  };
  // A CLI session has one writer. Two messages from one contact that arrive
  // together would start two `resume` processes on the same thread and one
  // fails with "already has an active writer", so each contact's turns run one
  // after another. Different contacts still run in parallel.
  const contactTails = new Map();
  // Each contact runs in its own folder under the platform's run directory,
  // with an optional persona and reference files of its own.
  const contactSpace = createContactSpace({ cwd });
  // `contact.phone` and `name` name the contact's folder (ar_<platform>_<name>_<phone>);
  // `contact.pending` lists folders made ahead of time to adopt on a first turn.
  function askEngine(contactKey, name, body, settings, provider, contact = {}) {
    const previous = contactTails.get(contactKey) || Promise.resolve();
    const turn = previous.then(async () => {
      onContactTurnStart(contactKey);
      try {
        return await askEngineOnce(contactKey, name, body, settings, provider, contact);
      } finally {
        onContactTurnEnd(contactKey);
      }
    });
    const tail = turn.catch(() => {});
    contactTails.set(contactKey, tail);
    tail.then(() => { if (contactTails.get(contactKey) === tail) contactTails.delete(contactKey); });
    return turn;
  }

  async function askEngineOnce(contactKey, name, body, settings, provider, contactInfo) {
    try {
      return await runEngine(contactKey, name, body, settings, provider, { contactInfo });
    } catch (error) {
      // Claude finds a conversation by its working directory; a session made
      // before contacts had their own folder cannot be resumed from it.
      if (error.claudeSessionMissing) {
        logEvent('session_restarted', { contactId: contactKey, provider, reason: 'contact_folder' });
        return runEngine(contactKey, name, body, settings, provider, { fresh: true, contactInfo });
      }
      if (!error.codexWriterConflict) throw error;
      const released = await requestCodexThreadRelease(error.codexWriterConflict);
      console.log(`[${ts()}]    🔓 Asked Cortex to close the open session for ${name}: ${released ? 'released, retrying' : 'still in use'}`);
      if (!released) throw error;
      return runEngine(contactKey, name, body, settings, provider, { contactInfo });
    }
  }

  function runEngine(contactKey, name, body, settings, provider, { fresh = false, contactInfo = {} } = {}) {
    return new Promise((resolve, reject) => {
      if (hostProvider?.supports(provider)) {
        hostProvider.ask({
          scope: 'contact', key: contactKey, provider, prompt: body, name,
          phone: String(contactInfo.phone || '').replace(/\D/g, ''),
        }).then((result) => resolve(result.reply), reject);
        return;
      }
      if (provider === 'local') {
        askLocalEngine(contactKey, name, body, settings).then(resolve, reject);
        return;
      }
      const existing = sessions.loadSessions()[contactKey];
      const expectedSessionId = getSessionId(existing);
      // Only resume the stored session if it belongs to the provider we're about
      // to use. A session id from the other engine can't be resumed here, so
      // when the active provider differs from the pinned one we start a fresh
      // session instead.
      let existingSessionId = !fresh && getSessionProvider(existing, settings.defaultProvider) === provider
        ? getSessionId(existing)
        : null;
      const isCodex = provider === 'codex';
      const phone = String(contactInfo.phone || '').replace(/\D/g, '');
      const contact = contactSpace.forContact(contactKey, settings.systemPrompt, {
        phone,
        name,
        pending: Array.isArray(contactInfo.pending) ? contactInfo.pending : [],
      });
      if (isCodex && existingSessionId) {
        const startedIn = codexSessionCwd(existingSessionId);
        if (startedIn && !samePath(startedIn, contact.dir)) {
          logEvent('session_restarted', { contactId: contactKey, provider, reason: 'contact_folder_moved' });
          existingSessionId = null;
        }
      }
      if (isCodex) writeAgentsMd(contact.dir, contact.systemPrompt);
      const message = body;
      const outputFile = path.join(root, `.bot-codex-${Date.now()}-${Math.random().toString(36).slice(2)}.txt`);

      // Unless the owner granted full access, a contact's turn is a plain
      // conversation: no tools, MCP or memory (see ./isolation).
      const fullAccess = settings.fullAccess === true;
      const access = { fullAccess, mode: 'chat', readDirs: contact.readDirs, canRead: contact.canRead };
      const claude = isCodex ? null : claudeIsolation({ ...access, supports: (flag) => claudeSupports(claudeBin, flag) });
      if (claude?.degraded) logEvent('isolation_degraded', { contactId: contactKey, provider, reason: 'claude_without_restricted' });
      const codexOptions = [
        '--json',
        ...(isCodex ? codexIsolationArgs({ ...access, codexBin }) : []),
        '--skip-git-repo-check',
        '-o', outputFile,
      ];
      const args = isCodex
        ? existingSessionId
          ? ['exec', ...codexOptions, 'resume', existingSessionId, '-']
          : ['exec', ...codexOptions, '-']
        : buildClaudeArgs({
          existingSessionId,
          systemPrompt: contact.systemPrompt,
          message,
          snapshotFlag: existingSessionId ? claudeSupportsSnapshotFlag(claudeBin) : false,
          isolationArgs: claude.args,
        });
      const label = isCodex ? 'Codex' : 'Claude';
      const timeoutMs = timeouts[provider];

      console.log(`[${ts()}]    🤖 ${label}: ${existingSessionId ? `resuming session ${existingSessionId}` : 'creating new session'} for ${name}${fullAccess ? ' (full access)' : ''}`);

      const proc = spawn(isCodex ? codexBin : claudeBin, args, {
        cwd: contact.dir,
        detached: isCodex,
        windowsHide: true,
        stdio: [isCodex ? 'pipe' : 'ignore', 'pipe', 'pipe'],
        // Provider replacement is owned by the explicit installer/About flow;
        // a background auto-reply must never self-update Claude mid-session.
        env: { ...process.env, ...(isCodex ? {} : { DISABLE_AUTOUPDATER: '1', ...claude.env }) },
      });

      let stdout = '';
      let stderr = '';
      let settled = false;
      const settle = (fn, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        fn(value);
      };
      // The turn ends at the deadline even if a tool the CLI started still
      // holds its output pipes open, which would otherwise delay 'close' and
      // keep this contact's queue blocked.
      const timer = setTimeout(() => {
        logEvent('engine_timeout', { contactId: contactKey, provider, timeoutMs });
        console.error(`[${ts()}]    ⚠️  ${label} failed (timed out after ${timeoutMs} ms):`, stderr.trim() || '(no output)');
        killEngineProcess(proc, isCodex, 'SIGTERM');
        setTimeout(() => killEngineProcess(proc, isCodex, 'SIGKILL'), 2000).unref();
        proc.stdout.destroy();
        proc.stderr.destroy();
        if (isCodex) {
          try { fs.unlinkSync(outputFile); } catch { /* non-fatal */ }
        }
        settle(reject, new Error(`${label} timed out`));
      }, timeoutMs);
      timer.unref();
      proc.stdout.on('data', (d) => { stdout += d; });
      proc.stderr.on('data', (d) => { stderr += d; });
      if (isCodex) proc.stdin.end(message);

      proc.on('close', (code) => {
        if (settled) return;
        if (code !== 0) {
          console.error(`[${ts()}]    ⚠️  ${label} failed (exit ${code}):`, stderr.trim() || '(no output)');
          const error = new Error(`${label} exited with code ${code}`);
          if (isCodex && existingSessionId && isCodexWriterConflict(stderr)) error.codexWriterConflict = existingSessionId;
          if (!isCodex && existingSessionId && /No conversation found/i.test(`${stdout}\n${stderr}`)) error.claudeSessionMissing = true;
          return settle(reject, error);
        }
        try {
          const result = isCodex ? parseCodexOutput(stdout) : JSON.parse(stdout);
          // A failed Claude turn can still exit 0 with `is_error`; its text is
          // a CLI error (sign-in, missing session), never a reply to send.
          if (!isCodex && result.is_error === true) {
            const error = new Error(`Claude returned an error: ${String(result.result || '').slice(0, 200)}`);
            if (existingSessionId && /No conversation found/i.test(String(result.result))) error.claudeSessionMissing = true;
            settle(reject, error);
            return;
          }
          if (result.session_id) {
            sessions.saveSession(
              contactKey,
              { sessionId: result.session_id, name, provider, ...(phone ? { phone } : {}) },
              expectedSessionId,
            );
            console.log(`[${ts()}]    ✅ ${isCodex ? 'Codex' : 'Claude'} replied (session: ${result.session_id})`);
          }
          const fileReply = isCodex ? readReplyFile(outputFile) : '';
          settle(resolve, fileReply || result.result || stdout.trim());
        } catch {
          settle(resolve, stdout.trim());
        } finally {
          if (isCodex) {
            try { fs.unlinkSync(outputFile); } catch { /* non-fatal */ }
          }
        }
      });

      proc.on('error', (e) => {
        if (settled) return;
        console.error(`[${ts()}]    ⚠️  ${label} error:`, e.message);
        settle(reject, e);
      });
    });
  }

  async function askLocalEngine(contactKey, name, body, settings) {
    // A Local turn runs inside Cortex with the owner's memories, tools and
    // permission mode, none of which a contact may reach. The provider
    // resolver already skips Local without full access; this is the backstop.
    if (settings.fullAccess !== true) throw new Error('Local auto-reply needs full access');
    const existing = sessions.loadSessions()[contactKey];
    const existingSessionId = getSessionProvider(existing, settings.defaultProvider) === 'local'
      ? getSessionId(existing)
      : null;
    const existingSlug = existingSessionId ? getSessionSlug(existing) : null;
    const endpoint = existingSessionId && existingSlug
      ? `/api/session/${encodeURIComponent(existingSlug)}/${encodeURIComponent(existingSessionId)}?provider=local`
      : '/api/session/new';
    const result = await postCortexNdjson(endpoint, {
      message: body,
      provider: 'local',
      cwd,
    });
    if (result.sessionId) {
      sessions.saveSession(contactKey, {
        sessionId: result.sessionId,
        slug: result.slug || existingSlug || null,
        name,
        provider: 'local',
      }, getSessionId(existing));
    }
    return result.reply;
  }

  return { askEngine, writeAgentsMd: (prompt) => writeAgentsMd(cwd, prompt), logEvent };
}

async function postCortexNdjson(pathname, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120000);
  try {
    const res = await fetch(`${cortexAppUrl()}${pathname}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-cortex-notification-owner': 'messenger' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await res.text();
    if (!res.ok) {
      let parsed = null;
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
      throw new Error(parsed?.error || text || `Cortex returned HTTP ${res.status}`);
    }

    let reply = '';
    let sessionId = '';
    let slug = '';
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      if (msg.type === 'delta' && typeof msg.text === 'string') reply += msg.text;
      if (msg.type === 'error') throw new Error(msg.error || 'Local turn failed');
      if (msg.type === 'done') {
        if (typeof msg.reply === 'string') reply = msg.reply;
        if (typeof msg.sessionId === 'string') sessionId = msg.sessionId;
        if (typeof msg.slug === 'string') slug = msg.slug;
      }
    }
    if (!reply.trim()) throw new Error('Local turn finished without a reply');
    return { reply, sessionId, slug };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  findBin,
  cortexAppUrl,
  parseCodexOutput,
  readReplyFile,
  buildClaudeArgs,
  writeAgentsMd,
  createEngine,
  postCortexNdjson,
};
