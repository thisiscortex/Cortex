import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import { randomUUID } from 'crypto';
import { pickFastClaudeModel, pickFastCodexModel } from './fast-models';
import { localChatCompletionsUrl, localRequestHeaders, pickLocalChatModel } from './local-llm';
import { scrubLocalConciergeProviderEnvironment } from './local-concierge/mcp';
import { CLAUDE_NO_AUTO_UPDATE_ENV, findClaudeBin, findCodexBin, GOAL_EVAL_DIR } from './paths';
import { ensureClaudeLoginFresh } from './claude-login-refresh';
import { withClaudeProviderAuthSettings } from './provider-auth';
import { activeProviderApiKey } from './provider-auth';
import { runAppServerTurn } from './engines/codex-app-server';
import { loadSettings } from './settings';
import type { EngineKind } from './engines/types';

// The evaluator judges a /goal condition from a text summary only — it never
// runs commands or reads files itself (matching the docs for both Claude Code
// and Codex). It runs in its own working directory (GOAL_EVAL_DIR), away from
// the target session's cwd, so no project CLAUDE.md/AGENTS.md can bias its
// verdict — and so its throwaway sessions can be filtered out of the sidebar.
const EVAL_CWD = GOAL_EVAL_DIR;
const EVAL_TIMEOUT_MS = 30_000;

export interface GoalEvaluation {
  met: boolean;
  reason: string;
}

const EVALUATOR_SYSTEM_PROMPT = [
  'You are a completion-condition evaluator for an autonomous coding agent.',
  'You will be given a condition and a summary of what the agent has reported doing so far.',
  'Judge only from the given text — you cannot run commands or read files yourself.',
  'Reply with nothing but a single compact JSON object: {"met": boolean, "reason": string}.',
  'The reason must be one short sentence explaining why the condition is or is not met.',
].join(' ');

export async function evaluateGoalCondition(params: {
  providerKind: EngineKind;
  condition: string;
  transcriptExcerpt: string[];
  latestReply: string;
}): Promise<GoalEvaluation> {
  const { providerKind, condition, transcriptExcerpt, latestReply } = params;
  const prompt = [
    `Condition: ${condition}`,
    '',
    'What the agent has reported so far, oldest first:',
    ...transcriptExcerpt.map((entry, i) => `Turn ${i + 1}: ${entry}`),
    '',
    `Most recent turn: ${latestReply}`,
  ].join('\n');

  try {
    fs.mkdirSync(EVAL_CWD, { recursive: true });
  } catch {
    // fall through; the spawn below will surface a usable error if this matters
  }

  try {
    if (providerKind === 'codex') return await evaluateWithCodex(prompt);
    if (providerKind === 'local') return await evaluateWithLocal(prompt);
    return await evaluateWithClaude(prompt);
  } catch (e: any) {
    // A broken evaluator must not silently mark the goal achieved — fail open
    // into "keep working" so a transient CLI error can't end the loop early.
    return { met: false, reason: `Evaluator error (continuing): ${e?.message || 'unknown error'}` };
  }
}

