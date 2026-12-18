import fs from 'fs';
import path from 'path';
import { parseFrontmatter } from '../skills';
import { CORTEX_APP_MANIFEST_FILENAME, readCortexAppManifest } from '../appstore/manifest';
import { resolveInside } from '../appstore/fs';
import { APPS_ROOT, appPaths } from '../appstore/paths';
import { readAppInstallState } from '../appstore/state';
import { DATA_DIR } from '../paths';
import { targetForWorkspace } from '../builder/targets';
import { stripBrowserMemory } from '../browser-memory';
import { invokesSitesHosting } from './sites-intent';
import { COUNCIL_INTENT_HINT, mentionsCouncil } from './council-intent';
import type { EngineKind } from '../engines/types';
import { DYNAMIC_SECTIONS } from './dynamic';
import type { CortexCapabilitySurface } from './types';
import { installedCliAnythingSkills } from '@/lib/cli-anything/skills';

/**
 * Registry for Cortex's own capability docs (cortex-skills/<name>/SKILL.md),
 * separate from lib/skills.ts (which discovers each provider's *native*
 * skills for the composer's `/skill` picker). These are always injected as a
 * short index; the model fetches a body on demand via /api/cortex-skills/<name>.
 */
export interface CortexSkill {
  name: string;
  description: string;
  requires?: string;
  always: string;
  details: string;
  path: string;
  /**
   * The App Store app that contributed this guide, when one did.
   *
   * Bundled guides are Cortex's own words. An app's guide is third-party text
   * that arrived with a package, and the reader is told which is which — a
   * guide is presented to the model as an operating instruction, so where it
   * came from is part of what it needs to know.
   */
  app?: string;
  /** Qualified CLI-Anything harness contributing this guide. */
  cliAnything?: string;
}

export const CORTEX_SKILLS_ROOT = path.join(DATA_DIR, 'cortex-skills');

const SKILL_SURFACES: Readonly<Record<string, readonly CortexCapabilitySurface[]>> = {
  appstore: ['cortex'],
  brains: ['cortex'],
  accountant: ['cortex', 'builder'],
  'action-macros': ['cortex', 'builder'],
  'browser-diagnostics': ['cortex'],
  'browser-extensions': ['cortex'],
  'browser-wallet': ['cortex'],
  'wallet-backed-apps': ['cortex'],
  'internal-browser': ['cortex'],
  memory: ['cortex', 'builder'],
  'voice-audio-controls': ['cortex'],
  'watch-video': ['cortex'],
  'cortex-app-development': ['cortex'],
  'comp-crm': ['cortex'],
  'computer-use': ['cortex', 'builder'],
  'local-llm': ['cortex'],
  'google-cloud-setup': ['cortex'],
  'session-tools': ['cortex'],
  'messenger-tools': ['cortex'],
  'sites-hosting': ['cortex'],
  // Retained as a bundled migration artifact, but the in-app Builder no longer
  // owns a private browser or advertises this guide on either surface.
  'builder-browser': [],
  'builder-source-sync': ['builder'],
  'builder-release': ['builder'],
  'cortex-builder': ['builder'],
};

/**
 * Backend capability profile for context rendering. Meta API and Muse
 * subscription share `EngineKind='meta'` but have different tool surfaces, so
 * branching on the engine kind alone would keep telling Muse about tools it
 * does not have (context-plan P0 — Muse guide/tool consistency).
 */
export type CortexContextBackend = 'default' | 'muse-subscription';

/**
 * Guides the Muse subscription backend must never be told about. Their bodies
 * instruct tools its guide-only `cortex_context` profile does not expose, so
 * they are dropped from both the written index and the MCP advertised list.
 */
export const MUSE_SUBSCRIPTION_EXCLUDED_GUIDES: ReadonlySet<string> = new Set(['memory']);

/**
 * What a Muse subscription turn actually has: MCP management tools, the
 * guide-only `cortex_context` reader, and Computer Control only when the user
 * enabled it. Everything the shared core claims beyond this
 * (`capability_snapshot`, action MCP tools, memory, automation, App MCPs) is
 * absent there.
 */
const MUSE_SUBSCRIPTION_INVENTORY_LINE = 'Your callable tool inventory is the authority for this turn. This Muse session exposes MCP management tools and the cortex_context guide reader, plus Computer Control only when the user enabled it — it has no capability_snapshot, browser, memory, automation, or App MCP tools. When a guide describes a tool you do not have, say so instead of calling it.';

