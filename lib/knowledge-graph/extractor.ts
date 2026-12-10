import { spawn } from 'child_process';
import { randomUUID } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { pickFastClaudeModel, pickFastCodexModel } from '../fast-models';
import type { EngineKind } from '../engines/types';
import { localChatCompletionsUrl, localRequestHeaders, pickLocalChatModel } from '../local-llm';
import { scrubLocalConciergeProviderEnvironment } from '../local-concierge/mcp';
import { CLAUDE_NO_AUTO_UPDATE_ENV, findClaudeBin, findCodexBin, GOAL_EVAL_DIR } from '../paths';
import { ensureClaudeLoginFresh } from '../claude-login-refresh';
import { withClaudeProviderAuthSettings } from '../provider-auth';
import { activeProviderApiKey } from '../provider-auth';
import { runAppServerTurn } from '../engines/codex-app-server';
import { loadSettings } from '../settings';
import { ENTITY_TYPES, type EntityType, type ExtractedEntity, type IndexedDoc } from './types';

/**
 * AI Entity Extraction. The default path is a deterministic, offline heuristic
 * extractor (curated technology dictionary + structural detectors) so the graph
 * can always be built with no provider configured. An optional LLM pass (mirrors
 * lib/goal-evaluator.ts's provider handling) can enrich a bounded subset of
 * docs, and always falls back to the heuristic on any error.
 */

// Curated technologies worth recognising, with the surface forms we accept.
// Kept explicit (not learned) so extraction is deterministic and reviewable.
const TECHNOLOGIES: Array<{ name: string; pattern: RegExp }> = [
  { name: 'GraphQL', pattern: /\bgraphql\b/i },
  { name: 'TypeScript', pattern: /\btypescript\b/i },
  { name: 'JavaScript', pattern: /\bjavascript\b/i },
  { name: 'React', pattern: /\breact(?:\.js)?\b/i },
  { name: 'Next.js', pattern: /\bnext\.?js\b/i },
  { name: 'Node.js', pattern: /\bnode\.?js\b/i },
  { name: 'Electron', pattern: /\belectron\b/i },
  { name: 'Playwright', pattern: /\bplaywright\b/i },
  { name: 'Puppeteer', pattern: /\bpuppeteer\b/i },
  { name: 'SQLite', pattern: /\bsqlite\b/i },
  { name: 'PostgreSQL', pattern: /\b(?:postgres(?:ql)?)\b/i },
  { name: 'MySQL', pattern: /\bmysql\b/i },
  { name: 'Redis', pattern: /\bredis\b/i },
  { name: 'MongoDB', pattern: /\bmongo(?:db)?\b/i },
  { name: 'Docker', pattern: /\bdocker\b/i },
  { name: 'Kubernetes', pattern: /\b(?:kubernetes|k8s)\b/i },
  { name: 'WhatsApp', pattern: /\bwhatsapp\b/i },
  { name: 'Telegram', pattern: /\btelegram\b/i },
  { name: 'Socket.IO', pattern: /\bsocket\.?io\b/i },
  { name: 'WebSocket', pattern: /\bwebsockets?\b/i },
  { name: 'OAuth', pattern: /\boauth2?\b/i },
  { name: 'JWT', pattern: /\bjwt\b/i },
  { name: 'MCP', pattern: /\bmcp\b/i },
  { name: 'Python', pattern: /\bpython\b/i },
  { name: 'Rust', pattern: /\brust\b/i },
  { name: 'Tailwind', pattern: /\btailwind\b/i },
  { name: 'Webpack', pattern: /\bwebpack\b/i },
  { name: 'Vite', pattern: /\bvite\b/i },
  { name: 'REST', pattern: /\brest(?:ful)?\s+api\b/i },
  { name: 'OpenAI', pattern: /\bopenai\b/i },
  { name: 'Claude', pattern: /\bclaude\b/i },
  { name: 'Codex', pattern: /\bcodex\b/i },
  { name: 'Anthropic', pattern: /\banthropic\b/i },
  { name: 'Whisper', pattern: /\bwhisper\b/i },
  { name: 'Obsidian', pattern: /\bobsidian\b/i },
  { name: 'GitHub', pattern: /\bgithub\b/i },
];

