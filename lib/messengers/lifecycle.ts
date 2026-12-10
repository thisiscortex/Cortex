import fs from 'node:fs';
import { loadSettings, saveSettings } from '../settings';
import { terminateProcessGroup } from '../sidecar-process';
import { isMessengerApp, messengerLifecycleLocks, MESSENGER_APPS, reapMessengerOrphan, type MessengerAppId } from './runtime';
import { listWhatsAppAccounts, whatsappAccountPaths } from './whatsapp-accounts';

function alive(pid: number, group = false): boolean {
  try { process.kill(group && process.platform !== 'win32' ? -pid : pid, 0); return true; } catch { return false; }
}
const pause = () => new Promise((resolve) => setTimeout(resolve, 100));

/** Fence Start synchronously, drain the client and its owned process group before replacing files. */
export async function withMessengerLifecycle<T>(id: string, uninstall: boolean, operation: () => Promise<T>): Promise<T> {
  if (!isMessengerApp(id)) return operation();
  const locks = messengerLifecycleLocks();
  if (locks.has(id)) throw new Error('A messenger operation is already running.');
  locks.add(id);
  try {
    const { getAllBotStatuses, stopAllBots } = await import('../bot-manager');
    const { getTelegramBotStatus, stopTelegramBot } = await import('../telegram-bot-manager');
    if (id === 'whatsapp-autoreply') {
      const statuses = getAllBotStatuses();
      const pids = statuses.flatMap((status) => status.pid ? [status.pid] : []);
      stopAllBots();
      for (const account of listWhatsAppAccounts()) {
        if (!statuses.find((status) => status.id === account.id)?.running && reapMessengerOrphan(id, account.id)) {
          try {
            const pid = JSON.parse(fs.readFileSync(whatsappAccountPaths(account.id).pidFile, 'utf8')).pid;
            if (Number.isInteger(pid)) pids.push(pid);
          } catch { /* already stopped */ }
        }
      }
      for (const pid of [...new Set(pids)]) {
        const deadline = Date.now() + 8_000;
        while (alive(pid, true) && Date.now() < deadline) await pause();
        if (alive(pid, true)) terminateProcessGroup(pid, 'SIGKILL');
        const killDeadline = Date.now() + 3_000;
        while (alive(pid, true) && Date.now() < killDeadline) await pause();
        if (alive(pid, true)) throw new Error('A WhatsApp process group is still stopping. Retry after it exits.');
      }
      const settleDeadline = Date.now() + 3000;
      while (getAllBotStatuses().some((status) => status.running) && Date.now() < settleDeadline) await pause();
      if (getAllBotStatuses().some((status) => status.running)) throw new Error('WhatsApp has not confirmed process-group cleanup. Please retry.');
      return operation();
    }
    const status = getTelegramBotStatus();
    let pid = status.pid;
    if (status.running) {
      stopTelegramBot();
    } else if (reapMessengerOrphan(id)) {
      try { pid = JSON.parse(fs.readFileSync(MESSENGER_APPS[id].pidFile, 'utf8')).pid; } catch { /* already stopped */ }
    }
    if (pid) {
      const deadline = Date.now() + 8_000;
      while (alive(pid, true) && Date.now() < deadline) await pause();
      if (alive(pid, true)) terminateProcessGroup(pid, 'SIGKILL');
      const killDeadline = Date.now() + 3_000;
      while (alive(pid, true) && Date.now() < killDeadline) await pause();
      if (alive(pid, true)) throw new Error('The messenger process group is still stopping. Retry after it exits.');
    }
    const settled = () => !getTelegramBotStatus().running;
    const settleDeadline = Date.now() + 3000;
    while (!settled() && Date.now() < settleDeadline) await pause();
    if (!settled()) throw new Error('The messenger has not confirmed its process-group cleanup. Please retry.');
    const result = await operation();
    // Removing Accountant must not turn off the free WhatsApp auto-reply.
    if (uninstall) clearMessengerProviders(id);
    return result;
  } finally { locks.delete(id); }
}

export function clearMessengerProviders(id: MessengerAppId): void {
  const settings = loadSettings();
  // Each messenger clears its own provider map, never the other one's.
  const disabled = { ...(id === 'whatsapp-autoreply' ? settings.autoReplyProviders : settings.telegramAutoReplyProviders) };
  for (const key of Object.keys(disabled)) disabled[key as keyof typeof disabled] = false;
  saveSettings(id === 'whatsapp-autoreply'
    ? { ...settings, autoReplyProviders: disabled, autoReplyEnabled: false }
    : { ...settings, telegramAutoReplyProviders: disabled });
}
