import fs from 'node:fs';
import path from 'node:path';
import { getEngine } from '@/lib/engines';
import { readOpenbotEnv } from '@/lib/openbot-config';
import { OPENBOT_DATA_DIR, OPENBOT_DIR } from '@/lib/paths';
import type { OpenbotAgUiDiagnostic, OpenbotAgUiHandlerDependencies } from './handler';

const DIAGNOSTIC_FILE = path.join(OPENBOT_DATA_DIR, 'agui-runs.jsonl');
const MAX_DIAGNOSTIC_LINES = 200;
const MAX_DIAGNOSTIC_BYTES = 512 * 1024;

function agentCwd(): string {
  const cwd = path.join(OPENBOT_DIR, 'agui');
  fs.mkdirSync(cwd, { recursive: true, mode: 0o700 });
  return cwd;
}

function noteRun(entry: OpenbotAgUiDiagnostic): void {
  try {
    fs.mkdirSync(OPENBOT_DATA_DIR, { recursive: true, mode: 0o700 });
    const line = `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`;
    const existingBytes = fs.existsSync(DIAGNOSTIC_FILE) ? fs.statSync(DIAGNOSTIC_FILE).size : 0;
    if (existingBytes > MAX_DIAGNOSTIC_BYTES) {
      fs.writeFileSync(DIAGNOSTIC_FILE, line, { mode: 0o600 });
    } else {
      fs.appendFileSync(DIAGNOSTIC_FILE, line, { mode: 0o600 });
      const lines = fs.readFileSync(DIAGNOSTIC_FILE, 'utf8').split('\n').filter(Boolean);
      if (lines.length > MAX_DIAGNOSTIC_LINES) {
        fs.writeFileSync(DIAGNOSTIC_FILE, `${lines.slice(-MAX_DIAGNOSTIC_LINES).join('\n')}\n`, { mode: 0o600 });
      }
    }
    try { fs.chmodSync(DIAGNOSTIC_FILE, 0o600); } catch { /* best effort on Windows */ }
  } catch {
    // Diagnostics are bounded, private, and never allowed to fail a run.
  }
}

export const openbotAgUiRuntime: OpenbotAgUiHandlerDependencies = {
  getExpectedToken: () => readOpenbotEnv().MANAGED_AGENT_TOKEN,
  getAgentCwd: agentCwd,
  runTurn: (input) => getEngine().runTurn(input),
  noteRun,
};
