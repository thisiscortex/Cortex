const fs = require('fs');
const appLocale = require('./app-locale');
const path = require('path');
const { randomUUID } = require('crypto');
const { consumeSessionNdjson } = require('./cortex-session-turn-client');

const STORE_VERSION = 1;
const MAX_TIMER_MS = 2_147_000_000;
const PROVIDERS = new Set(['claude', 'codex', 'meta', 'local', 'antigravity', 'grok']);
const WEEKDAY_INDEX = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

function readRrule(schedule) {
  const line = String(schedule || '').split(/\r?\n/).find((part) => part.startsWith('RRULE:')) || '';
  const fields = {};
  for (const pair of line.slice(6).split(';')) {
    const index = pair.indexOf('=');
    if (index > 0) fields[pair.slice(0, index).toUpperCase()] = pair.slice(index + 1);
  }
  return fields;
}

function parseUntil(value) {
  const match = String(value || '').match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
  if (!match) return null;
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]), Number(match[6]));
}

function daysInMonth(year, month) {
  return new Date(year, month + 1, 0).getDate();
}

// Return the first local-time occurrence strictly after `afterMs`. The UI only
// emits this bounded RRULE subset; rejecting everything else keeps native
// execution deterministic and avoids pretending to be a complete iCal engine.
function nextOccurrence(schedule, afterMs) {
  const fields = readRrule(schedule);
  const frequency = fields.FREQ;
  const interval = Math.max(1, Number(fields.INTERVAL) || 1);
  const hour = Math.max(0, Math.min(23, Number(fields.BYHOUR) || 0));
  const minute = Math.max(0, Math.min(59, Number(fields.BYMINUTE) || 0));
  const until = parseUntil(fields.UNTIL);
  const after = new Date(afterMs);
  let candidate = null;

  if (frequency === 'MINUTELY') {
    candidate = new Date(afterMs);
    candidate.setSeconds(0, 0);
    candidate.setMinutes(Math.floor(candidate.getMinutes() / interval) * interval + interval);
  } else if (frequency === 'HOURLY') {
    candidate = new Date(afterMs);
    candidate.setMinutes(minute, 0, 0);
    const nextHour = Math.floor(candidate.getHours() / interval) * interval + interval;
    candidate.setHours(nextHour);
  } else if (frequency === 'DAILY') {
    candidate = new Date(after.getFullYear(), after.getMonth(), after.getDate(), hour, minute, 0, 0);
    if (candidate.getTime() <= afterMs) candidate.setDate(candidate.getDate() + 1);
  } else if (frequency === 'WEEKLY') {
    const allowed = new Set(String(fields.BYDAY || 'MO').split(',').map((code) => WEEKDAY_INDEX[code]).filter(Number.isInteger));
    for (let offset = 0; offset <= 14; offset += 1) {
      const day = new Date(after.getFullYear(), after.getMonth(), after.getDate() + offset, hour, minute, 0, 0);
      if (day.getTime() > afterMs && allowed.has(day.getDay())) {
        candidate = day;
        break;
      }
    }
  } else if (frequency === 'MONTHLY') {
    const requestedDay = Math.max(1, Math.min(31, Number(fields.BYMONTHDAY) || 1));
    for (let offset = 0; offset <= 24; offset += 1) {
      const year = after.getFullYear() + Math.floor((after.getMonth() + offset) / 12);
      const month = (after.getMonth() + offset) % 12;
      if (requestedDay > daysInMonth(year, month)) continue;
      const monthly = new Date(year, month, requestedDay, hour, minute, 0, 0);
      if (monthly.getTime() > afterMs) {
        candidate = monthly;
        break;
      }
    }
  } else {
    throw new Error('Unsupported schedule frequency');
  }

  if (!candidate || !Number.isFinite(candidate.getTime())) return null;
  return until !== null && candidate.getTime() > until ? null : candidate.toISOString();
}

function validateText(value, name, maxLength) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw new Error(`${name} is required`);
  if (text.length > maxLength) throw new Error(`${name} is too long`);
  return text;
}

function publicTask(task) {
  return { ...task };
}