const MAX_ENTITIES_PER_DOC = 40;

// Precompiled once: `String.match` with a global regex always scans from
// index 0 without touching `lastIndex`, so sharing one instance across docs
// is safe and skips ~35 compilations per extracted document.
const TECH_MATCHERS: Array<{ name: string; pattern: RegExp }> = TECHNOLOGIES.map(({ name, pattern }) => ({
  name,
  pattern: new RegExp(pattern.source, 'gi'),
}));

/** Deterministic, offline entity extraction from a single document. */
export function extractHeuristic(doc: IndexedDoc): ExtractedEntity[] {
  const text = `${doc.title}\n${doc.snippet}`;
  const counts = new Map<string, ExtractedEntity>();
  const bump = (type: EntityType, name: string, by = 1) => {
    const clean = name.trim();
    if (clean.length < 2 || clean.length > 60) return;
    const key = `${type}:${clean.toLowerCase()}`;
    const existing = counts.get(key);
    if (existing) existing.count += by;
    else if (counts.size < MAX_ENTITIES_PER_DOC) counts.set(key, { type, name: clean, count: by });
  };

  // Technologies (dictionary match, counted by occurrences).
  for (const tech of TECH_MATCHERS) {
    const matches = text.match(tech.pattern);
    if (matches) bump('technology', tech.name, matches.length);
  }

  // The document's own project → a project entity (ties everything in a repo).
  if (doc.project) bump('project', doc.project);

  // Files: the doc itself when it's a code/doc file, plus inline file references.
  if (doc.kind === 'source_code' || doc.kind === 'document') bump('file', doc.title);
  for (const m of text.matchAll(/\b([\w-]+\.(?:ts|tsx|js|jsx|mjs|py|go|rs|css|scss|md|json|sql))\b/g)) {
    bump('file', m[1]);
  }

  // API routes.
  for (const m of text.matchAll(/\/api\/[a-z0-9/_-]+/gi)) bump('api', m[0].replace(/\/+$/, ''));

  // Components (PascalCase declarations / JSX usage) — code files only, to avoid
  // matching capitalised prose.
  if (doc.kind === 'source_code') {
    for (const m of text.matchAll(/\b(?:function|class|const)\s+([A-Z][A-Za-z0-9]{2,})/g)) bump('component', m[1]);
    for (const m of text.matchAll(/<([A-Z][A-Za-z0-9]{2,})[\s/>]/g)) bump('component', m[1]);
  }

  // People: commit/PR author (reliable) — prose name detection is too noisy.
  if (doc.author) bump('person', doc.author);

  // Bugs & decisions: explicit markers only, capturing a short trailing phrase.
  for (const m of text.matchAll(/\bbug[:\s]+([A-Za-z][\w %-]{3,40})/gi)) bump('bug', `Bug: ${m[1].trim()}`);
  for (const m of text.matchAll(/\b(?:decided to|we chose|chose to|going with|decision:)\s+([A-Za-z][\w %-]{3,48})/gi)) {
    bump('decision', m[1].trim());
  }

  // Prose documents talk about whatever the user talks about, and the signals
  // above are all code-shaped: a conversation about hiring, finance, or careers
  // matches none of them and would otherwise yield nothing at all. So for prose,
  // fall back to domain-agnostic named concepts.
  if (doc.kind === 'conversation' || doc.kind === 'document') {
    for (const [name, count] of extractNamedConcepts(text)) bump('concept', name, count);
  }

  return [...counts.values()];
}

