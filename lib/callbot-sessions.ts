import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { selectedCallbotApp } from './callbot-config';

/** CallBot keeps one folder per call: <logs>/calls/<channel>/<call>/call.log.
 * Cortex reads them directly, so listing calls never has to open CallBot. */
function callLogRoot(): string {
  const { name } = selectedCallbotApp();
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appData, name, 'logs', 'calls');
  }
  return path.join(os.homedir(), 'Library', 'Logs', name, 'calls');
}

export interface CallbotSession {
  id: string;
  title: string;
  startedAt: string;
}

export interface CallbotMessage {
  speaker: 'agent' | 'caller';
  text: string;
  timestamp: string;
}

const MAX_SESSIONS = 200;
const MAX_LOG_BYTES = 2 * 1024 * 1024;
const LINE = /^\[([^\]]+)\]\s*(?:\[telegram-call\]\s*)?(?:Voice agent:\s*)?(Caller|Agent):\s*(.+)$/;
const TARGET = /(?:Started outbound (?:voice|video) call to|Starting outbound (?:WhatsApp )?(?:voice|video) call to|Call voice agent started for) ([^\r\n(.]+)/;

function transcript(log: string): CallbotMessage[] {
  return log.split(/\r?\n/).flatMap((line) => {
    const match = LINE.exec(line);
    if (!match) return [];
    return [{ speaker: match[2] === 'Agent' ? 'agent' as const : 'caller' as const, text: match[3].trim(), timestamp: match[1] }];
  });
}

/** Channel folders and call folders are real directories; links are skipped. */
async function folders(dir: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  } catch {
    return [];
  }
}

async function readCall(root: string, channelDir: string, callDir: string) {
  const file = path.join(root, channelDir, callDir, 'call.log');
  try {
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.size > MAX_LOG_BYTES) return null;
    const log = await fs.readFile(file, 'utf8');
    const messages = transcript(log);
    const first = /^\[([^\]]+)\]/.exec(log)?.[1];
    const session: CallbotSession = {
      id: `${channelDir}/${callDir}`,
      // A call that never dialed has no target line; its folder still names the number.
      title: TARGET.exec(log)?.[1].trim() || /\+\d{6,15}/.exec(callDir)?.[0] || callDir,
      startedAt: first && !Number.isNaN(Date.parse(first)) ? first : stat.mtime.toISOString(),
    };
    return { session, messages };
  } catch {
    return null;
  }
}

async function callIds(root: string) {
  const channels = await folders(root);
  const perChannel = await Promise.all(channels.map(async (channel) => (
    (await folders(path.join(root, channel))).map((call) => ({ channel, call }))
  )));
  return perChannel.flat();
}

export async function listCallbotSessions(root = callLogRoot()): Promise<CallbotSession[]> {
  // Call folder names start with their ISO start time, so the newest sort first.
  const newest = (await callIds(root)).sort((a, b) => b.call.localeCompare(a.call)).slice(0, MAX_SESSIONS);
  const read = await Promise.all(newest.map(({ channel, call }) => readCall(root, channel, call)));
  return read.flatMap((entry) => (entry ? [entry.session] : []))
    .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
}

export async function readCallbotSession(id: string, root = callLogRoot()) {
  // Match the id against the folders that exist instead of joining it to a path.
  const found = (await callIds(root)).find(({ channel, call }) => `${channel}/${call}` === id);
  return found ? readCall(root, found.channel, found.call) : null;
}