async function evaluateWithLocal(prompt: string): Promise<GoalEvaluation> {
  const settings = loadSettings();
  const local = settings.localLlm;
  const model = pickLocalChatModel(local.cachedModels, settings.agentModelByProvider.local);
  if (!local.baseUrl || !model) throw new Error('Local LLM evaluator is not configured');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), EVAL_TIMEOUT_MS);
  try {
    const res = await fetch(localChatCompletionsUrl(local.baseUrl), {
      method: 'POST',
      headers: localRequestHeaders(local.apiKey, true),
      body: JSON.stringify({
        model,
        stream: false,
        messages: [
          { role: 'system', content: EVALUATOR_SYSTEM_PROMPT },
          { role: 'user', content: prompt },
        ],
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`local evaluator HTTP ${res.status}${detail ? `: ${detail.slice(0, 200)}` : ''}`);
    }
    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content;
    return parseEvaluationText(typeof text === 'string' ? text : JSON.stringify(data));
  } finally {
    clearTimeout(timer);
  }
}

async function evaluateWithClaude(prompt: string): Promise<GoalEvaluation> {
  const model = await pickFastClaudeModel();
  // This CLI is SIGKILLed on timeout; it must not be the one renewing the login.
  await ensureClaudeLoginFresh();
  return new Promise((resolve, reject) => {
    const args = [
      '-p',
      '--model', model,
      '--system-prompt', EVALUATOR_SYSTEM_PROMPT,
      '--output-format', 'json',
      '--dangerously-skip-permissions',
      '--settings', withClaudeProviderAuthSettings(),
      '--',
      prompt,
    ];
    const proc = spawn(findClaudeBin(), args, {
      cwd: EVAL_CWD,
      env: scrubLocalConciergeProviderEnvironment({ ...process.env, ...CLAUDE_NO_AUTO_UPDATE_ENV }),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => proc.kill('SIGKILL'), EVAL_TIMEOUT_MS);
    timer.unref();
    proc.stdout.on('data', (d) => { stdout += d; });
    proc.stderr.on('data', (d) => { stderr += d; });
    proc.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error(stderr.trim() || `claude exited with code ${code}`));
      try {
        const parsed = JSON.parse(stdout);
        resolve(parseEvaluationText(typeof parsed.result === 'string' ? parsed.result : stdout));
      } catch {
        resolve(parseEvaluationText(stdout));
      }
    });
    proc.on('error', reject);
  });
}

async function evaluateWithCodex(prompt: string): Promise<GoalEvaluation> {
  const model = await pickFastCodexModel();
  if (activeProviderApiKey('codex')) {
    const turn = await runAppServerTurn({
      binPath: findCodexBin(),
      cwd: EVAL_CWD,
      prompt,
      model,
      reasoning: 'low',
      permissionMode: 'plan',
      timeoutMs: EVAL_TIMEOUT_MS,
    });
    return parseEvaluationText(turn.reply);
  }
  return new Promise((resolve, reject) => {
    const outputFile = path.join(os.tmpdir(), `cortex-goal-eval-${Date.now()}-${randomUUID()}.txt`);
    const args = [
      'exec',
      '--json',
      '--sandbox', 'read-only',
      '--skip-git-repo-check',
      ...(model ? ['-c', `model=${JSON.stringify(model)}`] : []),
      '-c', 'model_reasoning_effort="low"',
      '-o', outputFile,
      '-',
    ];
    const proc = spawn(findCodexBin(), args, {
      cwd: EVAL_CWD,
      env: scrubLocalConciergeProviderEnvironment({ ...process.env }),
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stderr = '';
    const timer = setTimeout(() => proc.kill('SIGKILL'), EVAL_TIMEOUT_MS);
    timer.unref();
    proc.stdin.end(`${EVALUATOR_SYSTEM_PROMPT}\n\n${prompt}`);
    proc.stderr.on('data', (d) => { stderr += d; });
    proc.on('close', (code) => {
      clearTimeout(timer);
      let text = '';
      try {
        text = fs.readFileSync(outputFile, 'utf8');
      } catch {
        // fall through with an empty reply; handled below
      }
      try { fs.unlinkSync(outputFile); } catch { /* non-fatal */ }
      if (code !== 0 && !text.trim()) return reject(new Error(stderr.trim() || `codex exited with code ${code}`));
      resolve(parseEvaluationText(text));
    });
    proc.on('error', reject);
  });
}

function parseEvaluationText(text: string): GoalEvaluation {
  const match = text.match(/\{[\s\S]*\}/);
  if (match) {
    try {
      const obj = JSON.parse(match[0]);
      if (typeof obj.met === 'boolean') {
        return {
          met: obj.met,
          reason: typeof obj.reason === 'string' && obj.reason
            ? obj.reason
            : (obj.met ? 'Condition met.' : 'Condition not yet met.'),
        };
      }
    } catch {
      // fall through to the heuristic below
    }
  }
  const lower = text.toLowerCase();
  const met = /"met"\s*:\s*true/.test(lower) || (/\byes\b/.test(lower) && !/\bnot met\b/.test(lower));
  return { met, reason: text.trim().slice(0, 400) || (met ? 'Condition met.' : 'Condition not yet met.') };
}
