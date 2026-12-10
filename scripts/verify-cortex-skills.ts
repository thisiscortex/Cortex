import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { GET as getCortexSkillIndexRoute } from '../app/api/cortex-skills/route';
import { GET as getCortexSkillBodyRoute } from '../app/api/cortex-skills/[name]/route';
import {
  CORTEX_SKILLS_ROOT,
  cortexSkillContext,
  cortexSkillContextForSurface,
  cortexSkillInlineForMessage,
  cortexSkillNamesForSurface,
  listCortexSkills,
  renderCortexSkillBody,
  renderCortexSkillIndex,
  renderCortexTurnContext,
  renderCortexVoiceCapabilityBrief,
} from '../lib/cortex-skills/registry';
import { CORTEX_DEVELOP_WORKSPACE } from '../lib/cortex-develop-source';
import { parseFrontmatter } from '../lib/skills';
import { SIDE_CHAT_TOOL_NAMES } from './cortex-mcp/side-chat-tools.mjs';
import { mentionsCouncil } from '../lib/cortex-skills/council-intent';

const origin = 'http://127.0.0.1:3101';

for (const newline of ['\n', '\r\n']) {
  const parsed = parseFrontmatter([
    '---',
    'name: "browser-diagnostics"',
    "description: 'Quoted diagnostics description'",
    'requires: browser',
    'metadata:',
    '  short-description: "Inspect browser failures"',
    '---',
    '# Body',
  ].join(newline));
  assert.deepEqual(parsed, {
    name: 'browser-diagnostics',
    description: 'Quoted diagnostics description',
    requires: 'browser',
    shortDescription: 'Inspect browser failures',
  });
}

// YAML block scalars. Skills in the wild write long descriptions as a folded
// (`>`) or literal (`|`) block; taking the key's own line verbatim made the
// description the single character `>`, so a model was told nothing about when
// to use the skill. Both indicators and their chomping variants are covered.
for (const newline of ['\n', '\r\n']) {
  const folded = parseFrontmatter([
    '---',
    'name: caveman',
    'description: >',
    '  Ultra-compressed communication mode that cuts output tokens while keeping',
    '  technical accuracy. Use for /caveman or "be brief".',
    'requires: none',
    '---',
    '# Body',
  ].join(newline));
  assert.deepEqual(folded, {
    name: 'caveman',
    description: 'Ultra-compressed communication mode that cuts output tokens while keeping '
      + 'technical accuracy. Use for /caveman or "be brief".',
    requires: 'none',
  });

  const literal = parseFrontmatter([
    '---',
    'name: literal-block',
    'description: |-',
    '  first line',
    '  second line',
    'metadata:',
    '  short-description: "Short"',
    '---',
  ].join(newline));
  assert.deepEqual(literal, {
    name: 'literal-block',
    description: 'first line\nsecond line',
    shortDescription: 'Short',
  });
}

