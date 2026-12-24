import { spawn } from 'child_process';
import { randomUUID } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { CLAUDE_NO_AUTO_UPDATE_ENV, findClaudeBin } from '@/lib/paths';
import { readCliSession, resolveSessionPath, slugToCwd } from '@/lib/sessions';
import { scrubLocalConciergeProviderEnvironment } from '@/lib/local-concierge/mcp';
import { scrubMetaApiSecrets } from '@/lib/meta-model-api/config';
import { releaseHeldClaudeSession } from './claude-held-sessions';

/** A CLI that stores voice records says so when it starts; an older one must not be sent one. */
const CAPABILITY = 'voice_call_talk_line_v1';
const TIMEOUT_MS = 30_000;
// An unfinished turn this old was abandoned, not running.
const ACTIVE_TURN_MS = 10 * 60_000;

const failure = (message: string, status: number) => Object.assign(new Error(message), { status });

function send(binPath: string, cwd: string, sessionId: string, text: string, uuid: string): Promise<void> {
  return new Promise((resolve, reject) => {
    // Nothing is asked of the model: no settings, hooks or MCP servers are needed.
    const child = spawn(binPath, [
      '-p', '--resume', sessionId,
      '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
      '--setting-sources', '', '--strict-mcp-config',
    ], { cwd, env: scrubLocalConciergeProviderEnvironment(scrubMetaApiSecrets({ ...process.env, ...CLAUDE_NO_AUTO_UPDATE_ENV })) as NodeJS.ProcessEnv, stdio: ['pipe', 'pipe', 'pipe'] });
    let buffer = '';
    let stderr = '';
    let refused: Error | null = null;
    const timer = setTimeout(() => { refused = failure('Claude did not take the voice record in time.', 504); child.kill('SIGKILL'); }, TIMEOUT_MS);
    const write = (value: unknown) => child.stdin.write(`${JSON.stringify(value)}\n`);
    child.stdin.on('error', () => {});
    child.stderr.on('data', (chunk) => { stderr = `${stderr}${chunk}`.slice(-2000); });
    child.stdout.on('data', (chunk) => {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        let event: any;
        try { event = JSON.parse(line); } catch { continue; }
        if (event?.type !== 'control_response' || event.response?.request_id !== 'voice-talk') continue;
        if (!event.response.response?.capabilities?.includes(CAPABILITY)) {
          refused = failure('This Claude Code version cannot store a voice record. Update Claude Code.', 501);
          child.kill('SIGKILL');
          return;
        }
        // The CLI's own shape for what was said on a call: kept as a record, starts no turn.
        write({
          type: 'user', uuid, parent_tool_use_id: null,
          isSynthetic: true, shouldQuery: false, text_not_typed: true, origin: { kind: 'voice-call' },
          message: { role: 'user', content: [{ type: 'text', text }] },
        });
        child.stdin.end();
      }
    });
    child.on('error', (error) => { clearTimeout(timer); reject(error); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (refused) reject(refused);
      else if (code !== 0) reject(failure(stderr.trim() || `Claude exited with code ${code}`, 502));
      else resolve();
    });
    write({ type: 'control_request', request_id: 'voice-talk', request: { subtype: 'initialize' } });
  });
}

/** Add what was said elsewhere by voice to a Claude session, without running a turn. */
export async function appendClaudeVoiceTalk({ slug, sessionId, text, binPath }: {
  slug: string;
  sessionId: string;
  text: string;
  binPath?: string;
}): Promise<void> {
  const filePath = resolveSessionPath(slug, sessionId);
  if (!filePath || !fs.existsSync(filePath)) throw failure('Claude session not found.', 404);
  if (readCliSession(filePath).activeTurn && Date.now() - fs.statSync(filePath).mtimeMs < ACTIVE_TURN_MS) {
    throw failure('The chat is still working.', 409);
  }
  const cwd = slugToCwd(path.basename(path.dirname(filePath))) || os.homedir();
  // An idle CLI kept for the next turn would not see the new row.
  await releaseHeldClaudeSession(sessionId, 'voice-talk');
  const uuid = randomUUID();
  await send(binPath || findClaudeBin(), cwd, sessionId, text, uuid);
  if (!fs.readFileSync(filePath, 'utf8').includes(uuid)) throw failure('Claude did not store the voice record.', 502);
}
