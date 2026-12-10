#!/usr/bin/env node
/**
 * Native scheduled-task MCP server.
 *
 * This is deliberately a persistence-only adapter: providers can create and
 * manage tasks, while Electron owns timer recovery and task execution. It is
 * configured per Claude turn, so the provider/cwd/session identity cannot be
 * supplied by model text.
 */
import '../action-log/tap.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const STATE_DIR = process.env.CORTEX_PROJECT_DIR || process.cwd();
const STORE_PATH = path.join(STATE_DIR, 'native-automations.json');
const PROVIDER = requiredEnv('CORTEX_AUTOMATION_PROVIDER');
const CWD = path.resolve(requiredEnv('CORTEX_AUTOMATION_CWD'));
const SLUG = requiredEnv('CORTEX_AUTOMATION_SLUG');
const SESSION_ID = (process.env.CORTEX_AUTOMATION_SESSION_ID || '').trim();
const MODEL = (process.env.CORTEX_AUTOMATION_MODEL || '').trim();
const REASONING = (process.env.CORTEX_AUTOMATION_REASONING || '').trim();

const server = new Server(
  { name: 'cortex-native-automations', version: '1.0.0' },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'list_scheduled_tasks',
      description: 'List native scheduled tasks for this provider and project.',
      inputSchema: { type: 'object', additionalProperties: false, properties: {} },
    },
    {
      name: 'create_scheduled_task',
      description: 'Persist a native recurring scheduled task. Use an RRULE such as RRULE:FREQ=DAILY;BYHOUR=9;BYMINUTE=0. This performs the creation; do not claim success until it returns.',
      inputSchema: {
        type: 'object', additionalProperties: false,
        required: ['name', 'prompt', 'rrule'],
        properties: {
          name: { type: 'string', minLength: 1 },
          prompt: { type: 'string', minLength: 1 },
          rrule: { type: 'string', minLength: 1 },
          status: { type: 'string', enum: ['ACTIVE', 'PAUSED'] },
          model: { type: 'string', minLength: 1 },
          reasoningEffort: { type: 'string', minLength: 1 },
        },
      },
    },
    {
      name: 'update_scheduled_task',
      description: 'Change a native scheduled task owned by this provider and project.',
      inputSchema: {
        type: 'object', additionalProperties: false, required: ['id'],
        properties: {
          id: { type: 'string', minLength: 1 }, name: { type: 'string', minLength: 1 },
          prompt: { type: 'string', minLength: 1 }, rrule: { type: 'string', minLength: 1 },
          status: { type: 'string', enum: ['ACTIVE', 'PAUSED'] }, model: { type: 'string', minLength: 1 },
          reasoningEffort: { type: 'string', minLength: 1 },
        },
      },
    },
    {
      name: 'delete_scheduled_task',
      description: 'Delete a native scheduled task owned by this provider and project.',
      inputSchema: { type: 'object', additionalProperties: false, required: ['id'], properties: { id: { type: 'string', minLength: 1 } } },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  try {
    const args = asObject(request.params.arguments);
    switch (request.params.name) {
      case 'list_scheduled_tasks': return text({ tasks: readStore().tasks.filter(ownsTask).map(publicTask) });
      case 'create_scheduled_task': return text({ task: publicTask(createTask(args)) });
      case 'update_scheduled_task': return text({ task: publicTask(updateTask(args)) });
      case 'delete_scheduled_task': return text(deleteTask(args));
      default: throw new Error(`Unknown tool: ${request.params.name}`);
    }
  } catch (error) {
    return { content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }], isError: true };
  }
});

function createTask(input) {
  const store = readStore();
  const now = new Date().toISOString();
  const name = requiredText(input.name, 'name', 200);
  const schedule = requiredText(input.rrule, 'rrule', 2_000);
  const enabled = input.status !== 'PAUSED';
  const task = {
    id: uniqueId(store.tasks, slugify(name)), owner: 'native', title: name,
    prompt: requiredText(input.prompt, 'prompt', 50_000), provider: PROVIDER, slug: SLUG,
    // A first-turn Claude MCP process cannot know the newly assigned Claude
    // session id yet. Those tasks intentionally run as fresh sessions; later
    // turns in an existing session preserve its identity and can resume it.
    sessionId: SESSION_ID || `new-${crypto.randomUUID()}`,
    freshSession: !SESSION_ID,
    cwd: CWD, model: optionalText(input.model, MODEL, 200),
    reasoning: optionalText(input.reasoningEffort, REASONING, 40), schedule,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, isEnabled: enabled,
    status: 'idle', nextRunTime: enabled ? nextOccurrence(schedule, Date.now()) : null,
    lastRunTime: null, lastAttemptTime: null, lastSessionId: null, lastError: null,
    createdAt: now, updatedAt: now,
  };
  if (enabled && !task.nextRunTime) throw new Error('Schedule has no future occurrence');
  store.tasks.push(task); writeStore(store); return task;
}

function updateTask(input) {
  const store = readStore(); const task = ownedTask(store.tasks, requiredText(input.id, 'id', 200));
  if (typeof input.name === 'string') task.title = requiredText(input.name, 'name', 200);
  if (typeof input.prompt === 'string') task.prompt = requiredText(input.prompt, 'prompt', 50_000);
  if (typeof input.rrule === 'string') task.schedule = requiredText(input.rrule, 'rrule', 2_000);
  if (typeof input.model === 'string') task.model = requiredText(input.model, 'model', 200);
  if (typeof input.reasoningEffort === 'string') task.reasoning = requiredText(input.reasoningEffort, 'reasoningEffort', 40);
  if (input.status === 'ACTIVE' || input.status === 'PAUSED') task.isEnabled = input.status === 'ACTIVE';
  task.nextRunTime = task.isEnabled ? nextOccurrence(task.schedule, Date.now()) : null;
  task.updatedAt = new Date().toISOString(); writeStore(store); return task;
}