// Words that begin sentences or carry no meaning on their own. A single
// capitalised word is only a concept if it survives this AND repeats — without
// that, every sentence's first word becomes an entity.
const PROSE_STOPWORDS = new Set([
  'the', 'this', 'that', 'these', 'those', 'there', 'here', 'what', 'when', 'where', 'which', 'while',
  'and', 'but', 'for', 'not', 'you', 'your', 'yours', 'they', 'them', 'their', 'his', 'her', 'its',
  'with', 'without', 'from', 'into', 'about', 'above', 'after', 'before', 'between', 'during',
  'good', 'great', 'nice', 'okay', 'yes', 'no', 'since', 'because', 'most', 'more', 'some', 'many',
  'every', 'each', 'both', 'either', 'then', 'than', 'also', 'just', 'only', 'even', 'still',
  'let', 'lets', 'can', 'could', 'should', 'would', 'will', 'shall', 'may', 'might', 'must',
  'have', 'has', 'had', 'been', 'being', 'was', 'were', 'are', 'is', 'am',
  'here_s', 'ready', 'sure', 'thanks', 'hello', 'sorry', 'right', 'well', 'now', 'one', 'two',
]);

// Acronyms that are formatting or protocol noise rather than subject matter.
const ACRONYM_STOPWORDS = new Set([
  'TODO', 'FIXME', 'NOTE', 'OK', 'AM', 'PM', 'ID', 'URL',
  // Ordinary English words that appear capitalised in headings and emphasis.
  'OR', 'AND', 'IF', 'IN', 'ON', 'AT', 'TO', 'BE', 'DO', 'GO', 'SO', 'UP', 'WE', 'US',
  'MY', 'BY', 'AS', 'IS', 'AN', 'THE', 'NOT', 'YOU', 'ALL', 'NEW', 'ONE', 'TWO',
]);

const MAX_CONCEPTS = 20;

/**
 * Domain-agnostic concept detection for prose: multi-word proper nouns
 * ("VP Engineering", "Director of Engineering"), acronyms ("CEO", "P&L"), and
 * capitalised words that recur. Deterministic and dictionary-free, so it works
 * on subject matter the technology list has never heard of.
 */
function extractNamedConcepts(text: string): Array<[string, number]> {
  const counts = new Map<string, { name: string; count: number }>();
  const add = (raw: string) => {
    const name = raw.replace(/\s+/g, ' ').trim();
    if (name.length < 2 || name.length > 60) return;
    const key = name.toLowerCase();
    const existing = counts.get(key);
    if (existing) existing.count += 1;
    else counts.set(key, { name, count: 1 });
  };

  // Multi-word proper nouns, allowing lowercase connectors ("Director of
  // Engineering"). Accepted on a single sighting — the shape alone is enough
  // signal that it names something.
  for (const m of text.matchAll(/\b[A-Z][a-z]{2,}(?:\s+(?:of|for|and|the|de|von|van)\s+[A-Z][a-z]{2,}|\s+[A-Z][a-z&]{2,}){1,3}\b/g)) {
    add(m[0]);
  }

  // Acronyms, including ampersand forms like P&L.
  for (const m of text.matchAll(/\b[A-Z][A-Z&]{1,5}\b/g)) {
    if (!ACRONYM_STOPWORDS.has(m[0])) add(m[0]);
  }

  // Single capitalised words: kept only when they recur, which filters out the
  // first word of every sentence.
  const singles = new Map<string, { name: string; count: number }>();
  for (const m of text.matchAll(/\b[A-Z][a-z]{3,}\b/g)) {
    const key = m[0].toLowerCase();
    if (PROSE_STOPWORDS.has(key)) continue;
    const existing = singles.get(key);
    if (existing) existing.count += 1;
    else singles.set(key, { name: m[0], count: 1 });
  }
  for (const [key, entry] of singles) {
    if (entry.count >= 3 && !counts.has(key)) counts.set(key, entry);
  }

  return [...counts.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, MAX_CONCEPTS)
    .map((e) => [e.name, e.count] as [string, number]);
}

// ── Optional LLM extraction ─────────────────────────────────────────────────

/**
 * Default budget for one extraction call. Interactive callers (goal-style
 * evaluation, the bounded full-rebuild enrichment) want to give up quickly and
 * fall back to the heuristic. A background conversation sync does not — a cold
 * CLI start alone can approach this — so it passes its own larger budget.
 */