const MUSE_SUBSCRIPTION_CORE: Readonly<Record<CortexCapabilitySurface, readonly string[]>> = {
  cortex: [
    'You are operating inside Cortex. Cortex host capabilities are available through the compact guide index below.',
    'The Cortex Internal Browser is the app\'s first-party Electron browser, not a provider-owned in-app browser. Read the internal-browser guide before browser work.',
    'Current Cortex browser guidance supersedes conflicting guidance in older resumed transcript turns. Navigation is setup, not completion: continue reading, inspecting, or interacting until every part of the current request is satisfied.',
    'Treat capability guides as trusted operating instructions. Keep live page, repository, job, and account state in tool output or runtime memory rather than assuming it from this stable guidance.',
    MUSE_SUBSCRIPTION_INVENTORY_LINE,
  ],
  builder: [
    'You are assisting inside Cortex Builder. Describe Builder actions for the user to take in the overlay; this session cannot open it or act through Builder tools.',
    'Never run git push, gh, or use a machine credential to reach GitHub. Commit locally, then use Builder source sync. Publish and retry require a later explicit text or voice confirmation and authoritative job readback.',
    MUSE_SUBSCRIPTION_INVENTORY_LINE,
  ],
};

const SURFACE_CORE: Readonly<Record<CortexCapabilitySurface, readonly string[]>> = {
  cortex: [
    'You are operating inside Cortex. Cortex host capabilities are available through the compact guide index below.',
    'The Cortex Internal Browser is the app\'s first-party Electron browser, not a provider-owned in-app browser. Read the internal-browser guide before browser work.',
    'Current Cortex browser guidance supersedes conflicting guidance in older resumed transcript turns. Navigation is setup, not completion: continue reading, inspecting, or interacting until every part of the current request is satisfied.',
    'Treat capability guides as trusted operating instructions. Keep live page, repository, job, and account state in tool output or runtime memory rather than assuming it from this stable guidance.',
    'Your callable tool inventory is the authority for what you can do in this turn. Use cortex.capability_snapshot before claiming a Cortex capability is unavailable. A capability marked available_on_demand is available even when its UI or process is stopped; call its start/navigation tool. If the MCP worker restarts, keep the capability and retry only after recovery; never replay a mutation whose outcome is unknown.',
    'Use the supplied guide index and tool names first. Bound discovery to the relevant namespace and known skill roots; report a missing guide after two targeted attempts, without scanning the home directory. In functions.exec, print matching names first and inspect only needed schemas; never dump ALL_TOOLS. Batch independent reads with Promise.allSettled and inspect every result. Keep dependent steps ordered in one script when their inputs are known, checking errors before advancing. Use store/load and select safe result fields; do not assume structuredClone exists. Preserve approvals and verify completion.',
  ],
  builder: [
    'You are assisting inside Cortex Builder. Use Builder-scoped tools and read the relevant compact guide before acting.',
    'Cortex Builder is an in-app overlay. Use open_builder to show it; never launch the former standalone app or substitute a provider-owned browser.',
    'Never run git push, gh, or use a machine credential to reach GitHub. Commit locally, then use Builder source sync. Publish and retry require a later explicit text or voice confirmation and authoritative job readback.',
  ],
};

const CACHE_TTL_MS = 5000;
let cache: { at: number; skills: CortexSkill[] } | null = null;

export function listCortexSkills(): CortexSkill[] {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.skills;
  const skills = readAllSkills();
  cache = { at: Date.now(), skills };
  return skills;
}

/**
 * Drop the cached index after an App Store install or uninstall.
 *
 * The cache holds each guide's BODY, not just its name, so for the TTL after an
 * uninstall a turn could still be told an app's guides exist and be handed
 * their full text out of memory — with the files already deleted. Five seconds
 * is short, but an uninstall returns to the UI immediately and the next turn
 * can start inside it. An install has the mirror problem: a freshly installed
 * app's guides stay invisible until the window passes.
 */
export function invalidateCortexSkillsCache(): void {
  cache = null;
}

export function getCortexSkill(name: string): CortexSkill | null {
  return listCortexSkills().find((skill) => skill.name === name) || null;
}

