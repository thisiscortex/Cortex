// Import first in a Cortex MCP server: records each tool call with its time,
// duration, outcome and stated reason in the action log (lib/action-log.ts).
// It only observes the stdio JSON-RPC traffic, and records argument names, never
// their values (apart from a `reason`/`why`/`purpose` the caller gave).
import fs from 'node:fs';
import path from 'node:path';

const dir = process.env.CORTEX_ACTION_LOG_DIR;
// Same layout and limits as lib/action-log.ts.
const KEEP_DAYS = 7;
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_LINE = 1024 * 1024;

const dayName = (date) => `actions-${[date.getFullYear(), date.getMonth() + 1, date.getDate()]
  .map((part) => String(part).padStart(2, '0')).join('-')}.jsonl`;

if (dir && path.isAbsolute(dir)) {
  const source = `mcp:${path.basename(path.dirname(process.argv[1] || '')) || 'unknown'}`;
  const sessionKey = Object.keys(process.env).find((key) => /^CORTEX_.*_SESSION_ID$/.test(key) && process.env[key]);
  const pending = new Map();
  const clean = (value) => String(value).replace(/\+?\d[\d ().-]{6,}\d/g, '[number]').slice(0, 200);
  const write = (entry) => {
    try {
      const now = new Date();
      const file = path.join(dir, dayName(now));
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const size = fs.statSync(file, { throwIfNoEntry: false })?.size;
      if (size === undefined) {
        const oldest = dayName(new Date(now.getFullYear(), now.getMonth(), now.getDate() - KEEP_DAYS + 1));
        for (const name of fs.readdirSync(dir)) {
          if (/^actions-\d{4}-\d\d-\d\d\.jsonl/.test(name) && name < oldest) fs.rmSync(path.join(dir, name), { force: true });
        }
      } else if (size > MAX_BYTES) {
        fs.renameSync(file, `${file}.1`);
      }
      fs.appendFileSync(file, `${JSON.stringify({
        at: now.toISOString(), source,
        ...(sessionKey ? { sessionId: process.env[sessionKey] } : {}),
        ...entry,
      })}\n`, { mode: 0o600 });
    } catch { /* Logging must never fail the tool call. */ }
  };

  const reader = (handle) => {
    let buffer = '';
    return (chunk) => {
      buffer += String(chunk);
      let end;
      while ((end = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 1);
        try { handle(JSON.parse(line)); } catch { /* Not a JSON-RPC line. */ }
      }
      if (buffer.length > MAX_LINE) buffer = '';
    };
  };

  const incoming = reader((message) => {
    if (message?.method === 'initialize') {
      write({ action: 'server.start', why: `started for ${clean(message.params?.clientInfo?.name || 'a provider')}` });
    }
    if (message?.method !== 'tools/call' || message.id === undefined) return;
    const args = message.params?.arguments ?? {};
    const reason = args.reason ?? args.why ?? args.purpose;
    const call = {
      tool: String(message.params?.name),
      why: typeof reason === 'string' ? clean(reason) : 'the model called this tool; no reason given',
      args: Object.keys(args),
    };
    pending.set(message.id, { ...call, startedAt: Date.now() });
    write({ action: 'tool.start', ...call });
  });

  const outgoing = reader((message) => {
    const call = pending.get(message?.id);
    if (!call || message.method) return;
    pending.delete(message.id);
    const failure = message.error?.message
      ?? (message.result?.isError ? message.result.content?.[0]?.text ?? 'tool reported an error' : undefined);
    write({
      action: 'tool.end', tool: call.tool, why: call.why, ms: Date.now() - call.startedAt,
      ok: failure === undefined, ...(failure === undefined ? {} : { error: clean(failure) }),
    });
  });

  const emit = process.stdin.emit;
  process.stdin.emit = function tappedEmit(event, ...rest) {
    if (event === 'data') incoming(rest[0]);
    return emit.call(this, event, ...rest);
  };
  const stdoutWrite = process.stdout.write;
  process.stdout.write = function tappedWrite(chunk, ...rest) {
    outgoing(chunk);
    return stdoutWrite.call(this, chunk, ...rest);
  };
}