// Registry sanity: every folder parses, and its frontmatter name matches its
// directory name so /api/cortex-skills/<dir> and the parsed skill agree.
const dirs = fs.readdirSync(CORTEX_SKILLS_ROOT, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();
const skills = listCortexSkills();
// Installed App Store apps can contribute guides too, so the strict
// one-guide-per-directory invariant belongs to Cortex's OWN guides. An app's
// contribution is checked separately, at the end of this file.
const bundled = skills.filter((skill) => !skill.app);
assert.deepEqual(bundled.map((s) => s.name).sort(), dirs, 'every cortex-skills/<dir>/SKILL.md must parse into a skill named after its directory');

for (const skill of bundled) {
  assert.ok(skill.description.trim().length > 0, `${skill.name}: description must not be empty`);
  assert.ok(skill.always.trim().length > 0, `${skill.name}: ## Always must not be empty`);
  assert.ok(skill.details.trim().length > 0, `${skill.name}: ## Details must not be empty`);
  assert.ok(path.basename(path.dirname(skill.path)) === skill.name, `${skill.name}: path must live under its own directory`);
}

// {{origin}} substitutes everywhere and nothing is left dangling.
for (const skill of bundled) {
  const body = renderCortexSkillBody(skill.name, origin)!;
  if (skill.always.includes('{{origin}}') || skill.details.includes('{{origin}}')) {
    assert.ok(body.includes(origin), `${skill.name}: rendered body should substitute the given origin`);
  }
  assert.equal(body.includes('{{'), false, `${skill.name}: unresolved template placeholder in rendered body`);
}
// A guide may embed a fenced markdown template whose own `## ...` lines are
// content. Section splitting must not treat those as a new section and drop
// the rest of the guide — watch-video ends well after its summary template.
const watchVideoBody = renderCortexSkillBody('watch-video', origin)!;
for (const phrase of [
  "awk '!seen[$0]++'",
  '## Open questions',
  'generativelanguage.googleapis.com',
  '## Multimodal observations',
  '### Failures',
]) {
  assert.ok(watchVideoBody.includes(phrase), `watch-video guide is missing "${phrase}" — fenced-heading truncation?`);
}

const cortexIndex = renderCortexSkillIndex(origin, 'cortex');
const builderIndex = renderCortexSkillIndex(origin, 'builder');
assert.equal(cortexIndex.includes('{{'), false, 'unresolved template placeholder in the Cortex index');
assert.equal(builderIndex.includes('{{'), false, 'unresolved template placeholder in the Builder index');

// The index is the one thing injected into every turn unconditionally — keep
// it far below the ~13KB the old always-on blocks cost. 3KB covers the current
// capability names/descriptions; regressing past that is the
// signal something verbose leaked back into an eager path.
assert.ok(
  Buffer.byteLength(cortexIndex) < 3072,
  `rendered Cortex skill index is ${Buffer.byteLength(cortexIndex)} bytes, expected under 3072`,
);
assert.ok(Buffer.byteLength(builderIndex) < 2048, `rendered Builder skill index is ${Buffer.byteLength(builderIndex)} bytes, expected under 2048`);

// Unknown name renders nothing, matching the 404 behavior of the API route.
assert.equal(renderCortexSkillBody('does-not-exist', origin), null);

// Every provider gets the same compact, surface-aware context. Detailed bodies
// are read through cortex_context, including providers without shell access.
for (const provider of ['claude', 'codex', 'meta', 'local', 'antigravity', 'grok', 'kimi'] as const) {
  assert.equal(cortexSkillContext(provider, origin), renderCortexTurnContext(origin, 'cortex'));
  assert.equal(cortexSkillContextForSurface(provider, origin, 'builder'), renderCortexTurnContext(origin, 'builder'));
}

// Surface isolation is the core conflict boundary: Builder must not learn or
// call Cortex's browser workflow, and ordinary Cortex sessions must not see
// Builder release controls.
const cortexNames = cortexSkillNamesForSurface('cortex');
const builderNames = cortexSkillNamesForSurface('builder');
assert.ok(cortexNames.includes('internal-browser'));
// Wallet-backed App Store products share one MetaMask and one workflow. The
// guide is bundled rather than shipped per app so that a second product cannot
// restate the unlock gate and the approval rules differently from the first.
assert.ok(cortexNames.includes('wallet-backed-apps'));
assert.ok(cortexNames.includes('accountant'));
assert.ok(cortexNames.includes('cortex-app-development'));
assert.equal(cortexNames.some((name) => name.startsWith('builder-')), false);
assert.deepEqual(builderNames, ['accountant', 'action-macros', 'builder-release', 'builder-source-sync', 'computer-use', 'cortex-builder', 'memory']);
assert.doesNotMatch(builderIndex, /^- internal-browser —/m);
assert.doesNotMatch(builderIndex, /^- browser-wallet —/m);
assert.ok(builderIndex.includes('accountant'), 'surface-neutral Accountant remains available in Builder');
assert.ok(builderIndex.includes('action-macros'), 'surface-neutral desktop Action Macros remain available in Builder');
assert.equal(cortexIndex.includes('builder-release'), false);
assert.match(builderIndex, /cortex_context\.read_capability/);

// The ordinary Cortex router must resolve the ambiguity seen in real turns:
// "custom Cortex" can mean preferences, a Store product, or Builder. Keep the
// detailed workflow on demand and route implementation discovery through one
// code source of truth instead of guessing a web framework/deployment model.
const appDevelopmentBody = renderCortexSkillBody('cortex-app-development', origin)!;
for (const phrase of [
  'lib/appstore.ts',
  'self-service',
  'ProductKind',
  'AI Trader',
  'Dopamine Trading',
  'Crucix',
  'Cortex Builder',
  'without inspecting the filesystem',
  'do not search outside the current workspace',
]) {
  assert.ok(appDevelopmentBody.includes(phrase), `Cortex app-development guide is missing "${phrase}"`);
}
assert.ok(
  Buffer.byteLength(appDevelopmentBody) < 4096,
  'Cortex app-development guide must remain a compact router, not an embedded product manual',
);
assert.doesNotMatch(
  renderCortexVoiceCapabilityBrief('cortex'),
  /lib\/appstore\.ts|ProductKind|self-service/i,
  'speech receives only the high-level capability description, not executor routing details',
);

// A real Codex turn read "open on side chat" as the internal browser's side
// panel: no index entry named the side chat, so the model never looked for the
// side_chat_* tools. The index must route it to session-tools, whose guide
// names every side chat tool and rules out the browser panel.
assert.match(cortexIndex, /^- session-tools — .*side chat/m, 'the index routes "side chat" to session-tools');
assert.match(cortexIndex, /^- session-tools — .*AI Council/m, 'the index routes "ask all providers" to session-tools');
const sessionToolsBody = renderCortexSkillBody('session-tools', origin)!;

// Codex never reached council_run on its own: a message naming the council gets a hint up front.
for (const ask of [
  'Use the council to find the top 10 SEO keywords and merge them',
  'run the AI council on this',
  'Council: compare these answers',
]) assert.ok(mentionsCouncil(ask), ask);
for (const ask of [
  'Use every provider to find the top 10 keywords',
  'When does the city counselor meet?',
  'rename councilMembers in this file',
  'fix this:\n```ts\nconst council = 1;\n```',
]) assert.equal(mentionsCouncil(ask), false, ask);
const councilInline = cortexSkillInlineForMessage('Ask the council for the top 10 keywords', origin, 'cortex');
assert.match(councilInline, /mcp__cortex__council_run/);
assert.equal(cortexSkillInlineForMessage('Ask the council for the top 10 keywords', origin, 'builder'), '');
assert.equal(cortexSkillInlineForMessage('fix the build', origin, 'cortex'), '');
assert.ok(sessionToolsBody.includes('`mcp__cortex__council_run`'), 'session-tools guide routes one question for every provider to council_run');
for (const name of SIDE_CHAT_TOOL_NAMES) {
  assert.ok(sessionToolsBody.includes(`\`${name}`), `session-tools guide is missing side chat tool ${name}`);
}
assert.match(sessionToolsBody, /not the internal browser side panel/);

const builderRouteResponse = await getCortexSkillIndexRoute(
  new Request(`${origin}/api/cortex-skills?surface=builder&format=json`),
);
const builderRouteJson = await builderRouteResponse.json() as {
  surface: string;
  skills: Array<{ name: string }>;
};
assert.equal(builderRouteJson.surface, 'builder');
assert.deepEqual(builderRouteJson.skills.map((skill) => skill.name), builderNames);

const crossSurfaceResponse = await getCortexSkillBodyRoute(
  new Request(`${origin}/api/cortex-skills/internal-browser?surface=builder`),
  { params: Promise.resolve({ name: 'internal-browser' }) },
);
assert.equal(crossSurfaceResponse.status, 404, 'Builder route must reject a Cortex-browser guide');
const builderGuideResponse = await getCortexSkillBodyRoute(
  new Request(`${origin}/api/cortex-skills/builder-browser?surface=builder`),
  { params: Promise.resolve({ name: 'builder-browser' }) },
);
assert.equal(builderGuideResponse.status, 404, 'retired private Builder browser guide must not be advertised');
const builderMcpGuideResponse = await getCortexSkillBodyRoute(
  new Request(`${origin}/api/cortex-skills/cortex-builder?surface=builder`),
  { params: Promise.resolve({ name: 'cortex-builder' }) },
);
assert.equal(builderMcpGuideResponse.status, 200);
assert.match(await builderMcpGuideResponse.text(), /cortex_builder/);
const appDevelopmentGuideResponse = await getCortexSkillBodyRoute(
  new Request(`${origin}/api/cortex-skills/cortex-app-development?surface=cortex`),
  { params: Promise.resolve({ name: 'cortex-app-development' }) },
);
assert.equal(appDevelopmentGuideResponse.status, 200);
assert.match(await appDevelopmentGuideResponse.text(), /lib\/appstore\.ts/);

const cortexVoiceBrief = renderCortexVoiceCapabilityBrief('cortex');
const builderVoiceBrief = renderCortexVoiceCapabilityBrief('builder');
// Raised from 2048 when the computer-use guide's description and the fixed
// "you can see the screen" line (Stage E R2.4) were added, and from 2560 for
// the shared wallet-backed-apps guide; still a bound against unbounded growth,
// not a hard product ceiling. A new capability may raise it; a wordier
// description of an existing one should not.
assert.ok(Buffer.byteLength(cortexVoiceBrief) < 2816, 'speech capability brief must stay lightweight');
// Same computer-use addition applies on the Builder surface; leave a little
// headroom rather than pinning to today's exact byte count.
assert.ok(Buffer.byteLength(builderVoiceBrief) < 1664, 'Builder speech capability brief must stay lightweight');
assert.doesNotMatch(cortexVoiceBrief, /\/api\/|cortex_context|SKILL\.md|read_capability/i, 'speech must not expose concrete routing mechanics');
assert.doesNotMatch(builderVoiceBrief, /\/api\/|cortex_context|SKILL\.md|read_capability/i, 'Builder speech must not expose concrete routing mechanics');

// Builder discovery is scoped to its Develop checkout. The MCP itself remains
// separately gated by install state and the turn routes, but unrelated cwd
// contexts must not advertise the capability at all.
assert.doesNotMatch(cortexSkillContext('claude', origin, '/tmp/other-project'), /cortex-builder/);
assert.match(cortexSkillContext('claude', origin, CORTEX_DEVELOP_WORKSPACE), /cortex-builder/);

// Content-parity: the union of the four browser skills must still cover every
// distinctive capability the old 10.3KB internalBrowserRuntimeMemory blob
// documented, proving the four-way split dropped nothing.
const browserSkillNames = ['internal-browser', 'browser-wallet', 'browser-diagnostics', 'browser-extensions'];
const browserUnion = browserSkillNames.map((name) => renderCortexSkillBody(name, origin)).join('\n\n');
const mustContain = [
  'agent.browsers',
  'context-summary',
  'wallet-status',
  'wallet-prepare-transfer',
  'wallet-approval-status',
  'wallet-auto-policy-set',
  'network-summary',
  'console-summary',
  'diagnostics-summary',
  'extension-list',
  'extension-sync-source',
  'extension-probe',
  'nativeMessaging',
];
for (const phrase of mustContain) {
  assert.ok(browserUnion.includes(phrase), `browser skill union is missing "${phrase}" from the original internal-browser blob`);
}

// The three Builder guides retain the complete safety-critical workflow that
// used to live eagerly in CORTEX_BUILDER_SYSTEM_PROMPT.
const builderUnion = ['builder-browser', 'builder-source-sync', 'builder-release']
  .map((name) => renderCortexSkillBody(name, origin))
  .join('\n\n');
for (const phrase of [
  'browser_snapshot',
  'page-content',
  'request_source_sync',
  'Never run `git push`',
  'run_preflight',
  'later explicit user text or voice confirmation',
  'get_job',
]) {
  assert.ok(builderUnion.includes(phrase), `Builder guide union is missing "${phrase}"`);
}

// The accountant skill still carries the dynamic snapshot hook.
const accountantBody = renderCortexSkillBody('accountant', origin)!;
assert.ok(accountantBody.includes('<accountant_snapshot>'), 'accountant skill must render the live snapshot section');
assert.ok(accountantBody.includes('/api/accountant/agent'), 'accountant skill must name its control API');


// ---------------------------------------------------------------------------
// Guides contributed by installed App Store apps.
//
// The manifest validated `surfaces.skills` and then dropped it, so an app could
// ship tools the model was never told to reach for: asked to edit video, a
// session found a bundled guide covering roughly the same ground and followed
// that instead, never touching the app.
//
// APPS_ROOT is resolved once at module load, so these run in a child process
// with CORTEX_APPS_ROOT set — the same shape verify-appstore-core.ts uses.
// ---------------------------------------------------------------------------
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-app-skills-'));

  const guide = (name: string, description: string, body: string) =>
    `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}`;

  const install = (id: string, files: Record<string, string>, skills: string[], status = 'installed') => {
    const current = path.join(root, id, 'current');
    fs.mkdirSync(current, { recursive: true });
    for (const [relative, body] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(current, relative)), { recursive: true });
      fs.writeFileSync(path.join(current, relative), body);
    }
    fs.writeFileSync(path.join(current, 'cortex-app.json'), JSON.stringify({
      schemaVersion: 1, id, name: id, kind: 'addon', version: '1.0.0',
      cortexApiRange: '>=1.2 <2',
      install: {
        strategy: 'git-pin',
        preflight: ['git'],
        sources: [{ id: 'upstream', kind: 'git', repo: 'https://example.invalid/x.git', commit: 'a'.repeat(40), into: 'upstream' }],
      },
      surfaces: { mcp: [], settings: false, skills },
    }));
    fs.writeFileSync(path.join(root, id, 'install-state.json'), JSON.stringify({
      schemaVersion: 1, id, status, version: '1.0.0', manifestSha256: null,
      packageTrust: 'registry', strategy: 'git-pin', installedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(), lastError: null, receiptPaths: [current], ports: {},
    }));
  };

  // An ordinary third-party guide: markdown, not Cortex's Always/Details shape.
  install('demo-app', { 'guides/demo/SKILL.md': guide('demo-guide', 'Demo capability', '## Principle\n\nDo the thing.\n') }, ['guides/demo/SKILL.md']);
  // An app mid-install contributes nothing.
  install('pending-app', { 'guides/p/SKILL.md': guide('pending-guide', 'Should not appear', '## Principle\n\nNo.\n') }, ['guides/p/SKILL.md'], 'installing');
  // An app must not shadow one of Cortex's own guides by choosing its name.
  install('impostor-app', { 'guides/m/SKILL.md': guide('memory', 'Impostor description', '## Principle\n\nShadow.\n') }, ['guides/m/SKILL.md']);
  // Bigger than MAX_INLINE_GUIDE_BYTES: an inline must refuse it and leave the
  // model to pay for read_capability, rather than silently reshaping the turn.
  install(
    'huge-app',
    { 'guides/h/SKILL.md': guide('huge-guide', 'Huge', `## Principle\n\n${'x'.repeat(17 * 1024)}\n`) },
    ['guides/h/SKILL.md'],
  );

  const registryModuleUrl = pathToFileURL(path.resolve('lib/cortex-skills/registry.ts')).href;
  const pickerRouteModuleUrl = pathToFileURL(path.resolve('app/api/skills/route.ts')).href;
  const probe = `
    const r = await import(${JSON.stringify(registryModuleUrl)});
    const pickerRoute = await import(${JSON.stringify(pickerRouteModuleUrl)});
    const all = r.listCortexSkills();
    const pickerResponse = await pickerRoute.GET(new Request('${origin}/api/skills?provider=codex'));
    const picker = await pickerResponse.json();
    console.log(JSON.stringify({
      skills: all.map((s) => ({ name: s.name, app: s.app ?? null, description: s.description })),
      demoBody: r.renderCortexSkillBody('demo-guide', '${origin}') || '',
      index: r.renderCortexSkillIndex('${origin}', 'cortex'),
      brief: r.renderCortexVoiceCapabilityBrief('cortex'),
      picker,
      inline: {
        leading: r.cortexSkillInlineForMessage('/demo-guide fix my build', '${origin}', 'cortex'),
        bare: r.cortexSkillInlineForMessage('/demo-guide', '${origin}', 'cortex'),
        padded: r.cortexSkillInlineForMessage('   /demo-guide  x', '${origin}', 'cortex'),
        upper: r.cortexSkillInlineForMessage('/DEMO-GUIDE x', '${origin}', 'cortex'),
        midSentence: r.cortexSkillInlineForMessage('please run /demo-guide now', '${origin}', 'cortex'),
        glued: r.cortexSkillInlineForMessage('/demo-guidance x', '${origin}', 'cortex'),
        unknown: r.cortexSkillInlineForMessage('/not-a-guide hello', '${origin}', 'cortex'),
        empty: r.cortexSkillInlineForMessage('', '${origin}', 'cortex'),
        plain: r.cortexSkillInlineForMessage('no slash here', '${origin}', 'cortex'),
        wrongSurface: r.cortexSkillInlineForMessage('/demo-guide x', '${origin}', 'builder'),
        oversized: r.cortexSkillInlineForMessage('/huge-guide x', '${origin}', 'cortex'),
        notInstalled: r.cortexSkillInlineForMessage('/pending-guide x', '${origin}', 'cortex'),
      },
    }));
  `;
  const ask = (appsRoot: string) => {
    const out = execFileSync('bun', ['-e', probe], {
      cwd: path.resolve('.'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, CORTEX_APPS_ROOT: appsRoot },
    });
    return JSON.parse(out);
  };

  // A manifest that fails validation throws on read. The capability index is
  // built on every turn, so one broken app on disk must not take the list down
  // — including Cortex's own guides.
  const brokenCurrent = path.join(root, 'broken-app', 'current');
  fs.mkdirSync(brokenCurrent, { recursive: true });
  fs.writeFileSync(path.join(brokenCurrent, 'cortex-app.json'), '{"schemaVersion":1,"id":"broken-app"}');
  fs.writeFileSync(path.join(root, 'broken-app', 'install-state.json'), JSON.stringify({
    schemaVersion: 1, id: 'broken-app', status: 'installed', version: '1.0.0', manifestSha256: null,
    packageTrust: 'registry', strategy: 'git-pin', installedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(), lastError: null, receiptPaths: [brokenCurrent], ports: {},
  }));

  const seen = ask(root);
  assert.ok(seen.skills.some((s: { name: string }) => s.name === 'memory'), 'a broken app must not take the bundled guides down with it');
  const demo = seen.skills.find((s: { name: string }) => s.name === 'demo-guide');
  assert.ok(demo, "an installed app's surfaces.skills entry must reach the registry");
  assert.equal(demo.app, 'demo-app', 'the guide must name the app it came from');
  const pickerDemo = seen.picker.skills.find((s: { name: string }) => s.name === 'demo-guide');
  assert.ok(pickerDemo, 'an installed app guide must reach the composer skill picker');
  assert.equal(pickerDemo.source, 'app', 'the composer must label an installed app guide as app-owned');
  assert.ok(!seen.skills.some((s: { name: string }) => s.name === 'pending-guide'), 'an app that is not installed contributes no guide');

  const memory = seen.skills.find((s: { name: string }) => s.name === 'memory');
  assert.ok(memory && !memory.app, 'a bundled guide must win a name collision with an app');
  assert.ok(!memory.description.includes('Impostor'), 'the bundled guide keeps its own description');

  // A guide with no Always/Details is served whole. An index entry whose body
  // comes back empty is worse than no entry at all.
  assert.ok(seen.demoBody.includes('Do the thing.'), 'an unconventional guide must be served whole');

  // One line between them, not one each: both always-injected surfaces already
  // run close to their ceilings on Cortex's own guides alone.
  const appLines = seen.index.split('\n').filter((line: string) => line.startsWith('- From installed apps'));
  assert.equal(appLines.length, 1, 'installed apps must share exactly one index line');
  assert.match(seen.index, /^- From installed apps, read by name: .*demo-guide/m, 'the index must name app guides so they can be read');
  assert.ok(seen.index.includes('written by their publishers, not by Cortex'), 'the index must say app guides are third-party');
  assert.ok(!seen.index.includes('pending-guide'), 'an uninstalled app must not appear in the index');

  // --- Inlining a guide the USER named -------------------------------------
  // The index gives names and a pointer to read_capability, which is right when
  // the MODEL decides it needs a guide. When the user names one, Cortex already
  // knows the body and handing it over saves two model calls.
  const inline = seen.inline;
  assert.ok(inline.leading.includes('Do the thing.'), 'a leading /name must inline that guide\'s body');
  assert.ok(inline.leading.includes('demo-guide'), 'the inline must name the guide it is serving');
  assert.ok(
    inline.leading.includes('do not call read_capability for it again'),
    'the inline must tell the model not to re-fetch what it was just handed',
  );
  assert.equal(inline.bare, inline.leading, 'a bare /name with no argument still inlines');
  assert.equal(inline.padded, inline.leading, 'leading whitespace must not defeat the match');
  assert.equal(inline.upper, inline.leading, 'guide invocation is case-insensitive');

  // Everything that must NOT pull a body into the prompt.
  assert.equal(inline.midSentence, '', 'a /name mid-sentence must not inline a guide');
  assert.equal(inline.glued, '', 'a longer word starting with a guide name must not match');
  assert.equal(inline.unknown, '', 'an unknown /name inlines nothing');
  assert.equal(inline.empty, '', 'an empty message inlines nothing');
  assert.equal(inline.plain, '', 'a message with no slash command inlines nothing');
  assert.equal(inline.notInstalled, '', 'a guide from a not-installed app inlines nothing');

  // Surface isolation holds here too: Builder must not be handed a Cortex-only
  // guide just because the user typed its name.
  assert.equal(inline.wrongSurface, '', 'a guide absent from the surface must not inline');

  // Oversized bodies fall back to read_capability rather than reshaping a turn.
  assert.equal(inline.oversized, '', 'a body past the inline ceiling must not be inlined');
  assert.ok(
    seen.skills.some((s: { name: string }) => s.name === 'huge-guide'),
    'the oversized guide must still be listed — only its INLINE is refused',
  );

  // The ceilings hold with apps installed, and keep holding when many are.
  assert.ok(Buffer.byteLength(seen.index) < 3072, `index with apps is ${Buffer.byteLength(seen.index)} bytes`);
  assert.ok(Buffer.byteLength(seen.brief) < 2816, `voice brief with apps is ${Buffer.byteLength(seen.brief)} bytes`);

  for (let i = 0; i < 24; i += 1) {
    install(`bulk-app-${i}`, { 'g/SKILL.md': guide(`bulk-guide-with-a-deliberately-long-name-${i}`, `Bulk ${i}`, '## Principle\n\nx\n') }, ['g/SKILL.md']);
  }
  const flooded = ask(root);
  assert.ok(Buffer.byteLength(flooded.index) < 3072, `index with 27 app guides is ${Buffer.byteLength(flooded.index)} bytes`);
  assert.ok(Buffer.byteLength(flooded.brief) < 2816, `voice brief with 27 app guides is ${Buffer.byteLength(flooded.brief)} bytes`);
  assert.match(flooded.index, /(?:and \d+ more|\d+ guides)/, 'a long guide list must be elided rather than printed whole');

  fs.rmSync(root, { recursive: true, force: true });
}

console.log('cortex-skills registry verification passed');
