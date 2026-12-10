import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';

const MAX_JSONL_BUFFER_BYTES = 1024 * 1024;
const MAX_STDERR_BYTES_PER_WORKER = 64 * 1024;
const CRASH_WINDOW_MS = 30_000;
const MAX_CRASHES_PER_WINDOW = 3;
const RESTART_DELAYS_MS = [100, 500, 2_000];

/**
 * Keep provider stdio stable while replacing a first-party MCP worker.
 * The supervisor never replays tool calls; it only replays the MCP handshake.
 */
export function startMcpWorkerSupervisor({ workerPath, workerEnv, label }) {
  if (!workerPath || typeof workerPath !== 'string') throw new Error('MCP worker path is required.');
  if (!workerEnv || typeof workerEnv !== 'object' || Array.isArray(workerEnv)) throw new Error('MCP worker env is required.');
  const safeLabel = String(label || 'first-party').replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 64) || 'first-party';
  const providerPending = new Map();
  const workerPending = new Map();
  const toolReadOnly = new Map();
  const crashTimes = [];
  let worker = null;
  let workerGeneration = 0;
  let restarting = false;
  let closing = false;
  let providerBuffer = '';
  let initializeRequest = null;
  let initializedNotification = null;
  let providerInitialized = false;
  let recoveryInitializeId = null;

  function idKey(id) {
    return `${typeof id}:${String(id)}`;
  }

  function pauseUntilDrain(stream, source) {
    if (source?.pause) source.pause();
    stream.once('drain', () => source?.resume?.());
  }

  function writeProvider(message) {
    if (process.stdout.destroyed) return false;
    const ok = process.stdout.write(`${JSON.stringify(message)}\n`);
    if (!ok) pauseUntilDrain(process.stdout, worker?.stdout);
    return true;
  }

  function writeWorker(message) {
    if (!worker?.stdin || worker.stdin.destroyed) return false;
    const ok = worker.stdin.write(`${JSON.stringify(message)}\n`);
    if (!ok) pauseUntilDrain(worker.stdin, process.stdin);
    return true;
  }

  function requestFacts(message) {
    const toolName = message?.method === 'tools/call' && typeof message?.params?.name === 'string'
      ? message.params.name
      : null;
    return {
      id: message.id,
      method: message.method,
      toolName,
      readOnly: toolName ? toolReadOnly.get(toolName) === true : message.method === 'tools/list' || message.method === 'ping',
    };
  }

  function restartingError(entry, detail = `${safeLabel} MCP worker restarted while the request was running.`) {
    writeProvider({
      jsonrpc: '2.0',
      id: entry.id,
      error: {
        code: -32098,
        message: detail,
        data: {
          code: `${safeLabel}_mcp_restarting`,
          outcome: entry.readOnly ? 'interrupted_read' : 'unknown',
          retryable: entry.readOnly === true,
          workerGeneration,
          ...(entry.toolName ? { tool: entry.toolName } : {}),
        },
      },
    });
  }

  function failInflightRequests() {
    for (const [key, entry] of providerPending) {
      if (!providerInitialized && entry.method === 'initialize' && initializeRequest) continue;
      restartingError(entry);
      providerPending.delete(key);
    }
    workerPending.clear();
  }

  function handleProviderMessage(message) {
    if (!message || typeof message !== 'object' || Array.isArray(message)) return;
    if (message.method === 'initialize' && message.id !== undefined) initializeRequest = message;
    if (message.method === 'notifications/initialized') initializedNotification = message;

    // A response belongs to a request emitted by one exact worker generation.
    if (!message.method && message.id !== undefined) {
      const pending = workerPending.get(idKey(message.id));
      workerPending.delete(idKey(message.id));
      if (!pending || pending.generation !== workerGeneration || restarting) return;
      writeWorker({ ...message, id: pending.workerId });
      return;
    }

    if (restarting) {
      if (message.method === 'ping' && message.id !== undefined) {
        writeProvider({ jsonrpc: '2.0', id: message.id, result: {} });
        return;
      }
      if (message.method && message.id !== undefined) {
        restartingError(requestFacts(message), `${safeLabel} MCP is recovering. Retry reads after recovery; never replay an unknown mutation.`);
      }
      return;
    }

    if (message.id !== undefined && message.method) providerPending.set(idKey(message.id), requestFacts(message));
    if (!writeWorker(message) && message.id !== undefined) {
      const entry = providerPending.get(idKey(message.id)) || requestFacts(message);
      providerPending.delete(idKey(message.id));
      restartingError(entry, `${safeLabel} MCP worker is not ready.`);
    }
  }

  function cacheToolAnnotations(request, message) {
    if (request?.method !== 'tools/list' || !Array.isArray(message?.result?.tools)) return;
    toolReadOnly.clear();
    for (const tool of message.result.tools) {
      if (typeof tool?.name === 'string') toolReadOnly.set(tool.name, tool?.annotations?.readOnlyHint === true);
    }
  }

  function handleWorkerMessage(message, sourceGeneration) {
    if (sourceGeneration !== workerGeneration) return;
    if (!message || typeof message !== 'object' || Array.isArray(message)) return;
    if (recoveryInitializeId !== null && idKey(message.id) === idKey(recoveryInitializeId)) {
      if (message.error) {
        worker?.kill();
        return;
      }
      recoveryInitializeId = null;
      writeWorker(initializedNotification || { jsonrpc: '2.0', method: 'notifications/initialized' });
      restarting = false;
      process.stderr.write(`[${safeLabel}-mcp-supervisor] worker generation ${workerGeneration} recovered.\n`);
      return;
    }
    if (message.method && message.id !== undefined) {
      const providerId = `${safeLabel}-worker-${sourceGeneration}-${randomUUID()}`;
      workerPending.set(idKey(providerId), { generation: sourceGeneration, workerId: message.id });
      writeProvider({ ...message, id: providerId });
      return;
    }
    if (message.id !== undefined && !message.method) {
      const key = idKey(message.id);
      const request = providerPending.get(key);
      providerPending.delete(key);
      cacheToolAnnotations(request, message);
      if (request?.method === 'initialize' && !message.error) {
        providerInitialized = true;
        restarting = false;
      }
    }
    writeProvider(message);
  }

  function malformedWorker(reason, sourceGeneration) {
    if (sourceGeneration !== workerGeneration) return;
    process.stderr.write(`[${safeLabel}-mcp-supervisor] ${reason}; replacing worker.\n`);
    worker?.kill();
  }

  function consumeProviderLines(chunk) {
    providerBuffer += chunk;
    let buffer = providerBuffer;
    if (Buffer.byteLength(buffer, 'utf8') > MAX_JSONL_BUFFER_BYTES && !buffer.includes('\n')) {
      fail('provider JSONL buffer exceeded 1 MiB');
      return;
    }
    while (true) {
      const newline = buffer.indexOf('\n');
      if (newline < 0) break;
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line) continue;
      if (Buffer.byteLength(line, 'utf8') > MAX_JSONL_BUFFER_BYTES) {
        fail('provider JSONL message exceeded 1 MiB');
        return;
      }
      let message;
      try { message = JSON.parse(line); } catch {
        fail('provider sent invalid JSON');
        return;
      }
      handleProviderMessage(message);
    }
    providerBuffer = buffer;
  }

  function recordCrash() {
    const now = Date.now();
    while (crashTimes.length && crashTimes[0] < now - CRASH_WINDOW_MS) crashTimes.shift();
    crashTimes.push(now);
    return crashTimes.length;
  }

  function startWorker(isRestart = false) {
    if (closing) return;
    workerGeneration += 1;
    const generation = workerGeneration;
    let stdoutBuffer = '';
    let stderrBytes = 0;
    let stderrSuppressed = false;
    const launchedWorker = spawn(process.execPath, [workerPath], {
      env: {
        ...workerEnv,
        CORTEX_MCP_SUPERVISED: '1',
        CORTEX_MCP_WORKER_GENERATION: String(workerGeneration),
      },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    worker = launchedWorker;
    let settled = false;
    launchedWorker.stdout.on('data', (chunk) => {
      if (generation !== workerGeneration) return;
      stdoutBuffer += chunk.toString();
      if (Buffer.byteLength(stdoutBuffer, 'utf8') > MAX_JSONL_BUFFER_BYTES && !stdoutBuffer.includes('\n')) {
        malformedWorker('worker JSONL buffer exceeded 1 MiB', generation);
        return;
      }
      while (true) {
        const newline = stdoutBuffer.indexOf('\n');
        if (newline < 0) break;
        const line = stdoutBuffer.slice(0, newline).trim();
        stdoutBuffer = stdoutBuffer.slice(newline + 1);
        if (!line) continue;
        if (Buffer.byteLength(line, 'utf8') > MAX_JSONL_BUFFER_BYTES) {
          malformedWorker('worker JSONL message exceeded 1 MiB', generation);
          return;
        }
        let message;
        try { message = JSON.parse(line); } catch {
          malformedWorker('worker sent invalid JSON', generation);
          return;
        }
        handleWorkerMessage(message, generation);
      }
    });
    launchedWorker.stderr.on('data', (chunk) => {
      if (stderrSuppressed || generation !== workerGeneration) return;
      const bytes = Buffer.from(chunk);
      const remaining = MAX_STDERR_BYTES_PER_WORKER - stderrBytes;
      if (remaining > 0) {
        const safe = bytes.subarray(0, remaining);
        stderrBytes += safe.length;
        if (safe.length) process.stderr.write(`[${safeLabel}-mcp-worker:${generation}] ${safe.toString('utf8')}`);
      }
      if (stderrBytes >= MAX_STDERR_BYTES_PER_WORKER) {
        stderrSuppressed = true;
        process.stderr.write(`[${safeLabel}-mcp-supervisor] further worker stderr suppressed.\n`);
      }
    });
    launchedWorker.stdin.on('error', () => { /* close/error drives replacement */ });
    launchedWorker.on('error', (error) => {
      process.stderr.write(`[${safeLabel}-mcp-supervisor] worker error: ${error.message}\n`);
    });
    launchedWorker.on('close', (code, signal) => {
      if (settled) return;
      settled = true;
      if (worker === launchedWorker) worker = null;
      if (closing) process.exit(0);
      failInflightRequests();
      const crashes = recordCrash();
      process.stderr.write(`[${safeLabel}-mcp-supervisor] worker generation ${generation} exited (${signal || code || 0}); crash ${crashes}/${MAX_CRASHES_PER_WINDOW}.\n`);
      if (crashes > MAX_CRASHES_PER_WINDOW) fail(`worker crash circuit opened after ${crashes} exits in ${CRASH_WINDOW_MS}ms`);
      restarting = true;
      const delay = RESTART_DELAYS_MS[Math.min(crashes - 1, RESTART_DELAYS_MS.length - 1)];
      setTimeout(() => startWorker(true), delay).unref?.();
    });

    if (isRestart && providerInitialized && initializeRequest) {
      recoveryInitializeId = `cortex-supervisor-${randomUUID()}`;
      writeWorker({ ...initializeRequest, id: recoveryInitializeId });
    } else if (isRestart && initializeRequest) {
      writeWorker(initializeRequest);
    } else if (isRestart) {
      restarting = false;
    }
  }

  function fail(detail) {
    process.stderr.write(`[${safeLabel}-mcp-supervisor] ${detail}.\n`);
    for (const entry of providerPending.values()) restartingError(entry, `${safeLabel} MCP recovery failed: ${detail}.`);
    providerPending.clear();
    workerPending.clear();
    closing = true;
    worker?.kill();
    process.exit(1);
  }

  function shutdown(signal = 'SIGTERM') {
    if (closing) return;
    closing = true;
    if (worker) worker.kill(signal);
    else process.exit(0);
    setTimeout(() => process.exit(0), 1_000).unref?.();
  }

  process.stdin.setEncoding('utf8');
  process.stdin.on('data', consumeProviderLines);
  process.stdin.on('end', () => shutdown());
  process.stdin.on('error', () => shutdown());
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  startWorker();
}