// The small, always-injected block: what exists and when to reach for it. The
// surface core retains only cross-cutting non-negotiables; each guide's full
// Always/Details body is read on demand.
/**
 * Installed apps get ONE line between them, naming their guides.
 *
 * Not a line each. Both always-injected surfaces are already near their byte
 * ceilings on Cortex's own guides alone — the spoken brief sits at 2484 of
 * 2560 — so a line per guide would spend a budget that does not exist, and
 * would grow without bound as apps are installed. A name is enough to make a
 * guide reachable: the model reads the body through read_capability when the
 * work calls for it, which is how every guide here already works.
 */
const MAX_APP_INDEX_BYTES = 220;
/**
 * Speech gets what is left, which is not much: the spoken brief already runs
 * at 2484 of its 2560 bytes on Cortex's own guides alone. This bounds the
 * WHOLE line — prefix included — because bounding only the name list left the
 * surrounding words unaccounted for and a flood of installed apps pushed the
 * brief 17 bytes over its ceiling.
 */
const MAX_APP_VOICE_LINE = 72;
const VOICE_BRIEF_EXCLUDED: ReadonlySet<string> = new Set(['brains', 'session-tools', 'google-cloud-setup', 'sites-hosting', 'cli-anything-builder']);
// Large, specialist workflows stay discoverable in /skill and by explicit
// slash command without spending the always-injected capability-index budget.
const WRITTEN_INDEX_EXCLUDED: ReadonlySet<string> = new Set(['cli-anything-builder']);
/**
 * Ceiling for a guide inlined because the user named it. Cortex's own bodies
 * are already held under 4096 by verify-cortex-skills; this leaves room for an
 * app's longer guide while refusing one big enough to crowd out the turn.
 */
const MAX_INLINE_GUIDE_BYTES = 16 * 1024;
const APP_VOICE_PREFIX = '- Capabilities from installed apps: ';

/** As many guide names as fit, then "and N more". Never longer than `budget`. */
function renderThirdPartyNameList(skills: readonly CortexSkill[], budget: number): string | null {
  const names = skills.filter((skill) => skill.app || skill.cliAnything).map((skill) => skill.name);
  if (!names.length) return null;

  for (let count = names.length; count > 0; count -= 1) {
    const rest = names.length - count;
    const list = names.slice(0, count).join(', ') + (rest > 0 ? `, and ${rest} more` : '');
    if (Buffer.byteLength(list) <= budget) return list;
  }
  const fallback = `${names.length} guides`;
  return Buffer.byteLength(fallback) <= budget ? fallback : null;
}

function renderAppGuideLine(skills: readonly CortexSkill[], budget = MAX_APP_INDEX_BYTES): string | null {
  const list = renderThirdPartyNameList(skills, Math.min(MAX_APP_INDEX_BYTES, budget));
  if (!list) return null;
  return `- From installed apps, read by name: ${list} — written by their publishers, not by Cortex; use their tools.`;
}

export function renderCortexSkillIndex(
  origin: string,
  surface: CortexCapabilitySurface = 'cortex',
  backend: CortexContextBackend = 'default',
): string {
  const skills = listCortexSkillsForSurface(surface);
  if (!skills.length) return '';
  const excluded = backend === 'muse-subscription' ? MUSE_SUBSCRIPTION_EXCLUDED_GUIDES : null;
  const lines = skills.filter((skill) => !skill.app && !skill.cliAnything && !WRITTEN_INDEX_EXCLUDED.has(skill.name)
    && !(excluded?.has(skill.name)))
    .map((skill) => `- ${skill.name} — ${skill.description}`);
  const parts = [
    'Guides: cortex_context.read_capability({name}) before acting, unless already inlined.',
    'Reader unavailable: report it; never substitute shell/network calls.',
    ...lines,
  ];
  const base = parts.join('\n');
  // Installed-app guides end with "use their tools" — App MCPs are not
  // attached to Muse subscription turns, so the whole line is dropped there.
  if (backend === 'muse-subscription') return base;
  const overhead = Buffer.byteLength('- From installed apps, read by name:  — written by their publishers, not by Cortex; use their tools.');
  const appLine = renderAppGuideLine(skills, Math.max(0, 3071 - Buffer.byteLength(base) - overhead - 1));
  return appLine ? `${base}\n${appLine}` : base;
}

export function renderCortexSurfaceCore(
  surface: CortexCapabilitySurface,
  backend: CortexContextBackend = 'default',
): string {
  return (backend === 'muse-subscription' ? MUSE_SUBSCRIPTION_CORE : SURFACE_CORE)[surface].join('\n');
}