const LLM_TIMEOUT_MS = 20_000;
const LLM_SYSTEM_PROMPT = [
  'You extract knowledge-graph entities from a document.',
  'Return ONLY a compact JSON array of objects {"type","name"}.',
  `Prefer these type names when they fit: ${ENTITY_TYPES.join(', ')}.`,
  'You may create a more specific lowercase type when none of those fit; use short stable category names like database, library, workflow, product, integration, requirement, risk, or architecture.',
  'Include only salient, reusable concepts. At most 25 items. No prose.',
].join(' ');

const LLM_SYNC_SYSTEM_PROMPT = [
  'You extract knowledge-graph data from a conversation document.',
  'Return ONLY compact JSON with this shape: {"summaryMarkdown": string, "entities": [{"type": string, "name": string}]}',
  'summaryMarkdown must be useful Obsidian markdown: start with a short paragraph, then sections like "## Main Topics", "## Decisions", "## Open Questions", and "## Useful Details" when relevant.',
  `Prefer these entity type names when they fit: ${ENTITY_TYPES.join(', ')}.`,
  'You may create a more specific lowercase type when none of those fit; use short stable category names like database, library, workflow, product, integration, requirement, risk, or architecture.',
  'Include only salient, reusable entities. At most 25 entities. No prose outside JSON.',
].join(' ');

export interface LlmKnowledgeExtraction {
  entities: ExtractedEntity[];
  summaryMarkdown: string;
}

/**
 * LLM-based extraction for one document, or null when no provider is configured
 * or the call fails (caller then falls back to the heuristic). Prefers a local
 * LLM, then a fast Claude model — same providers goal-evaluator supports.
 */
export async function extractWithLlm(doc: IndexedDoc): Promise<ExtractedEntity[] | null> {
  const prompt = `Document (${doc.kind}) titled "${doc.title}":\n\n${doc.snippet.slice(0, 4000)}`;
  try {
    const local = await extractViaLocal(prompt);
    if (local) return local;
    const claude = await extractViaClaude(prompt);
    if (claude) return claude;
    return await extractViaCodex(prompt);
  } catch {
    return null;
  }
}

/**
 * Explicit provider selection for the manual "Sync via LLM" button — no
 * fallback chain. A failure surfaces to the caller instead of silently
 * degrading to the heuristic: the button's whole point is "richer than
 * heuristic," so a silent heuristic fallback would look like success while
 * not actually having synced via LLM, which would mislead the user who
 * clicked it. Local-provider sessions run through `codex app-server` under
 * the hood (see lib/engines/local.ts), so they use the Codex CLI too — there
 * is no separate CLI for "local" to extract with.
 */
export async function extractWithProviderLlm(doc: IndexedDoc, providerKind: EngineKind): Promise<ExtractedEntity[] | null> {
  const prompt = `Document (${doc.kind}) titled "${doc.title}":\n\n${doc.snippet.slice(0, 4000)}`;
  if (providerKind === 'claude') return extractViaClaude(prompt);
  return extractViaCodex(prompt);
}

export async function extractKnowledgeWithProviderLlm(
  doc: IndexedDoc,
  providerKind: EngineKind,
  options: { timeoutMs?: number } = {},
): Promise<LlmKnowledgeExtraction | null> {
  const prompt = `Document (${doc.kind}) titled "${doc.title}":\n\n${doc.snippet.slice(0, 4000)}`;
  const timeoutMs = options.timeoutMs ?? LLM_TIMEOUT_MS;
  const text = providerKind === 'claude'
    ? await runClaudePrompt(LLM_SYNC_SYSTEM_PROMPT, prompt, timeoutMs)
    : await runCodexPrompt(LLM_SYNC_SYSTEM_PROMPT, prompt, timeoutMs);
  return text ? parseKnowledgeJson(text) : null;
}

