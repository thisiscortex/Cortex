import fs from 'fs';
import path from 'path';
import { readCortexAppManifest } from '@/lib/appstore/manifest';
import { appPaths } from '@/lib/appstore/paths';
import { ensureManagedService } from '@/lib/appstore/runtime-manager';
import { readAppInstallState } from '@/lib/appstore/state';
import { chatGptWebError } from './errors';
import { CHATGPT_WEB_APP_ID } from './model-slug';

const LOOPBACK_ORIGIN = /^http:\/\/127\.0\.0\.1:\d{2,5}$/;
const MAX_ENDPOINT_BYTES = 4096;

export interface ChatGptWebControlChannel {
  origin: string;
  token: string;
}

export function chatGptWebAppInstalled(): boolean {
  return readAppInstallState(CHATGPT_WEB_APP_ID).status === 'installed';
}

function readEndpoint(): ChatGptWebControlChannel | null {
  const file = path.join(appPaths(CHATGPT_WEB_APP_ID).data, 'control-endpoint.json');
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > MAX_ENDPOINT_BYTES) return null;
    const value = JSON.parse(fs.readFileSync(file, 'utf8')) as { origin?: unknown; token?: unknown };
    if (typeof value.origin !== 'string' || !LOOPBACK_ORIGIN.test(value.origin)) return null;
    if (typeof value.token !== 'string' || value.token.length < 32) return null;
    return { origin: value.origin, token: value.token };
  } catch {
    return null;
  }
}

/**
 * Start (or reuse) the app's managed control service and return its authenticated channel.
 * The service writes a fresh token on every start, so the endpoint is read after it is healthy.
 */
export async function ensureChatGptWebControl(): Promise<ChatGptWebControlChannel> {
  if (!chatGptWebAppInstalled()) throw chatGptWebError('CHATGPT_WEB_APP_NOT_INSTALLED');
  // The installed manifest lives in current/, like every other installed-app reader in core.
  const manifest = readCortexAppManifest(path.join(appPaths(CHATGPT_WEB_APP_ID).current, 'cortex-app.json'));
  const service = manifest?.run.managed?.services.find((entry) => entry.id === 'control');
  if (!manifest || !service) throw chatGptWebError('CHATGPT_WEB_APP_BROKEN', 'control service missing');
  await ensureManagedService(manifest, service);
  const channel = readEndpoint();
  if (!channel) throw chatGptWebError('CHATGPT_WEB_APP_BROKEN', 'control endpoint missing');
  return channel;
}

/** The channel of an already running control service, without starting anything. */
export function runningChatGptWebControl(): ChatGptWebControlChannel | null {
  return chatGptWebAppInstalled() ? readEndpoint() : null;
}

export async function controlRequest<T>(
  channel: ChatGptWebControlChannel,
  route: string,
  options: { method?: 'GET' | 'POST'; body?: unknown; timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<T> {
  const timeout = AbortSignal.timeout(options.timeoutMs ?? 10_000);
  const response = await fetch(`${channel.origin}${route}`, {
    method: options.method ?? 'GET',
    redirect: 'error',
    signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
    headers: {
      authorization: `Bearer ${channel.token}`,
      ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
  const value = await response.json().catch(() => null) as T & { error?: string } | null;
  if (!response.ok) {
    throw Object.assign(new Error(value?.error || `GPT x Codex control request failed (${response.status})`), { status: response.status });
  }
  return value as T;
}