function createNativeAutomationController({ ipcMain, Notification, projectDir, getAppUrl }) {
  const storePath = path.join(projectDir, 'native-automations.json');
  let tasks = [];
  let timer = null;
  let started = false;
  let disposed = false;
  let lastOwnWriteMtime = 0;

  function persist() {
    fs.mkdirSync(path.dirname(storePath), { recursive: true });
    const tmp = `${storePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify({ version: STORE_VERSION, tasks }, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(tmp, storePath);
    try { fs.chmodSync(storePath, 0o600); } catch {}
    try { lastOwnWriteMtime = fs.statSync(storePath).mtimeMs; } catch {}
  }

  function load() {
    try {
      const parsed = JSON.parse(fs.readFileSync(storePath, 'utf8'));
      tasks = Array.isArray(parsed?.tasks) ? parsed.tasks.filter((task) => task && typeof task.id === 'string') : [];
    } catch (error) {
      if (error?.code !== 'ENOENT') console.error('[native-automations] Could not read store:', error);
      tasks = [];
    }
    let changed = false;
    for (const task of tasks) {
      if (task.owner !== 'native') {
        task.owner = 'native';
        changed = true;
      }
      if (task.status === 'running') {
        task.status = 'idle';
        task.lastError = 'The previous run was interrupted when Cortex closed.';
        task.updatedAt = new Date().toISOString();
        changed = true;
      }
      if (task.isEnabled && !task.nextRunTime) {
        try {
          task.nextRunTime = nextOccurrence(task.schedule, Date.now());
          if (!task.nextRunTime) task.isEnabled = false;
        } catch (error) {
          task.isEnabled = false;
          task.status = 'idle';
          task.lastError = error?.message || 'Invalid persisted schedule';
        }
        changed = true;
      }
    }
    if (changed) persist();
  }

  function reloadExternal() {
    let diskTasks;
    try {
      const parsed = JSON.parse(fs.readFileSync(storePath, 'utf8'));
      diskTasks = Array.isArray(parsed?.tasks) ? parsed.tasks.filter((task) => task && typeof task.id === 'string') : [];
    } catch (error) {
      if (error?.code !== 'ENOENT') console.error('[native-automations] Could not reload store:', error);
      return;
    }
    const running = new Map(tasks.filter((task) => task.status === 'running').map((task) => [task.id, task]));
    tasks = diskTasks.map((task) => {
      const active = running.get(task.id);
      if (!active) return task;
      const lastAttemptTime = active.lastAttemptTime;
      Object.assign(active, task, { status: 'running', lastAttemptTime });
      return active;
    });
    notifyChanged();
    arm();
  }

  function notifyChanged() {
    // Consumers refresh through list(); this event only tells them when.
    try {
      const windows = require('electron').BrowserWindow?.getAllWindows?.() || [];
      for (const window of windows) window.webContents.send('native-automations:changed');
    } catch {}
  }

  // Scheduled runs have no user present at the renderer; the shared client
  // denies any approval not already covered by Full mode or a remembered
  // session decision.
  function consumeNdjson(response, approvalUrl) {
    return consumeSessionNdjson(response, approvalUrl, { label: 'Scheduled turn' });
  }

  async function runTask(task) {
    if (task.status === 'running' || !task.isEnabled || disposed) return;
    const occurrence = task.nextRunTime || new Date().toISOString();
    let followingOccurrence;
    try {
      followingOccurrence = nextOccurrence(task.schedule, Math.max(Date.now(), Date.parse(occurrence)));
    } catch (error) {
      task.isEnabled = false;
      task.status = 'idle';
      task.nextRunTime = null;
      task.lastError = error?.message || 'Invalid persisted schedule';
      task.updatedAt = new Date().toISOString();
      persist();
      notifyChanged();
      arm();
      return;
    }
    task.status = 'running';
    task.lastAttemptTime = new Date().toISOString();
    task.lastError = null;
    // Advance before dispatch. If Cortex exits after the provider accepts the
    // prompt, startup recovery will not submit this occurrence a second time.
    task.nextRunTime = followingOccurrence;
    if (!task.nextRunTime) task.isEnabled = false;
    task.updatedAt = new Date().toISOString();
    persist();
    notifyChanged();

    try {
      const freshSession = task.freshSession === true;
      const url = freshSession
        ? new URL('/api/session/new', getAppUrl())
        : new URL(`/api/session/${encodeURIComponent(task.slug)}/${encodeURIComponent(task.sessionId)}`, getAppUrl());
      if (!freshSession) url.searchParams.set('provider', task.provider);
      const approvalUrl = freshSession
        ? new URL('/api/session/new/approval', getAppUrl())
        : new URL(`/api/session/${encodeURIComponent(task.slug)}/${encodeURIComponent(task.sessionId)}/approval`, getAppUrl());
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          // A fresh scheduled task owns the model captured when it was saved.
          // The session route uses this marker to avoid replacing that trusted
          // model with a later global picker preference.
          'X-Cortex-Native-Automation': '1',
          ...(task.provider === 'meta' ? { 'X-Cortex-Meta-Model-Api': '1' } : {}),
        },
        body: JSON.stringify({
          message: task.prompt,
          provider: task.provider,
          ...(freshSession && task.cwd ? { cwd: task.cwd } : {}),
          ...(freshSession && task.model ? { model: task.model } : {}),
          ...(freshSession && task.reasoning ? { reasoning: task.reasoning } : {}),
        }),
      });
      const result = await consumeNdjson(response, approvalUrl);
      if (freshSession && result?.sessionId) task.lastSessionId = String(result.sessionId);
      task.lastRunTime = new Date().toISOString();
      task.lastError = null;
      if (task.notificationPolicy !== 'failed_runs_only') {
        try { new Notification({ title: task.title, body: appLocale.t('notifSchedDone') }).show(); } catch {}
      }
    } catch (error) {
      task.lastError = error?.message || 'Scheduled turn failed';
      try { new Notification({ title: appLocale.t('notifSchedFail', { title: task.title }), body: task.lastError }).show(); } catch {}
    } finally {
      task.status = 'idle';
      task.updatedAt = new Date().toISOString();
      persist();
      notifyChanged();
      arm();
    }
  }

  function arm() {
    if (!started || disposed) return;
    if (timer) clearTimeout(timer);
    timer = null;
    const enabled = tasks.filter((task) => task.isEnabled
      && task.nextRunTime
      && Number.isFinite(Date.parse(task.nextRunTime))
      && task.status !== 'running');
    if (!enabled.length) return;
    enabled.sort((a, b) => Date.parse(a.nextRunTime) - Date.parse(b.nextRunTime));
    const first = enabled[0];
    const delay = Math.max(0, Date.parse(first.nextRunTime) - Date.now());
    timer = setTimeout(() => {
      timer = null;
      const now = Date.now();
      const due = tasks.filter((task) => task.isEnabled && task.status !== 'running' && Date.parse(task.nextRunTime) <= now);
      void Promise.allSettled(due.map(runTask)).finally(arm);
    }, Math.min(delay, MAX_TIMER_MS));
    timer.unref?.();
  }

  function findTask(id) {
    const task = tasks.find((candidate) => candidate.id === id);
    if (!task) throw new Error('Scheduled task not found');
    return task;
  }

  function create(input) {
    const provider = validateText(input?.provider, 'Provider', 32);
    if (!PROVIDERS.has(provider)) throw new Error('Unsupported provider');
    const schedule = validateText(input?.schedule, 'Schedule', 2_000);
    const now = new Date().toISOString();
    const task = {
      id: randomUUID(),
      owner: 'native',
      title: validateText(input?.title || 'Scheduled task', 'Title', 200),
      prompt: validateText(input?.prompt, 'Prompt', 50_000),
      provider,
      slug: validateText(input?.slug, 'Project slug', 1_000),
      sessionId: validateText(input?.sessionId, 'Session id', 1_000),
      schedule,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      isEnabled: true,
      status: 'idle',
      nextRunTime: nextOccurrence(schedule, Date.now()),
      lastRunTime: null,
      lastAttemptTime: null,
      lastError: null,
      createdAt: now,
      updatedAt: now,
    };
    if (!task.nextRunTime) throw new Error('Schedule has no future occurrence');
    tasks.push(task);
    persist();
    notifyChanged();
    arm();
    return publicTask(task);
  }

  function update(input) {
    const task = findTask(validateText(input?.id, 'Task id', 200));
    const nextEnabled = typeof input?.isEnabled === 'boolean' ? input.isEnabled : task.isEnabled;
    const nextSchedule = typeof input?.schedule === 'string'
      ? validateText(input.schedule, 'Schedule', 2_000)
      : task.schedule;
    const nextRunTime = nextEnabled ? nextOccurrence(nextSchedule, Date.now()) : null;
    task.isEnabled = nextEnabled && !!nextRunTime;
    task.schedule = nextSchedule;
    if (typeof input?.title === 'string') task.title = validateText(input.title, 'Title', 200);
    if (typeof input?.prompt === 'string') task.prompt = validateText(input.prompt, 'Prompt', 50_000);
    task.nextRunTime = nextRunTime;
    task.updatedAt = new Date().toISOString();
    persist();
    notifyChanged();
    arm();
    return publicTask(task);
  }

  function remove(id) {
    const before = tasks.length;
    tasks = tasks.filter((task) => task.id !== id);
    if (tasks.length === before) throw new Error('Scheduled task not found');
    persist();
    notifyChanged();
    arm();
    return { ok: true };
  }

  function registerIpc() {
    ipcMain.handle('native-automations:list', (_event, filter = {}) => tasks
      .filter((task) => !filter.sessionId || task.sessionId === filter.sessionId)
      .filter((task) => !filter.provider || task.provider === filter.provider)
      .map(publicTask));
    ipcMain.handle('native-automations:create', (_event, input) => create(input));
    ipcMain.handle('native-automations:update', (_event, input) => update(input));
    ipcMain.handle('native-automations:remove', (_event, id) => remove(id));
  }

  return {
    registerIpc,
    start() {
      if (started) return;
      started = true;
      load();
      fs.watchFile(storePath, { interval: 500 }, (current) => {
        if (disposed || !current.mtimeMs || current.mtimeMs === lastOwnWriteMtime) return;
        reloadExternal();
      });
      arm();
    },
    recover() {
      if (!started || disposed) return;
      arm();
    },
    dispose() {
      disposed = true;
      fs.unwatchFile(storePath);
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}

module.exports = { createNativeAutomationController, nextOccurrence, readRrule };
