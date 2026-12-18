'use strict';
// Newline-delimited JSON-RPC 2.0 client over a child process's stdio, the
// transport `deskdive mcp` speaks. One instance owns one child.

const MAX_LINE_BYTES = 32 * 1024 * 1024; // a full-desktop PNG arrives base64 on one line
const STDERR_TAIL_BYTES = 8 * 1024;

class DeskDiveRpcError extends Error {
  constructor(message, code, data) {
    super(message);
    this.name = 'DeskDiveRpcError';
    this.code = code;
    this.data = data;
  }
}

function createStdioRpc(child, { maxLineBytes = MAX_LINE_BYTES } = {}) {
  const pending = new Map();
  const exitListeners = new Set();
  let nextId = 1;
  let buffer = '';
  let stderrTail = '';
  let exited = false;
  let exitInfo = null;

  function failAll(error) {
    for (const entry of pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(error);
    }
    pending.clear();
  }

  function handleLine(line) {
    if (!line.trim()) return;
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (message.id === undefined || message.id === null) return; // notifications are ignored
    const entry = pending.get(message.id);
    if (!entry) return;
    pending.delete(message.id);
    clearTimeout(entry.timer);
    if (message.error) {
      entry.reject(new DeskDiveRpcError(String(message.error.message || 'rpc error'), message.error.code, message.error.data));
    } else {
      entry.resolve(message.result);
    }
  }

  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    let index;
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + 1);
      handleLine(line);
    }
    if (buffer.length > maxLineBytes) {
      buffer = '';
      failAll(new DeskDiveRpcError('DeskDive sent an oversized message.', 'rpc_message_too_large'));
      try { child.kill('SIGKILL'); } catch { /* already gone */ }
    }
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => { stderrTail = (stderrTail + chunk).slice(-STDERR_TAIL_BYTES); });
  child.stdin.on('error', () => { /* surfaced through the exit path */ });
  child.once('error', (error) => {
    if (exited) return;
    exited = true;
    exitInfo = { code: null, signal: null, error: error.message };
    failAll(new DeskDiveRpcError('DeskDive could not be started.', 'deskdive_spawn_failed'));
    for (const listener of exitListeners) listener(exitInfo);
  });
  child.once('exit', (code, signal) => {
    if (exited) return;
    exited = true;
    exitInfo = { code, signal };
    failAll(new DeskDiveRpcError('DeskDive exited.', 'deskdive_exited', { code, signal }));
    for (const listener of exitListeners) listener(exitInfo);
  });

  return {
    alive: () => !exited,
    exitInfo: () => exitInfo,
    stderrTail: () => stderrTail,
    onExit(listener) { exitListeners.add(listener); if (exited) listener(exitInfo); },
    request(method, params, timeoutMs = 30_000) {
      if (exited) return Promise.reject(new DeskDiveRpcError('DeskDive is not running.', 'deskdive_exited'));
      const id = nextId++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new DeskDiveRpcError(`DeskDive did not answer ${method} in time.`, 'deskdive_call_timeout'));
        }, timeoutMs);
        timer.unref?.();
        pending.set(id, { resolve, reject, timer });
        try {
          child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
        } catch (error) {
          pending.delete(id);
          clearTimeout(timer);
          reject(new DeskDiveRpcError(error.message || 'write failed', 'deskdive_write_failed'));
        }
      });
    },
    notify(method, params) {
      if (exited) return;
      try { child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`); } catch { /* exit path reports it */ }
    },
    kill() {
      try { child.stdin.end(); } catch { /* ignore */ }
      try { child.kill('SIGTERM'); } catch { /* ignore */ }
      const force = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* ignore */ } }, 2000);
      force.unref?.();
      child.once('exit', () => clearTimeout(force));
    },
  };
}

module.exports = { createStdioRpc, DeskDiveRpcError };