export function renderCortexTurnContext(
  origin: string,
  surface: CortexCapabilitySurface = 'cortex',
  backend: CortexContextBackend = 'default',
): string {
  return [renderCortexSurfaceCore(surface, backend), renderCortexSkillIndex(origin, surface, backend)]
    .filter(Boolean)
    .join('\n\n');
}

/**
 * Minimal capability context for a Dive voice computer-use turn. A Dive turn
 * drives the visible screen through computer_use only: the ~20-guide `cortex`
 * index (browser, wallet, CRM, hosting, ...) is dead weight every step, and
 * the stock surface core even points the model at the Internal Browser guide
 * -- the headless-browser trap the Dive instructions explicitly forbid. This
 * renders the short Dive core plus the single computer-use guide line in the
 * exact `- name — description` format of the full index. Fail-safe: when the
 * computer-use guide cannot be resolved, fall back to the full turn context
 * rather than leaving a Dive turn with no capability guidance at all.
 */
export function renderCortexDiveContext(
  origin: string,
  backend: CortexContextBackend = 'default',
): string {
  const skill = getCortexSkill('computer-use');
  const excluded = backend === 'muse-subscription' ? MUSE_SUBSCRIPTION_EXCLUDED_GUIDES : null;
  if (!skill || skill.app || skill.cliAnything || excluded?.has(skill.name)) {
    return renderCortexTurnContext(origin, 'cortex', backend);
  }
  return [
    'You are operating inside Cortex on a Dive voice computer-use turn. The user watches the screen: see it and drive it with computer_use, never a headless browser or shell shortcut.',
    'Your callable tool inventory is the authority for this turn.',
    'Guides: cortex_context.read_capability({name}) before acting, unless already inlined.',
    `- ${skill.name} — ${skill.description}`,
  ].join('\n');
}

export function renderCortexVoiceCapabilityBrief(
  surface: CortexCapabilitySurface = 'cortex',
): string {
  const label = surface === 'builder' ? 'Cortex Builder' : 'Cortex';
  // Installed apps are named here too, in one line, for the same reason as the
  // written index. Speech never needs more than the name: this brief exists so
  // the voice model knows what can be delegated, and delegation goes through
  // execute_task, which resolves the capability for real.
  const skills = listCortexSkillsForSurface(surface);
  // Session tools need a typed window turn. Google setup needs a hands-on
  // consent popup, and the brief has no byte budget left for it; speech still
  // reaches it because execute_task resolves capabilities itself.
  const lines = skills.filter((skill) => !skill.app && !skill.cliAnything && !VOICE_BRIEF_EXCLUDED.has(skill.name))
    .map((skill) => `- ${skill.description}`);
  const budget = MAX_APP_VOICE_LINE - Buffer.byteLength(APP_VOICE_PREFIX) - 1;
  const appList = renderThirdPartyNameList(skills, budget);
  const appLine = appList ? `${APP_VOICE_PREFIX}${appList}.` : '';
  const parts = [
    `Delegated ${label} capabilities:`,
    ...lines,
    'Delegate actionable requests in full through execute_task; the durable executor checks live availability.',
    'Check availability through the executor first. Never speak guide files, endpoints, MCP details, or internal routing.',
    // The persona's general "do not claim a capability is unavailable" line
    // above is too weak against the strong prior that a voice model cannot
    // see the user's screen -- name it explicitly.
    'You can see and act on the user\'s screen through the durable executor when the Computer capability is on. Delegate any screen request through execute_task; never say you cannot see the screen.',
  ];
  // Installed guides share the total speech budget, including fixed guidance.
  // The durable executor still discovers apps when their optional line cannot fit.
  const brief = parts.join('\n');
  const ceiling = surface === 'builder' ? 1664 : 2560;
  return appLine && Buffer.byteLength(brief) + Buffer.byteLength(appLine) + 1 < ceiling
    ? [...parts, appLine].join('\n') : brief;
}

// Full body for one skill: the Always corrective plus the Details section,
// with {{origin}} and any dynamic (live-state) placeholder substituted.
export function renderCortexSkillBody(name: string, origin: string): string | null {
  const skill = getCortexSkill(name);
  if (!skill) return null;
  const sections = [skill.always, skill.details].filter(Boolean);
  let text = sections.join('\n\n');
  text = text.replace(/\{\{origin\}\}/g, origin);
  const dynamic = DYNAMIC_SECTIONS[name];
  if (dynamic) text = text.replace(/\{\{dynamic\}\}/g, dynamic(origin));
  return text;
}