async function extractViaLocal(prompt: string): Promise<ExtractedEntity[] | null> {
  const settings = loadSettings();
  const local = settings.localLlm;
  const model = pickLocalChatModel(local.cachedModels, settings.agentModelByProvider.local);
  if (!local.baseUrl || !model) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LLM_TIMEOUT_MS);
  try {
    const res = await fetch(localChatCompletionsUrl(local.baseUrl), {
      method: 'POST',
      headers: localRequestHeaders(local.apiKey, true),
      body: JSON.stringify({
        model,
        stream: false,
        messages: [
          { role: 'system', content: LLM_SYSTEM_PROMPT },
          { role: 'user', content: prompt },
        ],
      }),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content;
    return parseEntityJson(typeof text === 'string' ? text : '');
  } finally {
    clearTimeout(timer);
  }
}

function extractViaClaude(prompt: string): Promise<ExtractedEntity[] | null> {
  return runClaudePrompt(LLM_SYSTEM_PROMPT, prompt).then((text) => text ? parseEntityJson(text) : null);
}

// Both CLIs are spawned with `cwd: GOAL_EVAL_DIR`. If that directory doesn't
// exist yet (e.g. no goal-eval has ever run on this machine), `spawn` fails
// with ENOENT and the prompt silently resolves to null — indistinguishable
// from a real extraction failure. Create it up front so a missing scratch dir
// can never be the reason extraction "returns no data".
function ensureGoalEvalDir(): void {
  try {
    fs.mkdirSync(GOAL_EVAL_DIR, { recursive: true });
  } catch {
    /* best-effort; if this fails the spawn error path still resolves to null */
  }
}

/**
 * Exported so long-term memory (lib/memory/extractor.ts) reuses the exact same
 * background-job contract: cheapest model tier, hard timeout, resolve-to-null
 * on any failure. Memory extraction must never be able to raise the cost or the
 * latency of the user's own turn.
 */
export async function runClaudePrompt(
  systemPrompt: string,
  prompt: string,
  timeoutMs: number = LLM_TIMEOUT_MS,
): Promise<string | null> {
  // Extraction is an automatic background job, so it always runs on the
  // cheapest tier rather than the user's chat model. See lib/fast-models.ts.
  const model = await pickFastClaudeModel();
  // This CLI is SIGKILLed on timeout; it must not be the one renewing the login.
  await ensureClaudeLoginFresh();
  return new Promise((resolve) => {
    ensureGoalEvalDir();
    const args = [
      '-p', '--model', model,
      '--system-prompt', systemPrompt,
      '--output-format', 'json',
      '--dangerously-skip-permissions',
      '--settings', withClaudeProviderAuthSettings(),
      '--', prompt,
    ];
    let stdout = '';
    const proc = spawn(findClaudeBin(), args, {
      cwd: GOAL_EVAL_DIR,
      env: scrubLocalConciergeProviderEnvironment({ ...process.env, ...CLAUDE_NO_AUTO_UPDATE_ENV }),
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const timer = setTimeout(() => proc.kill('SIGKILL'), timeoutMs);
    timer.unref();
    proc.stdout.on('data', (d) => { stdout += d; });
    proc.on('close', () => {
      clearTimeout(timer);
      try {
        const parsed = JSON.parse(stdout);
        resolve(typeof parsed.result === 'string' ? parsed.result : stdout);
      } catch {
        resolve(stdout);
      }
    });
    proc.on('error', () => resolve(null));
  });
}

// Mirrors lib/goal-evaluator.ts's evaluateWithCodex: non-interactive `codex
// exec`, prompt piped via stdin, reply written to a tmpfile (Codex's --json
// mode streams events to stdout, not the final answer, so -o is the reliable
// way to capture just the text).
function extractViaCodex(prompt: string): Promise<ExtractedEntity[] | null> {
  return runCodexPrompt(LLM_SYSTEM_PROMPT, prompt).then((text) => text ? parseEntityJson(text) : null);
}

/** See runClaudePrompt — same contract, exported for the same reason. */
export async function runCodexPrompt(
  systemPrompt: string,
  prompt: string,
  timeoutMs: number = LLM_TIMEOUT_MS,
): Promise<string | null> {
  // Without this the CLI runs whatever model the user configured for their own
  // Codex chats — which for a per-turn background job is the expensive default.
  // An empty pick means "no override"; see lib/fast-models.ts.
  const model = await pickFastCodexModel();
  if (activeProviderApiKey('codex')) {
    try {
      const turn = await runAppServerTurn({
        binPath: findCodexBin(),
        cwd: GOAL_EVAL_DIR,
        prompt,
        systemPrompt,
        model,
        reasoning: 'low',
        permissionMode: 'plan',
        timeoutMs,
      });
      return turn.reply.trim() || null;
    } catch {
      return null;
    }
  }
  return new Promise((resolve) => {
    ensureGoalEvalDir();
    const outputFile = path.join(os.tmpdir(), `cortex-kg-extract-${Date.now()}-${randomUUID()}.txt`);
    const args = [
      'exec', '--json',
      '--sandbox', 'read-only',
      '--skip-git-repo-check',
      ...(model ? ['-c', `model=${JSON.stringify(model)}`] : []),
      '-c', 'model_reasoning_effort="low"',
      '-o', outputFile,
      '-',
    ];
    const proc = spawn(findCodexBin(), args, {
      cwd: GOAL_EVAL_DIR,
      env: scrubLocalConciergeProviderEnvironment({ ...process.env }),
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const timer = setTimeout(() => proc.kill('SIGKILL'), timeoutMs);
    timer.unref();
    proc.stdin.end(`${systemPrompt}\n\n${prompt}`);
    proc.on('close', () => {
      clearTimeout(timer);
      let text = '';
      try {
        text = fs.readFileSync(outputFile, 'utf8');
      } catch {
        // fall through with an empty reply; parseEntityJson(('')) => null
      }
      try { fs.unlinkSync(outputFile); } catch { /* non-fatal */ }
      resolve(text.trim() ? text : null);
    });
    proc.on('error', () => resolve(null));
  });
}

// Tolerantly pull a JSON array of {type,name} out of a model reply and coerce it
// to validated ExtractedEntity[]; returns null when nothing usable is present.
function parseEntityJson(text: string): ExtractedEntity[] | null {
  const match = text.match(/\[[\s\S]*\]/);
  if (!match) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(match[0]);
  } catch {
    return null;
  }
  if (!Array.isArray(raw)) return null;
  const entities = parseEntityArray(raw);
  return entities.length ? entities : null;
}

function normalizeLlmEntityType(type: string): EntityType | null {
  const clean = type.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
  if (clean.length < 2 || clean.length > 32) return null;
  return clean;
}

function parseKnowledgeJson(text: string): LlmKnowledgeExtraction | null {
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) return null;
  let obj: any;
  try {
    obj = JSON.parse(match[0]);
  } catch {
    return null;
  }
  const summaryMarkdown = typeof obj?.summaryMarkdown === 'string' ? sanitizeSummaryMarkdown(obj.summaryMarkdown) : '';
  const entities = parseEntityArray(Array.isArray(obj?.entities) ? obj.entities : []);
  if (!summaryMarkdown && !entities.length) return null;
  return { summaryMarkdown, entities };
}

function parseEntityArray(raw: unknown[]): ExtractedEntity[] {
  const out = new Map<string, ExtractedEntity>();
  for (const item of raw) {
    const rawType = (item as any)?.type;
    const name = (item as any)?.name;
    if (typeof rawType !== 'string' || typeof name !== 'string') continue;
    const type = normalizeLlmEntityType(rawType);
    if (!type) continue;
    const clean = name.trim();
    if (clean.length < 2 || clean.length > 60) continue;
    const key = `${type}:${clean.toLowerCase()}`;
    const existing = out.get(key);
    if (existing) existing.count += 1;
    else out.set(key, { type, name: clean, count: 1 });
  }
  return [...out.values()];
}

function sanitizeSummaryMarkdown(markdown: string): string {
  return markdown
    .replace(/^\s*---[\s\S]*?---\s*/m, '')
    .trim()
    .slice(0, 6000);
}
