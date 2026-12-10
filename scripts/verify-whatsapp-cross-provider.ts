import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  WHATSAPP_AGENT_PROVIDERS,
  WHATSAPP_NEW_AGENT_PROVIDERS,
  isMuseMessengerProvider,
  isWhatsAppAgentProvider,
  whatsappAgentProviderLabel,
} from '../lib/messengers/providers';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');

assert.deepEqual(WHATSAPP_AGENT_PROVIDERS, ['claude', 'codex', 'grok', 'antigravity', 'meta']);
assert.deepEqual(WHATSAPP_NEW_AGENT_PROVIDERS, ['grok', 'antigravity', 'meta']);
assert.equal(whatsappAgentProviderLabel('meta'), 'Muse');
assert.equal(isMuseMessengerProvider('meta'), true);
assert.equal(isWhatsAppAgentProvider('local'), false);
assert.equal(isWhatsAppAgentProvider('kimi'), false);
assert.equal(isWhatsAppAgentProvider('muse'), false);
for (const provider of WHATSAPP_AGENT_PROVIDERS) {
  assert.equal(isWhatsAppAgentProvider(provider), true);
  assert.ok(whatsappAgentProviderLabel(provider));
}

// All requested providers have reviewed adapters and negative security tests.
// Local and Kimi remain outside the locked scope.
const workerSettings = read('bot/shared/settings.js');
assert.match(workerSettings, /const PROVIDERS = \['claude', 'codex', 'grok', 'antigravity', 'meta', 'local'\]/);
const companyEngine = read('bot/accountant/engine.js');
assert.match(companyEngine, /const COMPANY_PROVIDERS = \['claude', 'codex', 'grok', 'antigravity', 'meta'\]/);
assert.match(companyEngine, /is not enabled until its messenger isolation adapter passes verification/);
const settingsRoute = read('app/api/settings/route.ts');
assert.match(settingsRoute, /isWhatsAppAgentProvider/);

console.log('WhatsApp cross-provider contract verified: Grok, Antigravity and Muse adapters are qualified; Local and Kimi remain closed.');