function deleteTask(input) {
  const store = readStore(); const id = requiredText(input.id, 'id', 200); ownedTask(store.tasks, id);
  store.tasks = store.tasks.filter((task) => task.id !== id); writeStore(store); return { ok: true, id };
}

function readStore() { try { const parsed = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8')); return { version: 1, tasks: Array.isArray(parsed?.tasks) ? parsed.tasks : [] }; } catch (error) { if (error?.code === 'ENOENT') return { version: 1, tasks: [] }; throw error; } }
function writeStore(store) { fs.mkdirSync(path.dirname(STORE_PATH), { recursive: true }); const temp = `${STORE_PATH}.${process.pid}.${crypto.randomUUID()}.tmp`; fs.writeFileSync(temp, `${JSON.stringify(store, null, 2)}\n`, { mode: 0o600 }); fs.renameSync(temp, STORE_PATH); try { fs.chmodSync(STORE_PATH, 0o600); } catch {} }
function ownsTask(task) { return task?.provider === PROVIDER && task?.cwd === CWD; }
function ownedTask(tasks, id) { const task = tasks.find((candidate) => candidate?.id === id && ownsTask(candidate)); if (!task) throw new Error('Scheduled task not found for this provider and project'); return task; }
function publicTask(task) { return { id: task.id, name: task.title, prompt: task.prompt, rrule: task.schedule, status: task.isEnabled ? 'ACTIVE' : 'PAUSED', provider: task.provider, freshSession: task.freshSession, nextRunTime: task.nextRunTime, lastRunTime: task.lastRunTime, lastError: task.lastError }; }
function text(value) { return { content: [{ type: 'text', text: JSON.stringify(value) }] }; }
function requiredEnv(name) { const value = (process.env[name] || '').trim(); if (!value) throw new Error(`${name} is required`); return value; }
function asObject(value) { if (!value || typeof value !== 'object' || Array.isArray(value)) return {}; return value; }
function requiredText(value, name, maxLength) { const text = typeof value === 'string' ? value.trim() : ''; if (!text) throw new Error(`${name} is required`); if (text.length > maxLength) throw new Error(`${name} is too long`); return text; }
function optionalText(value, fallback, maxLength) { if (typeof value !== 'string' || !value.trim()) return fallback || undefined; return requiredText(value, 'value', maxLength); }
function slugify(value) { return value.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) || 'scheduled-task'; }
function uniqueId(tasks, base) { const ids = new Set(tasks.map((task) => task?.id)); if (!ids.has(base)) return base; for (let i = 2; i < 10_000; i += 1) if (!ids.has(`${base}-${i}`)) return `${base}-${i}`; return `${base}-${crypto.randomUUID().slice(0, 8)}`; }
function nextOccurrence(schedule, afterMs) { const line = schedule.split(/\r?\n/).find((part) => part.startsWith('RRULE:')) || (schedule.startsWith('RRULE:') ? schedule : ''); const fields = {}; for (const pair of line.slice(6).split(';')) { const index = pair.indexOf('='); if (index > 0) fields[pair.slice(0, index).toUpperCase()] = pair.slice(index + 1); } const interval = Math.max(1, Number(fields.INTERVAL) || 1); const hour = Math.max(0, Math.min(23, Number(fields.BYHOUR) || 0)); const minute = Math.max(0, Math.min(59, Number(fields.BYMINUTE) || 0)); const after = new Date(afterMs); let candidate = null; if (fields.FREQ === 'MINUTELY') { candidate = new Date(afterMs); candidate.setSeconds(0, 0); candidate.setMinutes(Math.floor(candidate.getMinutes() / interval) * interval + interval); } else if (fields.FREQ === 'HOURLY') { candidate = new Date(afterMs); candidate.setMinutes(minute, 0, 0); while (candidate.getTime() <= afterMs) candidate.setHours(candidate.getHours() + interval); } else if (fields.FREQ === 'DAILY') { candidate = new Date(after.getFullYear(), after.getMonth(), after.getDate(), hour, minute, 0, 0); if (candidate.getTime() <= afterMs) candidate.setDate(candidate.getDate() + interval); } else if (fields.FREQ === 'WEEKLY') { const weekday = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 }; const allowed = new Set(String(fields.BYDAY || 'MO').split(',').map((code) => weekday[code]).filter(Number.isInteger)); for (let offset = 0; offset <= 14; offset += 1) { const day = new Date(after.getFullYear(), after.getMonth(), after.getDate() + offset, hour, minute, 0, 0); if (day.getTime() > afterMs && allowed.has(day.getDay())) { candidate = day; break; } } } else if (fields.FREQ === 'MONTHLY') { const day = Math.max(1, Math.min(31, Number(fields.BYMONTHDAY) || 1)); for (let offset = 0; offset <= 24; offset += 1) { const date = new Date(after.getFullYear(), after.getMonth() + offset, day, hour, minute, 0, 0); if (date.getDate() === day && date.getTime() > afterMs) { candidate = date; break; } } } else throw new Error('Unsupported schedule frequency'); return candidate && Number.isFinite(candidate.getTime()) ? candidate.toISOString() : null; }

await server.connect(new StdioServerTransport());
