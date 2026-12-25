'use strict';

const fs = require('fs');
const { templateContext } = require('./template');
const path = require('path');
const { spawn } = require('child_process');
const { randomUUID } = require('node:crypto');
const { contactKey, sendSessionUpdate } = require('../shared/settings');
const { isCodexWriterConflict, requestCodexThreadRelease } = require('../shared/codex-release');
const { codexIsolationArgs, claudeIsolation, claudeSupports } = require('../shared/isolation');

const COMPANY_PROVIDERS = ['claude', 'codex', 'grok', 'antigravity', 'meta'];

function createCompanyEngine({
  root,
  sessionsFile,
  claudeBin,
  codexBin,
  codexTimeoutMs = 120000,
  accountId = 'legacy-default',
  logEvent = () => {},
  hostProvider,
}) {
  const activeGroups = new Map();
  function notifyTurn(type, key) {
    if (process.connected) process.send?.({ type, accountId, key }, () => {});
  }

  function registerTurn(key) {
    if (!process.connected || typeof process.send !== 'function') return Promise.resolve();
    return new Promise((resolve, reject) => {
      const requestId = randomUUID();
      const finish = (error) => {
        clearTimeout(timer);
        process.removeListener('message', onMessage);
        if (error) reject(error);
        else resolve();
      };
      const onMessage = (message) => {
        if (message?.type === 'contact-turn-registered' && message.requestId === requestId) finish();
      };
      const timer = setTimeout(() => finish(new Error('Cortex did not register this Accountant turn.')), 5000);
      process.on('message', onMessage);
      process.send({ type: 'contact-turn-started', accountId, key, requestId }, (error) => {
        if (error) finish(error);
      });
    });
  }

  async function withCompanyTurn(company, run) {
    const key = contactKey('whatsapp', company.groupId, accountId);
    const group = activeGroups.get(key) ?? { count: 0, registered: registerTurn(key) };
    group.count += 1;
    activeGroups.set(key, group);
    try {
      await group.registered;
      return await run();
    } finally {
      group.count -= 1;
      if (group.count === 0) {
        activeGroups.delete(key);
        notifyTurn('contact-turn-ended', key);
      }
    }
  }

  function askCompanyEngine(company, body, settings = {}) {
    return withCompanyTurn(company, async () => {
      try {
        return await runCompanyEngine(company, body, settings);
      } catch (error) {
        if (!error.codexWriterConflict) throw error;
        const released = await requestCodexThreadRelease(error.codexWriterConflict);
        logEvent('codex_session_release', { company_slug: company.slug, groupId: company.groupId, released });
        if (!released) throw error;
        return runCompanyEngine(company, body, settings);
      }
    });
  }

  function runCompanyEngine(company, body, settings) {
    const context = templateContext(company);
    if (context) body = context + '\n\n' + body;
    return new Promise((resolve, reject) => {
      const sessions = loadSessions(sessionsFile);
      const sessionKey = contactKey('whatsapp', company.groupId, accountId);
      const existing = sessions[sessionKey];
      const provider = resolveCompanyProvider(existing, settings, company);
      if (hostProvider?.supports(provider)) {
        hostProvider.ask({
          scope: 'company', key: sessionKey, provider, prompt: body, name: company.companyName,
        }).then(resolve, reject);
        return;
      }
      const existingSessionId = getSessionProvider(existing) === provider ? getSessionId(existing) : null;
      const isCodex = provider === 'codex';
      const outputFile = path.join(root, `.bot-accountant-codex-${Date.now()}-${Math.random().toString(36).slice(2)}.txt`);

      // Each group's turn is confined to its own company directory: it can
      // read receipts and edit its ledger there, and nothing else — not
      // another group's files, not the owner's (see ../shared/isolation).
      // Legacy messenger full-access settings are ignored: anyone in a linked
      // group is still untrusted, so the company workspace boundary is always on.
      const fullAccess = false;
      let args;
      let env = {};
      if (isCodex) {
        if (process.platform === 'win32') {
          const error = new Error('Codex Accountant is unavailable on Windows because filesystem read isolation is not supported. Use Claude for this company.');
          logEvent('company_engine_failed', { company_slug: company.slug, groupId: company.groupId, provider, error: error.message });
          reject(error);
          return;
        }
        const codexOptions = [
          '--json',
          ...codexIsolationArgs({ fullAccess, mode: 'workspace', codexBin }),
          '--skip-git-repo-check',
          '-o', outputFile,
        ];
        args = existingSessionId
          ? ['exec', ...codexOptions, 'resume', existingSessionId, '-']
          : ['exec', ...codexOptions, '-'];
      } else {
        const isolation = claudeIsolation({
          fullAccess,
          mode: 'workspace',
          supports: (flag) => claudeSupports(claudeBin, flag),
        });
        if (isolation.degraded) {
          logEvent('isolation_degraded', { company_slug: company.slug, provider, reason: 'claude_without_restricted' });
          const error = new Error('Claude Accountant requires a Claude CLI with restricted mode. Update Claude and retry.');
          reject(error);
          return;
        }
        env = isolation.env;
        args = [
          ...(existingSessionId ? ['--resume', existingSessionId] : []),
          '--system-prompt', readSystemPrompt(company),
          ...isolation.args,
          '-p', body,
          '--output-format', 'json',
        ];
      }

      const proc = spawn(isCodex ? codexBin : claudeBin, args, {
        cwd: company.workdir,
        detached: isCodex,
        windowsHide: true,
        stdio: [isCodex ? 'pipe' : 'ignore', 'pipe', 'pipe'],
        env: { ...process.env, ...(isCodex ? {} : { DISABLE_AUTOUPDATER: '1', ...env }) },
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
      const timer = setTimeout(() => {
        logEvent('company_engine_timeout', {
          company_slug: company.slug,
          groupId: company.groupId,
          provider,
          timeoutMs: codexTimeoutMs,
        });
        try {
          if (isCodex && proc.pid) process.kill(-proc.pid, 'SIGTERM');
          else proc.kill('SIGTERM');
        } catch {
          proc.kill('SIGTERM');
        }
        setTimeout(() => {
          try {
            if (isCodex && proc.pid) process.kill(-proc.pid, 'SIGKILL');
            else proc.kill('SIGKILL');
          } catch {
            proc.kill('SIGKILL');
          }
        }, 2000).unref();
        cleanupCodexOutput(isCodex, outputFile);
        settle(reject, new Error(`${isCodex ? 'Codex' : 'Claude'} timed out`));
      }, codexTimeoutMs);

      timer.unref();
      proc.stdout.on('data', (data) => { stdout += data; });
      proc.stderr.on('data', (data) => { stderr += data; });
      if (isCodex) proc.stdin.end(body);

      proc.on('close', (code) => {
        if (settled) return;
        if (code !== 0) {
          const message = `${isCodex ? 'Codex' : 'Claude'} exited with code ${code}`;
          logEvent('company_engine_failed', {
            company_slug: company.slug,
            groupId: company.groupId,
            provider,
            // Claude's --output-format json reports failures on stdout, not stderr.
            error: (stderr.trim() || stdout.trim() || message).slice(-1000),
          });
          cleanupCodexOutput(isCodex, outputFile);
          const error = new Error(message);
          if (isCodex && existingSessionId && isCodexWriterConflict(stderr)) error.codexWriterConflict = existingSessionId;
          settle(reject, error);
          return;
        }

        try {
          const result = isCodex ? parseCodexOutput(stdout) : JSON.parse(stdout);
          if (result.session_id) {
            // The host compares against the stored session (compare-and-swap);
            // without it any group that already has a session, e.g. after a
            // provider switch, is rejected and every turn starts fresh.
            sendSessionUpdate(sessionKey, {
              sessionId: result.session_id,
              name: company.companyName,
              provider,
              companySlug: company.slug,
            }, getSessionId(existing) ?? null);
          }
          const fileReply = isCodex ? readReplyFile(outputFile) : '';
          settle(resolve, fileReply || result.result || stdout.trim());
        } catch {
          settle(resolve, stdout.trim());
        } finally {
          cleanupCodexOutput(isCodex, outputFile);
        }
      });

      proc.on('error', (err) => {
        if (settled) return;
        cleanupCodexOutput(isCodex, outputFile);
        logEvent('company_engine_failed', {
          company_slug: company.slug,
          groupId: company.groupId,
          provider,
          error: err.message,
        });
        settle(reject, err);
      });
    });
  }

  return { askCompanyEngine, withCompanyTurn };
}

function resolveCompanyProvider(existing, settings = {}, company = {}) {
  // A provider chosen for the company wins; switching it starts a fresh
  // conversation because the stored session belongs to the other CLI.
  if (COMPANY_PROVIDERS.includes(company.provider)) return company.provider;
  if (company.provider) throw new Error(`${company.provider} Accountant is not enabled until its messenger isolation adapter passes verification.`);
  const pinned = getSessionProvider(existing);
  if (COMPANY_PROVIDERS.includes(pinned)) return pinned;
  if (COMPANY_PROVIDERS.includes(settings.defaultProvider)) return settings.defaultProvider;
  const enabled = COMPANY_PROVIDERS.find((provider) => settings.autoReplyProviders?.[provider]);
  return enabled || 'claude';
}

function readSystemPrompt(company) {
  try {
    return fs.readFileSync(company.agentsPath, 'utf8');
  } catch {
    return `You are the accountant agent for ${company.companyName}. Reply with NO_REPLY when no accounting response is needed.`;
  }
}

function loadSessions(sessionsFile) {
  try {
    return JSON.parse(fs.readFileSync(sessionsFile, 'utf8'));
  } catch {
    return {};
  }
}


function getSessionId(entry) {
  if (!entry) return null;
  return typeof entry === 'string' ? entry : entry.sessionId;
}

function getSessionProvider(entry) {
  if (!entry || typeof entry === 'string') return null;
  return entry.provider;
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
    } catch {
      // Ignore non-JSON lines.
    }
  }
  return result;
}

function readReplyFile(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8').trim();
  } catch {
    return '';
  }
}

function cleanupCodexOutput(isCodex, outputFile) {
  if (!isCodex) return;
  try {
    fs.unlinkSync(outputFile);
  } catch {
    // Non-fatal.
  }
}

module.exports = {
  createCompanyEngine,
  resolveCompanyProvider,
};