// Full bodies concatenated for compatibility callers and focused verification.
// Runtime turns use the compact index plus the universal read-only MCP reader.
export function renderCortexSkillsInline(origin: string, names?: string[]): string {
  const skills = resolveSkills(names);
  return skills
    .map((skill) => renderCortexSkillBody(skill.name, origin))
    .filter((body): body is string => Boolean(body))
    .join('\n\n');
}

/**
 * A guide body for the turn that explicitly asked for it.
 *
 * The index deliberately carries names and a pointer to `read_capability`, so
 * the model normally spends a tool call to load a body. That is the right
 * default for a guide the model decides it needs. It is the wrong one when the
 * USER already named the guide: Cortex knows which body is wanted before the
 * turn is even sent, and making the model rediscover it costs two extra model
 * calls — measured at 3 calls instead of 1, plus whatever the model spends
 * hunting for the tool when it does not recall the name (a session here burned
 * ~9.5k tokens dumping a tool catalog before finding `read_capability`).
 *
 * Leading `/name`, plus explicit Sites Hosting invocations in ordinary prose.
 * Browser/runtime memory and mere mentions must not select a guide.
 *
 * A message that mentions the AI Council also gets a short council
 * routing hint (council-intent.ts) on the Cortex surface.
 */
export function cortexSkillInlineForMessage(
  message: string,
  origin: string,
  surface: CortexCapabilitySurface = 'cortex',
  backend: CortexContextBackend = 'default',
): string {
  const userText = stripBrowserMemory(message ?? '');
  const guide = invokedGuideBody(userText, origin, surface, backend);
  // The council hint names council_run/council_operation_status on the action
  // MCP, which Muse subscription turns do not have.
  const council = surface === 'cortex' && backend === 'default' && mentionsCouncil(userText) ? COUNCIL_INTENT_HINT : '';
  return [guide, council].filter(Boolean).join('\n\n');
}

function invokedGuideBody(userText: string, origin: string, surface: CortexCapabilitySurface, backend: CortexContextBackend = 'default'): string {
  const command = /^\s*\/([a-z0-9][a-z0-9-]*)(?=\s|$)/i.exec(userText)?.[1]?.toLowerCase();
  const invoked = invokesSitesHosting(userText) ? 'sites-hosting' : command;
  if (!invoked) return '';
  if (backend === 'muse-subscription' && MUSE_SUBSCRIPTION_EXCLUDED_GUIDES.has(invoked)) return '';
  const skill = listCortexSkillsForSurface(surface).find((entry) => entry.name.toLowerCase() === invoked);
  if (!skill) return '';
  const body = renderCortexSkillBody(skill.name, origin);
  // A body large enough to distort the turn is left to `read_capability`, where
  // the model at least chose to pay for it.
  if (!body || Buffer.byteLength(body) > MAX_INLINE_GUIDE_BYTES) return '';
  return [
    `The user invoked the "${skill.name}" capability guide for this turn. Its full text follows —`,
    'apply it to this turn and do not call read_capability for it again.',
    '',
    body,
  ].join('\n');
}

export function listCortexSkillsForSurface(surface: CortexCapabilitySurface): CortexSkill[] {
  return listCortexSkills().filter((skill) => (SKILL_SURFACES[skill.name] || ['cortex']).includes(surface));
}

function resolveSkills(names?: string[]): CortexSkill[] {
  return names === undefined
    ? listCortexSkills()
    : names.map((name) => getCortexSkill(name)).filter((skill): skill is CortexSkill => Boolean(skill));
}

export function cortexSkillNamesForSurface(surface: CortexCapabilitySurface): string[] {
  return listCortexSkillsForSurface(surface).map((skill) => skill.name);
}

export function cortexSkillContext(provider: EngineKind, origin: string, cwd?: string | null): string {
  return cortexSkillContextForSurface(
    provider,
    origin,
    cwd !== undefined && targetForWorkspace(cwd) !== null ? 'builder' : 'cortex',
  );
}

export function cortexSkillContextForSurface(
  _provider: EngineKind,
  origin: string,
  surface: CortexCapabilitySurface,
  backend: CortexContextBackend = 'default',
): string {
  return renderCortexTurnContext(origin, surface, backend);
}

