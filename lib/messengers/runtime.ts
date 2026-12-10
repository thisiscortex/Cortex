import fs from 'node:fs';
import path from 'node:path';
import { appPaths } from '../appstore/paths';
import { readAppInstallState } from '../appstore/state';
import { readCortexAppManifest } from '../appstore/manifest';
import { BOT_PID_FILE, TELEGRAM_BOT_PID_FILE, STATE_DIR } from '../paths';
import { reapOrphanedSidecar } from '../sidecar-process';
import { scrubReportingEnvironment } from '../observability/environment';
import { LEGACY_WHATSAPP_ACCOUNT_ID, whatsappAccountPaths } from './whatsapp-accounts';

export const MESSENGER_APPS = {
  'whatsapp-autoreply': { platform: 'whatsapp', entry: 'bot/index.js', pidFile: BOT_PID_FILE },
  'telegram-autoreply': { platform: 'telegram', entry: 'bot/telegram/index.js', pidFile: TELEGRAM_BOT_PID_FILE },
} as const;
export type MessengerAppId = keyof typeof MESSENGER_APPS;
export function isMessengerApp(id: string): id is MessengerAppId { return Object.hasOwn(MESSENGER_APPS, id); }

declare global {
  // eslint-disable-next-line no-var
  var __messengerLifecycle: Set<string> | undefined;
}
export function messengerLifecycleLocks(): Set<string> { return global.__messengerLifecycle ||= new Set(); }

/**
 * WhatsApp auto-reply is free and ships with Core: a checkout runs its own
 * source, a packaged app the support bundle provisioned into the state root.
 */
function bundledWhatsAppScript(): string {
  const root = process.env.NODE_ENV === 'development' ? process.cwd() : STATE_DIR;
  const script = path.join(root, MESSENGER_APPS['whatsapp-autoreply'].entry);
  if (!fs.existsSync(script) || !fs.existsSync(path.join(root, 'node_modules', 'whatsapp-web.js'))) {
    throw new Error('WhatsApp auto-reply files are missing. Update or reinstall Cortex.');
  }
  return script;
}

/** Preserve normal provider CLI homes/environment, but no unrelated Cortex grants. */
function messengerEnvironment(): NodeJS.ProcessEnv {
  const env = scrubReportingEnvironment({ ...process.env });
  for (const key of Object.keys(env)) if (/^CORTEX_/i.test(key) && !['CORTEX_APP_URL', 'CORTEX_PROJECT_DIR'].includes(key)) delete env[key];
  env.CORTEX_PROJECT_DIR = STATE_DIR;
  // Packaged, findNodeBin() is the app binary: without this it boots a second
  // Cortex, which loses the single-instance lock and exits 0 without a word.
  env.ELECTRON_RUN_AS_NODE = '1';
  return env;
}

/** Telegram: disk-only, installed receipt required. */
export function resolveMessengerRuntime(id: MessengerAppId): { script: string; env: NodeJS.ProcessEnv } {
  if (messengerLifecycleLocks().has(id)) throw new Error('The messenger is being installed or removed. Please wait.');
  if (id === 'whatsapp-autoreply') return { script: bundledWhatsAppScript(), env: messengerEnvironment() };
  const current = appPaths(id).current;
  const manifest = readCortexAppManifest(path.join(current, 'cortex-app.json'));
  const receipt = readAppInstallState(id);
  if (receipt.status !== 'installed' || manifest?.id !== id || receipt.version !== manifest.version) {
    throw new Error('Install or repair this messenger from the App Store before connecting.');
  }
  const runtimeRoot = path.join(current, 'runtime');
  const contract = JSON.parse(fs.readFileSync(path.join(runtimeRoot, 'messenger-runtime.json'), 'utf8'));
  const spec = MESSENGER_APPS[id];
  if (contract.schemaVersion !== 1 || contract.platform !== spec.platform || contract.entry !== spec.entry) {
    throw new Error('The messenger package is incompatible. Repair it from the App Store.');
  }
  const script = path.join(runtimeRoot, spec.entry);
  const realCurrent = fs.realpathSync(current);
  const realRoot = fs.realpathSync(runtimeRoot);
  if (!realRoot.startsWith(`${realCurrent}${path.sep}`)) throw new Error('Unsafe messenger runtime directory.');
  if (!fs.statSync(script).isFile() || !fs.realpathSync(script).startsWith(`${realRoot}${path.sep}`)) {
    throw new Error('The messenger entry is missing or unsafe. Repair it from the App Store.');
  }
  return { script, env: messengerEnvironment() };
}

/** Recognize the exact installed or legacy script from our PID receipt, not arbitrary input. */
export function reapMessengerOrphan(id: MessengerAppId, accountId = LEGACY_WHATSAPP_ACCOUNT_ID): boolean {
  const spec = MESSENGER_APPS[id];
  const pidFile = id === 'whatsapp-autoreply' ? whatsappAccountPaths(accountId).pidFile : spec.pidFile;
  let script: unknown;
  try { script = JSON.parse(fs.readFileSync(pidFile, 'utf8')).script; } catch { return false; }
  const trusted = [path.join(STATE_DIR, spec.entry), path.join(process.cwd(), spec.entry), path.join(appPaths(id).current, 'runtime', spec.entry)];
  if (typeof script !== 'string' || !trusted.includes(script)) return false;
  return reapOrphanedSidecar(pidFile, script, `${spec.platform} auto-reply sidecar${id === 'whatsapp-autoreply' ? ` (${accountId})` : ''}`);
}