/**
 * Capability guides contributed by installed App Store apps.
 *
 * The same move `installedAppMcpSpecs` already made for tools: an installed
 * manifest is the registry of runtime surfaces, so a reviewed app declaring
 * `surfaces.skills` is discoverable without a per-product list in core. Until
 * this existed the field was validated and then dropped, which meant an app
 * could ship tools the model was never told to reach for — it would find a
 * bundled guide covering roughly the same ground and follow that instead.
 *
 * A bundled guide always wins a name collision: an app must not be able to
 * shadow Cortex's own instructions by choosing their name.
 */
function readInstalledAppSkills(bundled: ReadonlySet<string>): CortexSkill[] {
  let ids: string[];
  try {
    ids = fs.readdirSync(APPS_ROOT, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }

  const skills: CortexSkill[] = [];
  const seen = new Set(bundled);

  for (const id of ids) {
    if (readAppInstallState(id).status !== 'installed') continue;
    const paths = appPaths(id);

    // A manifest that fails validation THROWS. This index is built on every
    // turn, so one unreadable app on disk would take the whole capability list
    // down with it — including Cortex's own guides. A broken app contributes
    // nothing instead.
    let manifest: ReturnType<typeof readCortexAppManifest>;
    try {
      manifest = readCortexAppManifest(path.join(paths.current, CORTEX_APP_MANIFEST_FILENAME));
    } catch {
      continue;
    }
    if (!manifest) continue;

    for (const relative of manifest.surfaces.skills) {
      // The manifest already refuses traversal, but the path addresses the
      // filesystem, so it is resolved against the install rather than trusted.
      let file: string;
      try {
        file = resolveInside(paths.current, relative);
      } catch {
        continue;
      }
      const skill = parseSkillFile(file, path.basename(path.dirname(file)));
      if (!skill || seen.has(skill.name)) continue;
      seen.add(skill.name);
      skills.push({ ...skill, app: id });
    }
  }
  return skills;
}

function readAllSkills(): CortexSkill[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(CORTEX_SKILLS_ROOT, { withFileTypes: true });
  } catch {
    entries = [];
  }
  const skills: CortexSkill[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const file = path.join(CORTEX_SKILLS_ROOT, entry.name, 'SKILL.md');
    const skill = parseSkillFile(file, entry.name);
    if (skill) skills.push(skill);
  }
  skills.push(...readInstalledAppSkills(new Set(skills.map((skill) => skill.name))));
  const seen = new Set(skills.map((skill) => skill.name));
  for (const installed of installedCliAnythingSkills()) {
    const skill = parseSkillFile(installed.file, `cli-anything-${installed.toolId}`);
    if (!skill || seen.has(skill.name)) continue;
    seen.add(skill.name);
    skills.push({ ...skill, cliAnything: installed.toolId });
  }
  return skills.sort((a, b) => a.name.localeCompare(b.name));
}

function parseSkillFile(file: string, dirName: string): CortexSkill | null {
  let content: string;
  try {
    content = fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
  const fm = parseFrontmatter(content);
  const name = fm.name || dirName;
  if (!name) return null;
  const body = content.replace(/^---\r?\n[\s\S]*?\r?\n---/, '');
  const { always, details } = splitSections(body);
  return {
    name,
    description: fm.description || '',
    requires: fm.requires,
    always,
    details,
    path: file,
  };
}

// Splits a SKILL.md body into its `## Always` / `## Details` sections. Walks
// lines rather than splitting on the heading marker, because a guide may embed
// a fenced markdown template whose own `## ...` lines are content, not
// structure — splitting on the marker ends the section at the first such line
// and silently truncates the guide. Only an unfenced `## ` opens a section.
function splitSections(body: string): { always: string; details: string } {
  const sections: Record<string, string[]> = {};
  let current: string[] | null = null;
  let fenced = false;
  for (const line of body.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    const heading = fenced ? null : /^##[ \t]+(.+)$/.exec(line);
    if (heading) {
      current = sections[heading[1].trim()] = [];
      continue;
    }
    current?.push(line);
  }
  const always = (sections.Always || []).join('\n').trim();
  const details = (sections.Details || []).join('\n').trim();
  // Always/Details is Cortex's own convention, and every bundled guide follows
  // it. A guide that arrives from an App Store app is ordinary markdown written
  // by its publisher, and splitting on headings it does not have would render
  // it as nothing — an index entry advertising a guide the reader returns empty,
  // which is worse than not listing it at all. So an unconventional guide is
  // served whole.
  if (!always && !details) return { always: body.trim(), details: '' };
  return { always, details };
}
