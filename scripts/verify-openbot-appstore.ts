import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn, spawnSync } from 'child_process';

// Hermetic verification of the OpenBot App Store app: no Docker, no network, no
// containers. It asserts the things that are wrong silently — a compose file
// that starts the wrong service, a policy that fails open, a gateway that
// forwards before it records — rather than anything a boot would reveal loudly.
// The live counterpart is scripts/verify-openbot-live.ts.

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-openbot-verify-'));
process.env.CORTEX_OPENBOT_DIR = path.join(root, 'openbot');
process.env.CORTEX_PROJECT_DIR = root;
process.env.CORTEX_DATA_DIR = path.join(root, 'data');
process.env.CORTEX_APPS_ROOT = path.join(root, 'appstore');

/** Every source file in the repo, minus the places nobody edits. */
function listFiles(root: string): string[] {
  const skip = new Set(['node_modules', '.next', '.git', 'dist', 'dist-electron', 'dist-builder', '.next-dev', 'addons', 'builder']);
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.') && entry.name !== '.claude') continue;
      if (skip.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else out.push(full);
    }
  };
  walk(root);
  return out;
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const checks: string[] = [];
function ok(what: string) { checks.push(what); }

try {
  // 1. Bundled assets. Both must ship in scripts/ for the packaged app.
  const composeTemplate = path.join(process.cwd(), 'scripts', 'openbot', 'docker-compose.yml');
  const mcpServer = path.join(process.cwd(), 'scripts', 'openbot-mcp', 'server.mjs');
  assert(fs.existsSync(composeTemplate), 'bundled docker-compose.yml missing');
  assert(fs.existsSync(mcpServer), 'bundled openbot-mcp/server.mjs missing');

  const compose = fs.readFileSync(composeTemplate, 'utf8');
  assert(/agent-computer:/.test(compose), 'compose missing the agent-computer image build');
  assert(/supervisor:/.test(compose), 'compose missing the supervisor service');
  // The whole point of option C: none of OpenBot's hosted-service half is here.
  assert(!/INTELLIGENCE_/.test(compose), 'compose must not reference CopilotKit Intelligence');
  assert(!/COPILOTKIT_LICENSE/.test(compose), 'compose must not reference a CopilotKit licence');
  // The default stack is the two services that need no hosted anything. The
  // full OpenBot is behind a profile so `up -d supervisor` never starts it and
  // a deployment with no key never builds its ~5 GB image.
  assert(/profiles: \["intelligence"\]/.test(compose), 'the full OpenBot app must be behind a compose profile');
  // A service key, not any mention of the word — the header comment explains
  // that the optional app carries its own, which is not the same as this stack
  // running one.
  // Only the `services:` block — the `volumes:` block below it is indented the
  // same way and its names would otherwise read as services.
  // Ends at `networks:`, which now sits between the services and the volumes —
  // its `default:` key is indented identically and would otherwise be counted
  // as a service.
  const servicesBlock = compose.slice(compose.indexOf('services:'), compose.lastIndexOf('\nnetworks:'));
  const serviceKeys = [...servicesBlock.matchAll(/^ {2}([a-z][a-z0-9-]*):$/gm)].map((match) => match[1]);
  assert(!serviceKeys.includes('postgres'), 'no database service belongs here; Cortex owns state');
  assert(serviceKeys.sort().join(',') === 'agent-computer,openbot-app,supervisor,supervisor-app', `unexpected services: ${serviceKeys.join(', ')}`);
  /*
   * TWO SUPERVISORS, EACH WIRED FOR WHERE ITS CALLER STANDS.
   *
   * One supervisor advertises one address for a computer, and upstream
   * supports two shapes (supervisor/src/docker.ts): a published loopback port
   * for a caller on the host, or a container name for a caller on the same
   * network. Cortex is the first, the app is the second, so each gets its own.
   * Sharing one meant one of them was always given an address it could not
   * reach — measured as 000 from inside the app container.
   */
  assert(/COMPUTER_NETWORK: ""/.test(compose), 'Cortex reaches computers by published port, so its supervisor must publish');
  assert(/COMPUTER_SUPERVISOR_URL: http:\/\/supervisor-app:4300/.test(compose), 'the app must use the supervisor wired for a caller inside a container');
  // A DNS label stops at 63 and a coworker's container name is
  // `<namespace>-computer-agent_<uuid>` — 52 characters before the namespace.
  const appNamespace = compose.match(/COMPUTER_APP_NAMESPACE:-([a-z0-9-]+)/)?.[1] ?? '';
  assert(appNamespace.length > 0 && appNamespace.length + 52 <= 63, `the app namespace leaves no room for a DNS label: ${appNamespace}`);
  assert(/OPENBOT_SINGLE_USER/.test(compose), 'the app needs single-user mode; Cortex has no sign-in');
  // The supervisor holds the Docker socket. Read-only, and never on a routed
  // interface: both are one character away from being wrong.
  assert(/docker\.sock:ro/.test(compose), 'the Docker socket must be mounted read-only');
  assert(/127\.0\.0\.1:\$\{SUPERVISOR_PORT/.test(compose), 'the supervisor port must be bound to loopback only');
  assert(/COMPUTER_MEMORY_BYTES/.test(compose), 'compose missing the per-container memory ceiling');
  // The app container dials a coworker's AG-UI endpoint, which may be a
  // service on this machine. Docker Desktop resolves host.docker.internal on
  // its own; Linux does not, and this app supports Linux.
  assert(/host\.docker\.internal:host-gateway/.test(compose), 'the app must be able to reach a bot running on the host, on Linux too');

  // Cortex's own tenant package, and the two lines that make the app read it.
  // Without them upstream falls back to `examples/fintech` — its own default —
  // and every Cortex user is handed a fintech demo roster whose "Risk Analyst"
  // is really this machine's CLI coworker under a borrowed name.
  assert(/TENANT_PACKAGE_DIR:\s*\/tenant/.test(compose), 'the app would fall back to upstream\'s fintech example package');
  assert(/\.\/tenant:\/tenant:ro/.test(compose), 'the tenant package is not mounted, so TENANT_PACKAGE_DIR points at nothing');

  const tenantDir = path.join(process.cwd(), 'scripts', 'openbot', 'tenant');
  for (const name of ['brand.yaml', 'agents.yaml', 'channels.yaml', 'model.yaml', 'knowledge.yaml']) {
    assert(fs.existsSync(path.join(tenantDir, name)), `the tenant package is missing ${name}; upstream refuses to start on an incomplete one`);
  }
  const tenantAgents = fs.readFileSync(path.join(tenantDir, 'agents.yaml'), 'utf8');
  // `remote-ag-ui` is what makes a model key unnecessary: upstream's
  // agents/registry.ts gates a `built_in` agent on a model credential and a
  // remote one only on a valid URL.
  assert(/type:\s*remote-ag-ui/.test(tenantAgents), 'the shipped coworker must be remote-ag-ui, or it needs a model key nobody has');
  assert(/endpoint:\s*\$\{MANAGED_AGENT_AG_UI_URL\}/.test(tenantAgents), 'the endpoint must come from the environment Cortex writes');
  // A `:-` default here would drop the agent silently when the variable is
  // unset, presenting as a deployment that starts fine and has no coworkers.
  assert(!/MANAGED_AGENT_AG_UI_URL:-/.test(tenantAgents), 'a default would turn a missing endpoint into a deployment with no coworkers and no error');
  ok('compose template');

  // 2. Catalog registration.
  const appstore = await import('../lib/appstore');
  assert(appstore.OPENBOT_PRODUCT_ID === 'openbot', 'OPENBOT_PRODUCT_ID mismatch');
  const product = appstore.BUNDLED_APP_STORE_PRODUCTS.find((p) => p.id === appstore.OPENBOT_PRODUCT_ID);
  assert(product, 'OpenBot missing from the bundled catalog');
  assert(product.installer === 'script', 'OpenBot must be a script installer');
  assert(product.kind === 'app', 'OpenBot has its own window, so it is an app rather than an addon');
  assert(appstore.KNOWN_PRODUCT_IDS.has(appstore.OPENBOT_PRODUCT_ID), 'OpenBot not in KNOWN_PRODUCT_IDS');
  // Reset deletes logins and files. The description is where somebody finds
  // that out before they click, so it is asserted rather than left to drift.
  assert(/container/i.test(product.description), 'the description should say each bot gets its own container');
  ok('catalog registration');

  // 3. Shell scripts. Asserted as values, which is why they are a separate module.
  const shell = await import('../lib/openbot-shell');
  assert(/^[0-9a-f]{40}$/.test(shell.OPENBOT_PINNED_COMMIT), 'the upstream commit must be a full pinned sha');
  const install = shell.openbotInstallScript(4500, '/tmp/repo');
  assert(install.includes(shell.OPENBOT_PINNED_COMMIT), 'the install script does not check out the pinned commit');
  assert(install.includes('reset --hard'), 'the checkout must be reset so a stale tree never reaches an image');
  assert(install.includes('up -d supervisor'), 'only the supervisor may be started; agent-computer is an image');
  assert(!/up -d\s*$/m.test(install), 'a bare `up -d` would start the build-only computer service');
  assert(install.includes('/health'), 'the install must wait for the supervisor rather than returning early');
  const uninstall = shell.openbotUninstallScript('cortexopenbot');
  // Per-bot containers are not compose services, so `down` alone leaks them.
  assert(uninstall.includes('label=openbot.supervisor=true'), 'uninstall must find per-bot containers by owner label');
  assert(uninstall.includes('label=openbot.namespace=cortexopenbot'), 'uninstall must be scoped to this namespace');
  assert(uninstall.includes('docker volume'), 'uninstall must remove per-bot volumes');
  assert(shell.openbotPlatformError('win32') !== null, 'Windows must be refused up front, not halfway through');
  assert(shell.openbotPlatformError('darwin') === null, 'macOS must be supported');
  ok('install and uninstall scripts');

  // 4. Docker preflight guidance is actionable, not just non-null.
  const installer = await import('../lib/openbot-installer');
  assert(installer.openbotDockerPreflightError('__CORTEX_OPENBOT_DOCKER_OK__') === null, 'running Docker should pass preflight');
  assert(installer.openbotDockerPreflightError('__CORTEX_OPENBOT_DOCKER_MISSING__')?.includes('not installed'), 'missing-Docker guidance is not actionable');
  assert(installer.openbotDockerPreflightError('__CORTEX_OPENBOT_DOCKER_STOPPED__')?.includes('not running'), 'stopped-Docker guidance is not actionable');
  assert(installer.openbotDockerPreflightError('__CORTEX_OPENBOT_DOCKER_COMPOSE_MISSING__')?.includes('Compose'), 'missing-Compose guidance is not actionable');

  /*
   * AND THE STORE CARD HAS TO RECOGNISE THOSE SENTENCES.
   *
   * The card offers to install or start Docker when it can classify the
   * failure, and it classifies by reading the message. Nothing links the two:
   * the wording lives here and the prefixes live in the shared Docker control, so rewording
   * either one turns an install button back into a red error block with no
   * test failing anywhere. That is how OpenBot came to print "Docker is not
   * installed" beside a product that offered to install it.
   */
  const storeCard = fs.readFileSync(path.join(process.cwd(), 'components', 'appstore', 'AppStorePanel.tsx'), 'utf8');
  const dockerControl = fs.readFileSync(path.join(process.cwd(), 'components', 'session-workspace', 'DockerInstallButton.tsx'), 'utf8');
  const classifier = dockerControl.slice(dockerControl.indexOf('function dockerIssue'), dockerControl.indexOf('type DockerInstallOutcome'));
  for (const [probe, issue] of [['__CORTEX_OPENBOT_DOCKER_MISSING__', 'missing'], ['__CORTEX_OPENBOT_DOCKER_STOPPED__', 'stopped']] as const) {
    const message = installer.openbotDockerPreflightError(probe) ?? '';
    // The prefixes the card tests for, taken from the card itself.
    const prefix = classifier.match(new RegExp(`message\\.startsWith\\('([^']+)'\\)\\) return '${issue}'`))?.[1];
    assert(prefix, `the Store card no longer classifies '${issue}' by prefix`);
    assert(
      message.startsWith(prefix as string),
      `the Store card cannot recognise OpenBot's ${issue}-Docker message, so it shows an error instead of a fix: ${JSON.stringify(message)}`,
    );
  }
  // The panel is offered on the classified message alone, for every product:
  // every card renders its failure through AppStoreErrorBlock, which classifies.
  const errorBlock = fs.readFileSync(path.join(process.cwd(), 'components', 'appstore', 'AppStoreErrorBlock.tsx'), 'utf8');
  assert(/<AppStoreErrorBlock\b/.test(storeCard) && /dockerIssue\(message\)/.test(errorBlock) && /issue \? <DockerInstallButton/.test(errorBlock),
    'the OpenBot card must offer the Docker panel, not just Postiz');
  ok('docker preflight');

  // 5. Install progress never goes backwards. It did on the first real install:
  // the image build emits thousands of lines, the phase markers fell out of the
  // rolling log window, and recomputing from what was left read 25%, then 2%,
  // then 93%.
  const opStore = { op: 'install' as const, state: 'running' as const, startedAt: 0, finishedAt: null, error: null, log: [], peak: null, buildSteps: 0 };
  const seen: number[] = [];
  for (const line of ['[Cortex] Checking Docker.', '[Cortex] Building bot images.', 'noise '.repeat(50), '[Cortex] Waiting for supervisor.']) {
    installer.__notePhaseForTest(opStore, line);
    seen.push(installer.__progressForTest(opStore));
  }
  for (let i = 1; i < seen.length; i += 1) {
    assert(seen[i] >= seen[i - 1], `install progress went backwards: ${seen.join(' → ')}`);
  }

  /*
   * AND IT HAS TO ACTUALLY MOVE DURING THE BUILD.
   *
   * Monotonic was not enough: between "Building" and the phase after it there
   * is no marker at all, so the bar sat on one number for ten minutes and was
   * reported as a hang. BuildKit's finished-step lines drive it now — without
   * ever reaching the next phase, which has not started.
   */
  const buildStore = { op: 'intelligence-up' as const, state: 'running' as const, startedAt: 0, finishedAt: null, error: null, log: [], peak: null, buildSteps: 0 };
  installer.__notePhaseForTest(buildStore, '[Cortex] Building the OpenBot app.');
  const atBuildStart = installer.__progressForTest(buildStore);
  for (let step = 1; step <= 40; step += 1) {
    installer.__notePhaseForTest(buildStore, `#${step} DONE 1.2s`);
  }
  const afterSteps = installer.__progressForTest(buildStore);
  assert(afterSteps > atBuildStart, `the bar must move while the build runs: stuck at ${atBuildStart}`);
  // 85 is "Starting the OpenBot app" — claiming it before it happens is the
  // other way to be wrong here.
  assert(afterSteps < 85, `the build must not claim the next phase: reached ${afterSteps}`);
  ok('install progress is monotonic');

  // 6. MCP spawn spec is gated on install.
  const mcp = await import('../lib/openbot-mcp');
  assert(mcp.openbotMcpSpawnSpec() === null, 'the MCP spec must be null before install');
  ok('mcp gating');

  // 6. Config round-trip, including the clamps.
  const config = await import('../lib/openbot-config');
  const saved = config.saveOpenbotConfig({ supervisorPort: 4600, containerCap: 3, memoryBytes: 3 * 1024 ** 3 });
  assert(saved.supervisorPort === 4600, 'port not persisted');
  assert(saved.containerCap === 3, 'cap not persisted');
  assert(saved.supervisorUrl === 'http://127.0.0.1:4600', `unexpected supervisorUrl ${saved.supervisorUrl}`);
  assert(config.saveOpenbotConfig({ containerCap: 0 }).containerCap === 1, 'a zero cap must clamp to one, not disable the product silently');
  assert(config.saveOpenbotConfig({ containerCap: 99 }).containerCap === 8, 'an absurd cap must clamp');
  // The namespace names containers that already exist; a request must not
  // rename them out from under the running stack.
  assert(config.saveOpenbotConfig({ namespace: 'attacker' }).namespace === 'cortexopenbot', 'the namespace must not be settable from a request');

  // Which product this deployment is, as a stored answer rather than an
  // inference. Three things have to hold, and each one broke a real behaviour:
  //   - an unanswered deployment is null, not 'cortex' — the first-run screen
  //     keys off the difference between "chose this" and "not asked";
  //   - a save that does not mention it leaves it alone, so editing the bot
  //     ceiling cannot silently un-answer the question;
  //   - junk does not become a surface.
  assert(config.saveOpenbotConfig({}).surface === null, 'an unasked deployment must be null, not defaulted to a product');
  assert(config.saveOpenbotConfig({ surface: 'copilot' }).surface === 'copilot', 'the chosen surface must persist');
  assert(config.saveOpenbotConfig({ containerCap: 4 }).surface === 'copilot', 'an unrelated save must not clear the choice');
  assert(config.saveOpenbotConfig({ surface: 'nonsense' }).surface === null, 'an unknown surface must not be stored');

  /*
   * CHOOSING COPILOT HAS TO LEAD SOMEWHERE.
   *
   * The window opens the full app only once it is actually answering, so
   * between choosing Copilot and finishing the sign-in there is a stretch
   * where the dashboard is what loads. Reported as "picked copilot but the
   * dashboard showed up" — the choice looked ignored. Two things stop that: the
   * chooser hands over to the setup, and the dashboard says which step is
   * outstanding for anybody who lands on it anyway.
   */
  const dashboard = fs.readFileSync(path.join(process.cwd(), 'components', 'openbot', 'OpenbotApp.tsx'), 'utf8');
  assert(fs.existsSync(path.join(process.cwd(), 'components', 'openbot', 'CopilotSetup.tsx')), 'choosing Copilot must lead to its own setup flow');
  assert(/<CopilotSetup/.test(dashboard), 'the dashboard route must become the Copilot setup until Copilot exists');
  /*
   * THE QUESTION IS "IS IT RUNNING", NOT "ARE THE KEYS SAVED".
   *
   * Keys land at step one of two. Branching on them put somebody who had
   * signed in but not yet built the app back in front of Cortex's dashboard on
   * the next load — the same complaint the setup flow was built to answer, one
   * step further along. Only the server can ask the real question: the app is
   * on its own origin and a browser cannot tell refused from blocked.
   */
  assert(/'app-health'/.test(dashboard), 'the setup branch must ask whether the app answers, not whether keys exist');
  const setupBranch = dashboard.slice(dashboard.indexOf('const [setupOpen'), dashboard.indexOf("if (config && config.surface === 'copilot' && setupOpen)"));
  assert(!/setupOpen[\s\S]{0,80}intelligence\.available/.test(setupBranch), 'saved keys are not the same as a running app');
  // Deciding before the config exists records an answer to a question nobody
  // could have asked yet — and it latched, so the real config arriving found
  // it already answered. That is exactly how this branch silently never fired.
  assert(/if \(!config\) return;/.test(setupBranch), 'nothing may be latched before the config has loaded');
  // Entering the app is the main process's move: this window confines
  // navigation to Cortex's origin, so a renderer-side redirect would be handed
  // to the system browser instead.
  assert(/enterApp/.test(dashboard), 'a window set up for Copilot needs a way into it');
  /*
   * UNINSTALL FORGETS THE CHOICE.
   *
   * `surface` is a decision about an installation. Left behind, a reinstall
   * inherits a choice made about something that no longer exists and the
   * first-run question — which only shows while the answer is null — is never
   * asked again. Somebody who uninstalled to start over would not get to.
   * Machine settings are deliberately NOT cleared: the bot ceiling and the
   * port are answers about this laptop, and they are the same next time.
   */
  const uninstallSource = fs.readFileSync(path.join(process.cwd(), 'lib', 'openbot-installer.ts'), 'utf8');
  const clearState = uninstallSource.slice(uninstallSource.indexOf('function clearOpenbotLocalState'));
  assert(/saveOpenbotConfig\(\{ surface: null \}\)/.test(clearState), 'uninstall must forget which OpenBot this was');
  assert(!/containerCap|supervisorPort|memoryBytes/.test(clearState.slice(0, clearState.indexOf('}\n'))), 'uninstall must not reset settings about the machine');

  config.saveOpenbotConfig({ containerCap: 2, supervisorPort: 4500 });
  ok('config round-trip');

  // 6b. CopilotKit Intelligence: optional, all-or-nothing, and never echoed.
  assert(config.intelligenceConfigured() === false, 'Intelligence must be off until somebody supplies a key');
  const halfway = config.saveOpenbotConfig({ intelligence: { apiKey: 'cpk-test-key' } });
  // Upstream refuses a partial contract on purpose; starting a five-gigabyte
  // build that ends in that refusal is the worst way to discover it.
  assert(halfway.intelligence.available === false, 'one key of two must not count as configured');
  const full = config.saveOpenbotConfig({ intelligence: { licenseToken: 'lic-test-token' } });
  assert(full.intelligence.available === true, 'both keys should make it available');
  // A form editing the port must not have to resend the secrets to keep them.
  const untouched = config.saveOpenbotConfig({ containerCap: 2 });
  assert(untouched.intelligence.available === true, 'an unrelated save wiped the Intelligence keys');
  assert(!JSON.stringify(full).includes('cpk-test-key'), 'the runtime key leaked into the view');
  assert(!JSON.stringify(full).includes('lic-test-token'), 'the licence token leaked into the view');
  // The keys reach the container through openbot.env and nowhere else.
  assert(config.loadOpenbotConfig().intelligence.apiKey === 'cpk-test-key', 'the key did not persist');
  const cleared = config.saveOpenbotConfig({ intelligence: { clearApiKey: true, clearLicenseToken: true } });
  assert(cleared.intelligence.available === false, 'clearing both keys must turn it off');

  /*
   * THE MODEL KEY IS A THIRD KEY, AND NOT OPTIONAL FOR ANSWERING.
   *
   * CopilotKit Intelligence supplies threads, memory and realtime but no
   * model — upstream ships none. With only the two CopilotKit keys the full
   * app starts, accepts a message, and answers "Model credential is not
   * configured", which reads as a broken install rather than a missing
   * setting. It has to reach the container through openbot.env.
   */
  const withModel = config.saveOpenbotConfig({ intelligence: { modelApiKey: 'sk-test-model-key' } });
  assert(withModel.intelligence.modelApiKeyConfigured === true, 'the model key did not persist');
  assert(!JSON.stringify(withModel).includes('sk-test-model-key'), 'the model key leaked into the view');
  // An unrelated save must not wipe it, the same as the other two.
  assert(config.saveOpenbotConfig({ containerCap: 2 }).intelligence.modelApiKeyConfigured === true, 'an unrelated save wiped the model key');
  // Base URL is NOT secret: "back to OpenAI" has to be expressible, so it
  // round-trips and can be cleared with an empty string.
  const gateway = config.saveOpenbotConfig({ intelligence: { modelBaseUrl: 'https://gateway.internal/v1' } });
  assert(gateway.intelligence.modelBaseUrl === 'https://gateway.internal/v1', 'the model base url must round-trip');
  assert(config.saveOpenbotConfig({ intelligence: { modelBaseUrl: '' } }).intelligence.modelBaseUrl === '', 'the model base url must be clearable');
  const installerEnv = fs.readFileSync(path.join(process.cwd(), 'lib', 'openbot-installer.ts'), 'utf8');
  assert(/OPENAI_API_KEY=\$\{intelligence\.modelApiKey\}/.test(installerEnv), 'the model key must be written into openbot.env');
  assert(/OPENAI_BASE_URL=\$\{intelligence\.modelBaseUrl\}/.test(installerEnv), 'the model base url must be written when set');
  /*
   * A BOT ON THIS MACHINE IS NOT ON LOOPBACK, FROM IN THERE.
   *
   * The server that dials a coworker's AG-UI endpoint runs inside a
   * container, where 127.0.0.1 is the container. Measured against the running
   * app: a listener on the host answers 200 on host.docker.internal and is
   * refused outright on 127.0.0.1. The first version of this shipped the
   * loopback address, and it is preserved across repairs, so the repair has
   * to rewrite it rather than only change the default.
   */
  assert(/host\.docker\.internal:\$\{port\}/.test(installerEnv), 'the default agent endpoint must be reachable from inside the container');
  assert(/function agentEndpoint/.test(installerEnv), 'an endpoint already written as loopback must be repaired, not preserved');
  config.saveOpenbotConfig({ intelligence: { clearModelApiKey: true } });
  ok('intelligence keys');

  // 6b-ii. The guided CopilotKit sign-in: the app runs the CLI so nobody has
  // to open a terminal and copy two secrets by hand.
  const cpk = await import('../lib/openbot-copilotkit');
  const cpkSource = fs.readFileSync(path.join(process.cwd(), 'lib', 'openbot-copilotkit.ts'), 'utf8');

  /*
   * THE STATUS THE PAGE POLLS MUST NEVER CARRY A KEY.
   *
   * This flow exists precisely so the secrets go from the CLI into the saved
   * config without passing through the renderer. A status object that grew a
   * key field would put both of them in a polled HTTP response several times a
   * second, which is the opposite of what it is for.
   */
  const status = cpk.copilotkitConnectStatus();
  const statusText = JSON.stringify(status);
  assert(!/apiKey|licenseToken|cpk-/.test(statusText), `the connect status must not carry a key: ${statusText}`);
  assert(typeof status.gotApiKey === 'boolean' && typeof status.gotLicense === 'boolean', 'the status must report whether each key arrived');
  assert(status.state === 'idle', 'nothing may be running before anything is asked for');

  // `login` on its own opens a browser ON THE HOST, from a Next process, where
  // nobody would see it. `--json` publishes the URL instead so the window can
  // open it for the person — that flag is the whole reason this is drivable.
  assert(/login --json/.test(cpkSource), 'sign-in must use --json, or the CLI opens a browser nobody is looking at');
  // `--write` dumps the token into a .env in whatever directory this happened
  // to run in. `--print` keeps it in stdout, where it can be saved properly.
  assert(/license --print/.test(cpkSource), 'the licence must be printed, not written into a stray .env');
  assert(!/license --write/.test(cpkSource), 'the licence must never be written to a file this flow does not own');
  // The CLI's own docs warn that a scripted run can land on the wrong answer by
  // mistiming a keystroke. `project select` is therefore read, never driven.
  // Structural, not textual: stdin is closed, so there is no channel through
  // which a keystroke could be sent even by accident.
  assert(/stdio: \['ignore'/.test(cpkSource), 'the CLI must be spawned with stdin closed, so a menu can never be answered blind');
  assert(!/\.stdin/.test(cpkSource), 'nothing may write to the CLI stdin');
  assert(/DO_NOT_TRACK/.test(cpkSource), 'the CLI must not phone home from inside this flow');
  // `project select` writes .copilotkit/project.json relative to the working
  // directory. Inheriting Next's would drop it into the user's own checkout.
  assert(/cwd: OPENBOT_DIR/.test(cpkSource), 'the CLI must run from the add-on directory, not this repo');

  /*
   * `project select` MUST NOT BE SPAWNED.
   *
   * It does not merely prefer a terminal, it refuses without one ("must be run
   * in an interactive terminal"), so spawning it produces an error and no key.
   * The hosted API it would have called is used directly instead, which is
   * what puts the picker in the window rather than in a terminal.
   */
  const cpkCode = cpkSource.replace(/^\s*(\*|\/\/).*$/gm, '');
  assert(!/project select/.test(cpkCode), '`project select` cannot run without a TTY; the project API is used instead');
  assert(/\/api\/projects/.test(cpkSource) && /\/api\/keys/.test(cpkSource), 'listing, creating and keying a project must all be reachable from here');
  // The key a project issues is saved, never returned to the caller.
  const usesProject = cpkSource.slice(cpkSource.indexOf('export async function useCopilotkitProject'));
  assert(/saveOpenbotConfig/.test(usesProject), 'the issued key must be saved rather than handed back');
  assert(!/return .*token/.test(usesProject), 'the issued key must never be returned to the page');

  const cpkRoute = fs.readFileSync(path.join(process.cwd(), 'app', 'api', 'openbot', 'copilotkit', 'route.ts'), 'utf8');
  assert(/copilotkitConnectStatus/.test(cpkRoute), 'the route must answer with the sanitised status');
  assert(!/apiKey|licenseToken|\btoken\b/.test(cpkRoute), 'the route must not handle key values itself');

  /*
   * CONNECTING TWICE MUST NOT QUIETLY MINT A SECOND KEY.
   *
   * `POST /api/keys` is the only way to get one and it always makes a new one
   * — there is no read-back — so an unguarded re-run leaves keys piling up in
   * somebody's dashboard, and a mis-click looks exactly like a deliberate
   * re-key. The second one has to be asked for.
   */
  assert(/startCopilotkitConnect\(force = false\)/.test(cpkSource), 'issuing a second key must be opt-in, never the default');
  assert(/!force && loadOpenbotConfig\(\)\.intelligence\.apiKey/.test(cpkSource), 'connect must check for an already-saved key before issuing another');
  // Settings is its own route now; the CopilotKit UI moved with it.
  const cpkUi = fs.readFileSync(path.join(process.cwd(), 'components', 'openbot', 'SettingsApp.tsx'), 'utf8');
  assert(/keyAlreadySet/.test(cpkUi), 'the warning has no UI');
  assert(/Issue a new key anyway/.test(cpkUi), 'there must be a way to say yes, issue another');
  assert(/saveExistingKey/.test(cpkUi), 'the warning must let an already-held key be pasted instead');
  ok('copilotkit guided sign-in');

  /*
   * 6d. A coworker that thinks with Cortex, and needs no model credential.
   *
   * OpenBot's registry takes `remote_ag_ui` agents, which it checks only for a
   * usable URL — the model lives at the far end. That is the seam that lets a
   * coworker run on the CLI the user already signed in to, with no fork of
   * OpenBot and no key.
   */
  const aguiRoute = fs.readFileSync(path.join(process.cwd(), 'app', 'api', 'openbot', 'ag-ui', 'route.ts'), 'utf8');
  const aguiContract = fs.readFileSync(path.join(process.cwd(), 'lib', 'openbot-ag-ui', 'contract.ts'), 'utf8');
  const aguiHandler = fs.readFileSync(path.join(process.cwd(), 'lib', 'openbot-ag-ui', 'handler.ts'), 'utf8');
  const aguiPrompt = fs.readFileSync(path.join(process.cwd(), 'lib', 'openbot-ag-ui', 'prompt.ts'), 'utf8');
  const aguiRuntime = fs.readFileSync(path.join(process.cwd(), 'lib', 'openbot-ag-ui', 'runtime.ts'), 'utf8');
  const agui = [aguiRoute, aguiContract, aguiHandler, aguiPrompt, aguiRuntime].join('\n');
  // Answering spends the user's own CLI, so an unauthenticated caller on this
  // machine must not be able to.
  assert(/MANAGED_AGENT_TOKEN/.test(agui) && /401/.test(agui), 'the AG-UI endpoint must refuse a caller without the managed token');
  // The exact framing @ag-ui/client parses. Getting it wrong ends the run with
  // an empty stream and tells nobody anything.
  assert(/data: \$\{JSON\.stringify\(event\)\}/.test(agui), 'AG-UI events must be framed as SSE data lines');
  assert(/text\/event-stream/.test(agui), 'the response must be a server-sent event stream');
  for (const event of ['RUN_STARTED', 'TEXT_MESSAGE_START', 'TEXT_MESSAGE_CONTENT', 'TEXT_MESSAGE_END', 'RUN_FINISHED', 'RUN_ERROR']) {
    assert(new RegExp(`'${event}'`).test(agui), `the AG-UI run is missing ${event}`);
  }
  /*
   * A tool call ENDS the run — the surface runs the tool where the person can
   * see it, then starts a new run with the result. Emitting text alongside
   * would be answering a question that has not been answered yet.
   */
  for (const event of ['TOOL_CALL_START', 'TOOL_CALL_ARGS', 'TOOL_CALL_END']) {
    assert(new RegExp(`'${event}'`).test(agui), `the AG-UI run is missing ${event}`);
  }
  /*
   * THE CALL MUST NEVER LEAK OUT AS TEXT.
   *
   * Whether a reply is a tool call is not known until some of it has arrived,
   * so the opening characters are held back and classified. Streaming first
   * and deciding later would print the JSON into somebody's transcript.
   */
  assert(/TOOL_SENTINEL/.test(agui), 'a tool call must be recognisable from the first characters, not guessed at the end');
  assert(/TOOL_SENTINEL\.startsWith\(lead\)/.test(agui), 'the stream must hold while the reply could still be a tool call');
  /*
   * A REPLY THAT OPENS WITH JSON IS HELD TOO.
   *
   * Measured against the real surface: with 27 tools on offer, the model
   * answered starting `{"` — the call it meant, without the prefix it was
   * told to use. Requiring the prefix turned that into a wall of JSON in the
   * chat and the tool never ran. Holding it costs streaming on replies that
   * open with a brace, which is the cheaper mistake, and the name check below
   * is what keeps prose out.
   */
  assert(/lead\.startsWith\('\{'\)/.test(agui), 'a reply that opens with JSON must be held and parsed, not streamed as prose');
  // Only a tool the surface offered on THIS run, since a coworker's grants
  // change between runs; anything else is treated as prose rather than run.
  assert(/tools\.some\(\(tool\) => tool\.name === record\.tool\)/.test(agui), 'a call naming a tool that was not offered must not be emitted');
  // The round trip has to come back in, or the model asks for the same thing
  // forever.
  assert(/role === 'tool'/.test(agui), 'a tool result must be rendered back into the next prompt');
  assert(/Assistant called tool/.test(agui), 'the call itself must be rendered too, or the result answers a question the transcript never asked');
  /*
   * THE ENGINE'S OWN BROWSER IS NOT THE COWORKER'S.
   *
   * Left unsaid, the CLI browses by itself: a live run answered "browser
   * access to news.ycombinator.com was declined", which was Cortex's sandbox
   * refusing an attempt on a different machine — reported to the person as
   * though the coworker's computer had failed. Both branches now say so: with
   * tools, use them and not your own; with none, say what you would need.
   */
  assert(/Never use your own browser/.test(agui), 'the model must be told not to act through its own browser instead of the offered tools');
  assert(/You have no tools in this conversation/.test(agui), 'a run with no tools must say so rather than let the engine try its own');
  /*
   * One line per run, on disk.
   *
   * Whether a run went wrong because no tools were offered or because the
   * reply was shaped differently than expected is not answerable from the
   * transcript — and the two have different fixes. Finding the real cause
   * needed exactly this, twice.
   */
  assert(/function noteRun/.test(aguiRuntime), 'each run must record bounded lifecycle diagnostics');
  assert(/agui-runs\.jsonl/.test(agui), 'the run log must be on disk, not on a dev server\'s stdout');
  assert(!/said:|system:\s*\(/.test(aguiRuntime), 'the run log must not persist prompt or provider-response text');
  // Whichever engine the user picked, not a hard-coded one.
  assert(/getEngine\(\)\.runTurn/.test(agui), 'the coworker must think with the engine Cortex is set to');
  /*
   * THIS RUNS ON THE HOST, SO IT MUST KEEP ITS SANDBOX.
   *
   * `full` means `danger-full-access` with approvals never asked. Whoever
   * chats with the coworker writes the prompt, and unlike every other bot
   * action there is no container under this one — so the sandbox is the only
   * thing left. Nobody being present to approve is the reason to restrict it,
   * not the reason to open it.
   */
  assert(!/permissionMode: 'full'/.test(agui), 'an unattended host-side turn must not run with full access');
  assert(/permissionMode: 'default'/.test(agui), 'the turn must keep a sandbox');
  /*
   * THE ENGINE'S OWN WEB ACCESS IS REMOVED, NOT DISCOURAGED.
   *
   * Told plainly not to, and with 27 tools on offer, it browsed by itself
   * anyway and answered correctly — from a machine nobody was watching. The
   * right answer is what made it the worse failure: a blank screen, nothing
   * on the audit trail, and a coworker that looked like it had used its
   * computer. Taking the alternative away is what actually stopped it.
   */
  assert(/providerBrowserAccess: 'disabled'/.test(agui), 'the engine must not be able to browse instead of calling the offered tool');
  /*
   * THE HEADER OPENBOT ACTUALLY SENDS.
   *
   * Their agents/runtime-agents.ts dials the coworker named by
   * MANAGED_AGENT_AG_UI_URL with `x-openbot-agent-token`, and nothing about
   * that is configurable. Reading only `authorization` — which is what a
   * coworker added by hand can be told to send — 401'd the coworker Cortex
   * installs on its first message, while a hand-made one kept working. That
   * asymmetry is invisible until somebody uses the path that needs no setup.
   */
  assert(/x-openbot-agent-token/.test(agui), "the bridge must accept the header OpenBot sends its own managed coworker");
  /*
   * THE TOOLS ARE THE CONVERSATION'S, NOT THE ENGINE'S SESSION'S.
   *
   * Because this turn runs with the engine's own browsing removed, its session
   * really does have disallowed tools, and it generalises from that: with 27
   * tools on offer it answered "I can't access computer_navigate in this
   * session" and fell back to memory — twice, including when asked by name.
   * Saying outright that nothing in its environment governs these turned the
   * same request into a clean tool call on the next run.
   */
  assert(/belong to this conversation, not to your own session/.test(agui), 'without this the engine reads its own disallowed tools as these being unavailable');
  assert(/Never say you cannot access one of them/.test(agui), 'the engine must not be able to decline a tool it was offered');
  assert(/MANAGED_AGENT_TOKEN/.test(aguiRuntime), 'the bridge must still demand the shared secret');

  const installerAgUi = fs.readFileSync(path.join(process.cwd(), 'lib', 'openbot-installer.ts'), 'utf8');
  assert(/api\/openbot\/ag-ui/.test(installerAgUi), 'the managed endpoint must point at the bridge');
  // Turning the full app on makes the window prefer it, which takes the only
  // door to Cortex's own settings with it. The App Store card carries the way
  // back, on the same gear every other product has.
  const openbotMainSource = fs.readFileSync(path.join(process.cwd(), 'electron', 'openbot-main.js'), 'utf8');
  const sessionsAppSource = fs.readFileSync(path.join(process.cwd(), 'components', 'appstore', 'AppStorePanel.tsx'), 'utf8');
  assert(/openbot-open', async \(event, options\)/.test(openbotMainSource), 'the window must accept a forced surface');
  assert(/openbot\/settings/.test(openbotMainSource), 'the gear must land on the settings tab');
  assert(/openOpenbot\('dashboard'\)/.test(sessionsAppSource), 'the App Store card needs a settings button');
  ok('cli-backed coworker (ag-ui)');

  // 6c. Stop all / Start all — the whole stack, not one bot at a time.
  const shellSource = fs.readFileSync(path.join(process.cwd(), 'lib', 'openbot-shell.ts'), 'utf8');
  const stopAllScript = shellSource.slice(shellSource.indexOf('export function openbotStopAllScript'));
  assert(/docker stop \$CONTAINERS/.test(stopAllScript), 'stopping every bot must use `docker stop`, not remove anything');
  assert(!/docker (rm|volume rm)/.test(stopAllScript.slice(0, stopAllScript.indexOf('export function openbotStartAllScript'))), 'stopping the stack must never remove a container or a volume — that is what Reset and uninstall are for');
  // Both supervisors: leaving the app's running would keep every coworker's
  // browser alive behind a button that said it stopped everything.
  assert(/stop supervisor supervisor-app/.test(stopAllScript), 'both supervisors must be stopped, not just the one Cortex uses');
  const startAllScriptBegin = shellSource.indexOf('export function openbotStartAllScript');
  const startAllScript = shellSource.slice(startAllScriptBegin, shellSource.indexOf('/** Apply changed settings without a rebuild. */', startAllScriptBegin));
  assert(/COMPOSE --env-file openbot\.env up -d supervisor/.test(startAllScript), 'starting the stack must bring the supervisor back');
  assert(!/build/.test(startAllScript), 'starting the stack must never rebuild an image — that belongs to install alone');
  assert(/\/health/.test(startAllScript), 'starting the stack must wait for the supervisor to actually answer, the same way install does');

  const installerSource = fs.readFileSync(path.join(process.cwd(), 'lib', 'openbot-installer.ts'), 'utf8');
  assert(/'stack-up' \| 'stack-down'/.test(installerSource), 'stack-up and stack-down must be real op states, tracked the same way install and uninstall are');
  assert(/export function startOpenbotStackDown/.test(installerSource), 'no way to start the stop-everything op');
  assert(/export function startOpenbotStackUp/.test(installerSource), 'no way to start the start-everything op');
  /*
   * The env file is written at install time, when both keys are still empty.
   * A key obtained afterwards — which is now the normal case, since the app
   * fetches them — only reaches the container if the env is rewritten before
   * the app starts. Without this the container boots with blank credentials
   * and fails somewhere far away from the cause.
   */
  const intelUp = installerSource.slice(
    installerSource.indexOf('export function startOpenbotIntelligence'),
    installerSource.indexOf('export function stopOpenbotIntelligence'),
  );
  assert(/writeOpenbotFiles\(\)/.test(intelUp), 'the env file must be rewritten before the app starts, or a key saved after install never reaches it');
  assert(/openbotInstalledOnDisk\(\)/.test(installerSource.slice(installerSource.indexOf('export function startOpenbotStackUp'))), 'starting the stack must refuse before install exists, not fail confusingly inside a spawned script');

  const configRoute = fs.readFileSync(path.join(process.cwd(), 'app', 'api', 'appstore', 'openbot-config', 'route.ts'), 'utf8');
  assert(/'stack-down' \|\| body\?\.action === 'stack-up'/.test(configRoute), 'the API route must accept both stack actions');

  const openbotAppSource = fs.readFileSync(path.join(process.cwd(), 'components', 'openbot', 'OpenbotApp.tsx'), 'utf8');
  // Lives as the sidebar power toggle, not duplicated into the connection
  // error banner — one control for the whole stack, not two that can drift.
  assert(/Stop OpenBot/.test(openbotAppSource) && /Start OpenBot/.test(openbotAppSource), 'the dashboard has no control for the whole-stack ops');
  /*
   * A FAILED HEALTH FETCH MUST CLEAR HEALTH.
   *
   * The toggle reads "up" as `health != null`. Leaving the last good health in
   * place when the fetch failed left it saying "Running — click to stop" over
   * a banner reporting the supervisor unreachable: the one control that could
   * have fixed it was sending `stack-down` to an already-stopped stack, and
   * looked like a dead button.
   */
  const refreshCatch = openbotAppSource.slice(
    openbotAppSource.indexOf('const refresh = useCallback'),
    openbotAppSource.indexOf('setRefreshing(false)'),
  );
  assert(/setHealth\(null\)/.test(refreshCatch), 'a failed refresh must clear health, or the power toggle reports a stopped stack as running');
  ok('stop all / start all');

  // 7. The policy engine. This is the part that is wrong silently.
  const policy = await import('../lib/openbot-policy');
  const clickSubmit = {
    tool: { name: 'computer_click' },
    bot: { id: 'b1' },
    page: { url: 'https://example.com/checkout', host: 'example.com' },
    element: { ref: 'e1', role: 'button', name: 'Submit order' },
    intent: 'activate' as const,
  };

  assert(policy.evaluateActionPolicy(null, clickSubmit).allowed === false, 'an absent policy must deny');
  assert(policy.evaluateActionPolicy({ mode: 'enforce', deny: [], allow: [] }, clickSubmit).allowed === false, 'an empty allow list must permit nothing');
  assert(policy.evaluateActionPolicy(policy.DEFAULT_POLICY, clickSubmit).allowed === true, 'the shipped default should permit an ordinary click');

  // Deny beats allow, whatever order they are written in.
  const denied = policy.evaluateActionPolicy(policy.BOUNDARIES_PRESET, clickSubmit);
  assert(denied.allowed === false, 'the boundaries preset must refuse clicking Submit');
  assert(denied.source === 'deny', 'the refusal must be attributed to the deny list');
  assert(denied.forward === false, 'an enforced refusal must not forward');
  assert(denied.reason.includes('Submit order'), `the refusal must name what it refused: ${denied.reason}`);

  // The bypass this preset exists to close: refused at the button, so press Enter.
  const enter = policy.evaluateActionPolicy(policy.BOUNDARIES_PRESET, {
    tool: { name: 'computer_key' },
    bot: { id: 'b1' },
    page: { url: 'https://example.com/checkout', host: 'example.com' },
    key: 'Enter',
    intent: 'activate' as const,
  });
  assert(enter.allowed === false, 'pressing Enter must be refused by the same rule that refuses the button');

  // The regression that matters most here: cel-js THROWS on an identifier that
  // is missing from the context, and a throw denies. So a deny rule mentioning
  // `element.name` would refuse every action that has no element — navigation,
  // a file read, a shell command — and the trail would show it as a correct
  // decision. Every field must be present, empty, on every evaluation.
  const navigateUnderBoundaries = policy.evaluateActionPolicy(policy.BOUNDARIES_PRESET, {
    tool: { name: 'computer_navigate' },
    bot: { id: 'b1' },
    page: { url: 'https://example.com/', host: 'example.com' },
    intent: 'navigate' as const,
  });
  assert(
    navigateUnderBoundaries.allowed === true,
    'a deny rule about an element must not refuse actions that have no element',
  );
  const readFileUnderBoundaries = policy.evaluateActionPolicy(policy.BOUNDARIES_PRESET, {
    tool: { name: 'computer_read_file' },
    bot: { id: 'b1' },
    page: { url: '', host: '' },
    intent: 'read_file' as const,
    file: { path: 'notes.txt', name: 'notes.txt', extension: 'txt' },
  });
  assert(readFileUnderBoundaries.allowed === true, 'the boundaries preset must not block file reads');

  // Case-insensitive, so "SUBMIT" is not a way around "submit".
  const shouty = policy.evaluateActionPolicy(policy.BOUNDARIES_PRESET, {
    ...clickSubmit,
    element: { ref: 'e1', role: 'button', name: 'SUBMIT ORDER' },
  });
  assert(shouty.allowed === false, 'the substring match must be case-insensitive');

  // Fail-closed, both ways round.
  const brokenDeny = policy.evaluateActionPolicy({ mode: 'enforce', deny: ['this is not( valid'], allow: ['true'] }, clickSubmit);
  assert(brokenDeny.allowed === false, 'a broken deny rule must still deny');
  const brokenAllow = policy.evaluateActionPolicy({ mode: 'enforce', deny: [], allow: ['this is not( valid'] }, clickSubmit);
  assert(brokenAllow.allowed === false, 'a broken allow rule must not permit');
  // A rule that evaluates to a string is not an answer to "does this apply".
  const stringRule = policy.evaluateActionPolicy({ mode: 'enforce', deny: ['"Submit order"'], allow: ['true'] }, clickSubmit);
  assert(stringRule.allowed === false, 'a non-boolean deny rule must fail closed rather than be read as no match');

  // Dry run decides and records, and lets the work continue.
  const dry = policy.evaluateActionPolicy({ ...policy.BOUNDARIES_PRESET, mode: 'dry-run' }, clickSubmit);
  assert(dry.allowed === false && dry.forward === true, 'dry run must record the refusal and still forward');

  // A file rule must not be phrased as happening on a page.
  const fileDeny = policy.evaluateActionPolicy(
    { mode: 'enforce', deny: ['file.extension == "env"'], allow: ['true'] },
    {
      tool: { name: 'computer_read_file' },
      bot: { id: 'b1' },
      page: { url: '', host: '' },
      intent: 'read_file' as const,
      file: { path: 'secrets/.env', name: '.env', extension: 'env' },
    },
  );
  assert(fileDeny.allowed === false, 'a rule on file extension must apply');
  assert(fileDeny.reason.includes('secrets/.env'), 'a file refusal must name the file');
  assert(!fileDeny.reason.includes(' on '), `a file refusal must not be phrased as happening on a page: ${fileDeny.reason}`);
  ok('policy engine');

  // 8. Policy storage rejects what it cannot evaluate.
  let rejected = false;
  try { policy.savePolicy({ mode: 'enforce', deny: ['nope('], allow: ['true'] }); } catch { rejected = true; }
  assert(rejected, 'an unparseable rule must be refused at save time, not discovered at the next action');
  const stored = policy.savePolicy(policy.BOUNDARIES_PRESET);
  assert(stored.deny.length === 1, 'the stored policy did not round-trip');
  assert(policy.loadPolicy().deny[0] === policy.BOUNDARIES_PRESET.deny[0], 'the policy did not reload');
  ok('policy storage');

  // 9. The audit trail records what it should and nothing it should not.
  const audit = await import('../lib/openbot-audit');
  audit.appendAudit({ event: 'secret.supplied', botId: 'b1', characters: 'hunter2'.length });
  audit.appendAudit({ event: 'action.refused', botId: 'b1', actor: 'session', tool: 'computer_click', matched: 'x', source: 'deny', mode: 'enforce' });
  const rows = audit.readAudit(10);
  assert(rows.length === 2, `expected two audit rows, got ${rows.length}`);
  assert(rows[0].event === 'action.refused', 'the trail must read newest first');
  assert(rows[0].actor === 'session', 'provenance must be recorded');
  const raw = fs.readFileSync(path.join(root, 'openbot', 'data', 'audit.jsonl'), 'utf8');
  assert(!raw.includes('hunter2'), 'a secret value reached the audit trail');
  assert(raw.includes('"characters":7'), 'the trail must record a secret’s length');
  ok('audit trail');

  // 10. Bot ids are the supervisor's security boundary, applied before they get there.
  const client = await import('../lib/openbot-client');
  for (const bad of ['../evil', 'has space', 'colon:tag', '', 'a'.repeat(65), '-leading']) {
    assert(!client.isPlainBotId(bad), `\`${bad}\` must not be accepted as a bot id`);
  }
  for (const good of ['research-bot', 'b1', 'A_b-2']) {
    assert(client.isPlainBotId(good), `\`${good}\` should be a usable bot id`);
  }
  assert(client.isActionName('click') && !client.isActionName('rm'), 'the action allowlist is not closed');
  // `read` is what the address bar uses to know where a bot is. `snapshot`
  // answers the same question but stamps every element on the page, which
  // invalidates refs the bot is holding — so it must not be the substitute.
  assert(client.isActionName('read'), 'the address bar needs a read action that does not mutate the page');
  ok('bot id and action allowlists');

  // 10b. The dashboard must be able to send a bot somewhere.
  //
  // It could not, and that is what made a fresh bot look broken: a blank white
  // browser, no address bar, and the only route to a page was asking a session
  // to call the MCP tool. Both halves are asserted — the control, and the
  // sentence that explains the white.
  const screen = fs.readFileSync(path.join(process.cwd(), 'components', 'openbot', 'OpenbotApp.tsx'), 'utf8');
  assert(/Open a page in this bot/.test(screen), 'the live screen has no address bar');
  assert(/about:blank/.test(screen), 'nothing explains a blank browser, which renders as an all-white stream');
  // Navigating is refused outright while a person holds the wheel, so the
  // address bar hands it back and takes it again. Both handovers are audited;
  // doing it without the release would simply fail with "a person is driving".
  assert(/action: 'release'/.test(screen) && /action: 'take'/.test(screen), 'opening a page while driving will be refused');
  // Enter, handled outright. Left to the form's implicit submission it did
  // nothing: the keydown arrived unprevented and the submit button was enabled,
  // and still no submit event fired.
  assert(/event\.key !== 'Enter'/.test(screen), 'Enter in the address bar must be handled, not left to implicit submission');
  // The reason a page failed lives in `result.error`. Reading only `error`
  // turned a mistyped host into "That request failed (502)" while
  // ERR_NAME_NOT_RESOLVED sat one field away.
  // Lives in the shared api() helper now, which both surfaces call.
  const sharedApi = fs.readFileSync(path.join(process.cwd(), 'components', 'openbot', 'lib', 'openbot-api.ts'), 'utf8');
  assert(/body\?\.result\?\.error/.test(sharedApi), 'a failed action must report what the computer said, not its status code');

  // The live screen must not swallow keys meant for this app's own fields.
  //
  // Upstream listens on `window` and calls preventDefault on every keydown
  // while driving, which is right for a full-screen takeover with no inputs of
  // its own. Here the address bar shares the page: without the guard, every
  // character typed into it went to the bot's browser instead and the field
  // looked broken.
  const live = fs.readFileSync(path.join(process.cwd(), 'components', 'openbot', 'computer', 'live-screen.tsx'), 'utf8');
  assert(/typingInThisApp/.test(live), 'the live screen will swallow keystrokes meant for the address bar');
  const guarded = live.split('typingInThisApp()').length - 1;
  // keydown, keyup and paste. A guard on two of the three still breaks typing.
  assert(guarded >= 3, `every input path must be guarded; found ${guarded} call sites`);
  ok('the dashboard can drive a bot');

  // 11. The dashboard reads the control state by the names the computer
  // actually uses. The first version invented `humanHasControl` and
  // `helpRequested`: taking the wheel worked, the state came back, and the
  // button never changed, because nothing errors when you read a field that is
  // not there. Asserted against upstream's own names.
  const liveScreen = fs.readFileSync(path.join(process.cwd(), 'components', 'openbot', 'OpenbotApp.tsx'), 'utf8');
  assert(/control\.holder === 'human'/.test(liveScreen), 'the wheel must be read from `holder`, which is what the computer returns');
  assert(/control\.requested/.test(liveScreen), 'a help request must be read from `requested`');
  assert(/control\.secretWanted/.test(liveScreen), 'a pending secret must be read from `secretWanted`');
  // Reads, not mentions: the comment above the type names the wrong fields on
  // purpose, so that the next person knows what the bug looked like.
  assert(!/control\.(humanHasControl|helpRequested)/.test(liveScreen), 'the dashboard is reading control fields the computer never sends');
  ok('control state field names');

  // 12. The scoped Tailwind build. Every assertion here is a bug that was hit
  // for real while porting OpenBot's own screens, and every one of them fails
  // silently — a page that renders, with something quietly not applied.
  const tailwindSource = fs.readFileSync(path.join(process.cwd(), 'styles', 'openbot.css'), 'utf8');
  const generatedPath = path.join(process.cwd(), 'app', 'openbot.generated.css');
  const generated = fs.readFileSync(generatedPath, 'utf8');

  // (a) The stylesheet must be imported by the OpenBot layout and NOTHING else.
  // Everything below depends on it loading on /openbot alone: it puts tokens on
  // `:root` and utilities outside any layer, neither of which is safe app-wide.
  const importers = listFiles(process.cwd())
    // An actual import statement, not any mention — this file names it too.
    .filter((file) => /\.tsx?$/.test(file) && /^import\s+['"][^'"]*openbot\.generated\.css['"]/m.test(fs.readFileSync(file, 'utf8')));
  assert(importers.length === 1, `openbot.generated.css must be imported once; found ${importers.length}`);
  assert(importers[0].endsWith(path.join('app', 'openbot', 'layout.tsx')), `imported from ${importers[0]}, not the OpenBot layout`);

  // (b) Utilities must NOT be layered. app/globals.css carries an unlayered
  // `* { margin: 0; padding: 0 }`, and an unlayered rule beats a layered one at
  // any specificity — with `layer(utilities)` the dashboard rendered with
  // max-w-5xl applied and mx-auto and px-4 dropped.
  assert(!/@layer utilities/.test(generated), 'utilities are layered again; the global `*` reset will beat them');
  assert(/max-w-5xl/.test(generated), 'no utilities were emitted at all — check the @source paths');

  // (c) Tokens must be on `:root`, not on `.openbot-root`. Base UI portals a
  // dialog to document.body, outside the dashboard element, so a scoped token
  // left `bg-popover` resolving to nothing and the reset confirmation rendered
  // transparent.
  assert(/^:root \{/m.test(tailwindSource), 'tokens must sit on :root or portalled dialogs render transparent');

  // (d) `:root` is only safe because these names are Cortex-free. globals.css
  // namespaces its own variables `--cortex-*`; the day one of these appears
  // there, this stops being safe and this assertion is how anybody finds out.
  const globals = fs.readFileSync(path.join(process.cwd(), 'app', 'globals.css'), 'utf8');
  const tokenNames = [...tailwindSource.matchAll(/^\s{2}(--[a-z-]+):/gm)].map((match) => match[1]);
  assert(tokenNames.length > 10, 'no tokens found in styles/openbot.css');
  for (const token of new Set(tokenNames)) {
    assert(!new RegExp(`^\\s*${token}:`, 'm').test(globals), `${token} is now declared in globals.css too; the :root scope is no longer safe`);
  }

  // (e) The checked-in build must match its source. It is generated by a
  // separate CLI rather than by Next's pipeline, so nothing else would notice a
  // component edited without a rebuild.
  const rebuilt = path.join(os.tmpdir(), `openbot-css-${process.pid}.css`);
  const build = spawnSync(
    path.join(process.cwd(), 'node_modules', '.bin', 'tailwindcss'),
    ['-i', 'styles/openbot.css', '-o', rebuilt, '--minify'],
    { encoding: 'utf8' },
  );
  assert(build.status === 0, `the Tailwind build failed: ${build.stderr}`);
  const fresh = fs.readFileSync(rebuilt, 'utf8');
  fs.rmSync(rebuilt, { force: true });
  assert(fresh === generated, 'app/openbot.generated.css is stale — run `npm run build:openbot-css`');
  // (f) `dark:` must follow Cortex's theme, not the operating system's.
  // Tailwind's default variant is `prefers-color-scheme`, and the tokens here
  // are dark unless `.theme-light` says otherwise — so without a custom variant
  // a light-mode Mac paints the dark palette with every `dark:` utility inert.
  assert(/@custom-variant dark/.test(tailwindSource), 'dark: has no custom variant, so it falls back to the OS setting');
  assert(!/prefers-color-scheme/.test(generated), 'the build still keys dark: off the OS rather than off .theme-light');

  // (g) The two facts that make this look like upstream rather than merely
  // work: their face and their root size. Both were measured against the live
  // OpenBot app (Inter Variable, html 15px) and both fail silently — a woff2
  // that never got copied into public/ falls back to the system face, and a
  // missing root rule leaves every rem-based utility ~7% too large. Nothing
  // else in this suite would notice either.
  for (const subset of ['latin', 'latin-ext', 'vietnamese']) {
    const file = `inter-${subset}-wght-normal.woff2`;
    assert(tailwindSource.includes(`/fonts/${file}`), `styles/openbot.css no longer loads ${file}`);
    assert(
      fs.existsSync(path.join(process.cwd(), 'public', 'fonts', file)),
      `public/fonts/${file} is missing, so Inter falls back to the system face`,
    );
  }
  assert(/html\.openbot-surface\s*\{[^}]*font-size:\s*15px/.test(tailwindSource), "upstream's 15px root is gone; every rem utility is now larger than theirs");
  // The class is what keeps that 15px off the rest of Cortex. Added on mount
  // and removed on unmount, or a client-side navigation away from the
  // dashboard leaves the whole app rescaled.
  const openbotLayout = fs.readFileSync(path.join(process.cwd(), 'app', 'openbot', 'layout.tsx'), 'utf8');
  assert(/classList\.add\('openbot-surface'\)/.test(openbotLayout), 'the dashboard layout no longer marks <html>, so the 15px root never applies');
  assert(/classList\.remove\('openbot-surface'\)/.test(openbotLayout), 'the mark is never removed, so leaving the dashboard rescales the rest of Cortex');
  ok('scoped tailwind build');

  // 13. The bridge from the dashboard to the workspace chat carries a bot id
  // and nothing else. The dashboard has no chat of its own on purpose, and this
  // is the seam that keeps it that way — a seam that grew a message parameter
  // would be a seam that lets that window put words in a session.
  const openbotPreload = fs.readFileSync(path.join(process.cwd(), 'electron', 'openbot-preload.js'), 'utf8');
  assert(/askAboutBot: \(botId\) =>/.test(openbotPreload), 'the ask bridge must take a bot id');
  // The exposed object itself, not the file: the comment above it names the
  // things this must never carry, which is exactly why it is worth writing down.
  const exposed = openbotPreload.match(/exposeInMainWorld\('cortexOpenbot',\s*\{([\s\S]*?)\}\);/)?.[1] ?? '';
  assert(exposed.length > 0, 'the dashboard preload exposes nothing to the page');
  assert(!/message|text|prompt|command/i.test(exposed), 'the ask bridge must carry nothing but a bot id');
  const openbotMain = fs.readFileSync(path.join(process.cwd(), 'electron', 'openbot-main.js'), 'utf8');
  assert(/OPENBOT_ASK_FORBIDDEN/.test(openbotMain), 'only the OpenBot window may ask the workspace to open a chat');
  assert(/\[A-Za-z0-9\]\[A-Za-z0-9_-\]\{0,63\}/.test(openbotMain), 'the bot id must be validated before it reaches a renderer');
  const sessionsApp = fs.readFileSync(path.join(process.cwd(), 'components', 'SessionsApp.tsx'), 'utf8');
  assert(/openbot\?\.onAsk/.test(sessionsApp), 'the workspace must subscribe to the ask event');
  const askFlow = sessionsApp.slice(
    sessionsApp.indexOf('const openOpenbotSession'),
    sessionsApp.indexOf('const updateConversationImport'),
  );
  assert(askFlow.includes('openbot?.onAsk'), 'could not isolate the ask flow to check it');
  assert(/initialComposerText/.test(askFlow), 'the ask must open a draft rather than send anything');
  ok('ask-about-bot bridge');

  // 14. Session workspace and sidebar identity — Cortex Builder's own trick
  // (a session rooted at a real, recognisable place on disk gets a badge and a
  // free system-prompt reminder, just from its cwd) applied to OpenBot.
  const workspace = await import('../lib/openbot-workspace');
  const paths = await import('../lib/paths');

  // A bot folder must be a SIBLING of OPENBOT_DIR, never nested inside it:
  // OPENBOT_DIR already holds repo/ and data/, and a bot literally named
  // "repo" or "data" would collide with the installer's own state if bot
  // folders lived alongside them.
  assert(
    !paths.OPENBOT_SESSIONS_DIR.startsWith(paths.OPENBOT_DIR + path.sep) && paths.OPENBOT_SESSIONS_DIR !== paths.OPENBOT_DIR,
    'the sessions directory must not be nested inside the OpenBot install directory',
  );

  // Bot id validation is shared logic, applied here rather than only at the
  // supervisor boundary — a bad id must never reach fs.mkdirSync at all.
  for (const bad of ['../evil', 'has space', '', 'a'.repeat(65), '-leading']) {
    assert(!workspace.isPlainBotId(bad), `\`${bad}\` must not be accepted as a bot id`);
    let rejected = false;
    try { workspace.openbotSessionCwd(bad); } catch { rejected = true; }
    assert(rejected, `openbotSessionCwd must refuse \`${bad}\``);
  }

  const testBotId = 'verify-bot';
  const testCwd = workspace.ensureOpenbotSessionWorkspace(testBotId);
  assert(testCwd === path.join(paths.OPENBOT_SESSIONS_DIR, testBotId), `unexpected workspace path ${testCwd}`);
  assert(fs.existsSync(testCwd) && fs.statSync(testCwd).isDirectory(), 'the workspace directory was not created');
  assert(fs.existsSync(path.join(testCwd, 'README.md')), 'the workspace has no human-readable marker');
  // Idempotent: asking twice must not throw or duplicate anything odd.
  workspace.ensureOpenbotSessionWorkspace(testBotId);

  assert(workspace.openbotBotIdForCwd(testCwd) === testBotId, 'the bot id could not be recovered from its own workspace cwd');
  assert(workspace.openbotBotIdForCwd(paths.OPENBOT_SESSIONS_DIR) === null, 'the sessions root itself is not one bot\'s workspace');
  assert(workspace.openbotBotIdForCwd(path.join(testCwd, 'nested', 'deeper')) === null, 'a cwd nested below a bot folder must not resolve to that bot');
  assert(workspace.openbotBotIdForCwd('/some/unrelated/path') === null, 'an unrelated cwd must not resolve to any bot');
  assert(workspace.openbotBotIdForCwd(null) === null, 'a null cwd must not throw');

  const hint = workspace.openbotWorkspaceSystemPromptHint(testCwd);
  assert(hint !== null, 'a session rooted in a bot workspace must get the tool-steering hint');
  assert(hint!.includes(testBotId), 'the hint must name which bot the session is about');
  assert(/openbot_open_page|openbot_\*/.test(hint!), 'the hint must point at the openbot_* tools by name');
  // The regression this whole mechanism exists to close: a model reached for
  // Cortex's own browser tools when asked to act "for the bot". The hint must
  // name them and say not to use them, not just describe the bot in general.
  assert(/browser_navigate/.test(hint!) && /do not use/i.test(hint!), 'the hint must explicitly warn against Cortex\'s own browser tools by name');
  assert(workspace.openbotWorkspaceSystemPromptHint('/some/unrelated/path') === null, 'the hint must not fire outside a bot workspace');
  fs.rmSync(testCwd, { recursive: true, force: true });

  // Both the session-creation route and the per-turn continuation route must
  // wire the hint in — creation alone would mean a resumed or long-running
  // conversation stops being reminded after its first message.
  const newSessionRoute = fs.readFileSync(path.join(process.cwd(), 'app', 'api', 'session', 'new', 'route.ts'), 'utf8');
  assert(/openbotWorkspaceSystemPromptHint/.test(newSessionRoute), 'session creation must apply the openbot workspace hint');
  // An openbot-session cwd must be creatable here too, the same way the
  // app-managed default directory always has been — this is what lets "Ask
  // about this bot" hand over a cwd that does not exist yet instead of
  // waiting on a separate prep call first.
  assert(/ensureOpenbotSessionWorkspace/.test(newSessionRoute), 'session creation must ensure an openbot-session cwd exists, not just the default directory');
  assert(/openbotBotIdForCwd\(cwd\)/.test(newSessionRoute), 'session creation must recognise an openbot-session cwd to know it can create it');
  const turnRoute = fs.readFileSync(path.join(process.cwd(), 'app', 'api', 'session', '[slug]', '[sessionId]', 'route.ts'), 'utf8');
  assert(/openbotWorkspaceSystemPromptHint/.test(turnRoute), 'every turn, not just the first, must reapply the openbot workspace hint');

  // "Ask about this bot" must open the draft with the cwd it was handed, not
  // fetch a prep route first — that round trip (through a Next process that
  // may still be compiling the route) was the actual delay users saw clicking
  // it, for a call that only ever did path arithmetic and an mkdir neither
  // needed to happen before the draft appeared. The directory is instead
  // ensured lazily inside /api/session/new, on the first real message.
  assert(!/\/api\/openbot\/session-workspace/.test(sessionsApp), 'the ask flow must not fetch a prep route before opening the draft');
  assert(!fs.existsSync(path.join(process.cwd(), 'app', 'api', 'openbot', 'session-workspace', 'route.ts')), 'the now-unused session-workspace route must be removed, not left dead');
  assert(/openOpenbotSession\(botId, cwd\)/.test(sessionsApp), 'the ask handler must open the draft with the cwd it was already given');
  // Focusing the workspace window is not enough if a modal is sitting on top
  // of it — the App Store is exactly how somebody reaches "Ask about this
  // bot" in the first place, so it must not still be covering the session it
  // just opened.
  const openbotSessionStart = sessionsApp.indexOf('const openOpenbotSession = useCallback');
  const openbotSessionFn = sessionsApp.slice(
    openbotSessionStart,
    sessionsApp.indexOf('}, [provider, openAgentDraft]);', openbotSessionStart),
  );
  assert(/setAppStoreOpen\(false\)/.test(openbotSessionFn), 'opening a bot session must close the App Store modal');
  assert(openbotMain.includes('mainWindow.webContents.send(\'openbot:ask\', { botId, cwd:'), 'the main process must compute and send the cwd, not just the bot id');

  // The sidebar badge is owned by the extracted ProjectGroup; SessionsApp
  // carries only the product-state glue. Keep the verifier aligned with that
  // component boundary instead of forcing the implementation back into the
  // coordinator.
  const projectGroup = fs.readFileSync(path.join(process.cwd(), 'components', 'session-workspace', 'ProjectGroup.tsx'), 'utf8');
  assert(/function isOpenbotWorkspaceProject/.test(projectGroup), 'the sidebar workspace detector is missing');
  assert(/showOpenbotWorkspace/.test(sessionsApp) && /onOpenOpenbot/.test(sessionsApp), 'the coordinator badge glue is missing');
  assert(/showOpenbotWorkspace/.test(projectGroup) && /onOpenOpenbot/.test(projectGroup), 'the ProjectGroup badge props are missing');
  assert(/className="openbot-project-badge"/.test(projectGroup), 'the badge itself is not rendered');
  const badgeCss = fs.readFileSync(path.join(process.cwd(), 'app', 'globals.css'), 'utf8');
  assert(/\.openbot-project-badge\s*\{/.test(badgeCss), 'the badge has no CSS');
  // Beside a long project label the badge was the only flex item that could
  // give, so it squashed from a circle into an oval. Its width is a starting
  // size, not a floor, unless it says so.
  const badgeRule = badgeCss.slice(badgeCss.indexOf('.openbot-project-badge {'));
  assert(/flex:\s*none/.test(badgeRule.slice(0, badgeRule.indexOf('}'))), 'the badge must not shrink beside a long project label');
  // Which bot a session is about, on the item itself — the group label
  // carries the same information but truncates in a narrow sidebar.
  assert(/const openbotBotId = isOpenbotWorkspace/.test(projectGroup), 'the bot id must be derived for the session list to show it');
  assert(/session-openbot-tag/.test(projectGroup) && /session-openbot-tag/.test(badgeCss), 'each session item must show which bot it is about');
  // Caught in passing while adding the badge: PRODUCT_ICON_TONES names
  // OpenBot's App Store card tone 'tone-blue', but the CSS rule for it was
  // never written, so the card silently fell back to the generic .app tone.
  assert(/\.appstore-card-icon\.tone-blue\s*\{/.test(badgeCss), 'OpenBot\'s App Store card tone (tone-blue) has no CSS rule');
  ok('session workspace and sidebar identity');

  // 15. The MCP bridge speaks the protocol and holds no container credential.
  const bridgeSource = fs.readFileSync(mcpServer, 'utf8');
  assert(!/COMPUTER_TOKEN|SUPERVISOR_TOKEN/.test(bridgeSource), 'the MCP bridge must hold no container or supervisor token');
  assert(/\/api\/openbot\/act/.test(bridgeSource), 'the MCP bridge must go through the gateway');
  const tools = await listBridgeTools(mcpServer);
  assert(tools.length >= 15, `expected the bridge to publish its full tool set, got ${tools.length}`);
  for (const expected of ['openbot_list_bots', 'openbot_start_bot', 'openbot_open_page', 'openbot_page_elements', 'openbot_click', 'openbot_read_file', 'openbot_run_command']) {
    assert(tools.some((tool) => tool.name === expected), `the bridge is missing ${expected}`);
  }
  const reset = tools.find((tool) => tool.name === 'openbot_reset_bot');
  assert(reset && /DESTRUCTIVE/.test(reset.description), 'the reset tool must warn that it destroys logins and files');

  // A non-2xx from /api/openbot/act with an `ok` field is a decision, not a
  // transport failure — request() must return it rather than throw, so
  // callTool() can read what actually happened.
  assert(/typeof body\?\.ok !== 'boolean'/.test(bridgeSource), 'a policy refusal or computer failure must not be thrown as a generic transport error');
  // `decision.reason` explains the policy's decision whether it was allow or
  // deny, so an action the policy allowed but that failed downstream — write_file
  // hitting a computer that answered an error — reported "Permitted by policy."
  // as if that were why nothing happened. Real failures must read `result`.
  assert(/decision\?\.forward === false/.test(bridgeSource), 'only a real refusal (forward === false) may report decision.reason as why nothing happened');
  assert(/result\.error \|\| result\.message/.test(bridgeSource), 'a downstream failure must report what the computer said, not the policy\'s allow reason');

  /*
   * NO TOOL MAY BE NAMED FOR THE GENERIC CAPABILITY.
   *
   * These were `browser_navigate`, `browser_click`, `shell`. Cortex publishes
   * its own `browser_navigate`, `browser_read`, `browser_act` and
   * `browser_command` for the internal browser, so asked to open a page in a
   * bot, a model called the host's browser instead: the site rendered in the
   * side panel and the bot never moved. Nothing failed, which is what made it
   * hard to see.
   *
   * Checked against the real catalogue rather than a remembered list, so a tool
   * added to either server later cannot quietly re-create the collision.
   */
  const cortexMcp = fs.readFileSync(path.join(process.cwd(), 'scripts', 'cortex-mcp', 'server.mjs'), 'utf8');
  const cortexTools = new Set([...cortexMcp.matchAll(/name: '([a-z0-9_]+)'/g)].map((match) => match[1]));
  assert(cortexTools.size > 5, 'could not read the Cortex MCP catalogue to compare against');
  for (const tool of tools) {
    assert(!cortexTools.has(tool.name), `${tool.name} collides with a Cortex tool of the same name`);
    assert(tool.name.startsWith('openbot_'), `${tool.name} is not namespaced; it will compete with the host's own tools`);
  }
  ok('mcp bridge');

  // 16. The computer's file API doesn't call things what this codebase (and the
  // MCP tool schema a model reads) calls them — a write wants `contents`, a
  // read answers with `text`, a listing's entries carry `kind`, not `type`.
  // act() is where that gets translated; if the translation regresses, a
  // write silently 400s and a read comes back with no content, exactly as
  // happened live before this was caught.
  const clientSource = fs.readFileSync(path.join(process.cwd(), 'lib', 'openbot-client.ts'), 'utf8');
  assert(/contents: content/.test(clientSource), 'a write must translate `content` to the computer\'s `contents` field');
  assert(/result\.text/.test(clientSource), 'a read must translate the computer\'s `text` field to `content`');
  assert(/entry\.kind === 'folder'/.test(clientSource), 'a listing must translate the computer\'s `kind` field to `type`');

  const zipSource = fs.readFileSync(path.join(process.cwd(), 'components', 'openbot', 'lib', 'zip.ts'), 'utf8');
  const { buildZip } = await import(path.join(process.cwd(), 'components', 'openbot', 'lib', 'zip.ts'));
  const zipBlob: Blob = buildZip([
    { path: 'a.txt', content: 'hello' },
    { path: 'sub/b.md', content: '# heading\n' },
  ]);
  const zipBytes = new Uint8Array(await zipBlob.arrayBuffer());
  const zipView = new DataView(zipBytes.buffer);
  assert(zipView.getUint32(0, true) === 0x04034b50, 'a zip must start with a local file header signature');
  const endSig = zipBytes.slice(-22);
  const endView = new DataView(endSig.buffer, endSig.byteOffset);
  assert(endView.getUint32(0, true) === 0x06054b50, 'a zip must end with the end-of-central-directory record');
  assert(endView.getUint16(10, true) === 2, 'the end record must count both entries');
  const text = new TextDecoder().decode(zipBytes);
  assert(text.includes('a.txt') && text.includes('sub/b.md'), 'entry names must be readable in the zip bytes');
  assert(!/JSZip|jszip|adm-zip/.test(zipSource), 'the zip writer must stay dependency-free for a folder this small');
  ok('zip download');

  console.log(`\nOpenBot App Store verification passed (${checks.length} groups):`);
  for (const check of checks) console.log(`  ✓ ${check}`);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

/** Drive the stdio bridge far enough to read its catalogue. */
async function listBridgeTools(serverPath: string): Promise<Array<{ name: string; description: string }>> {
  return await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [serverPath], {
      // A URL it will never call: tools/list is answered from the static
      // catalogue, so this proves the handshake without a Cortex server.
      env: { ...process.env, CORTEX_OPENBOT_BRIDGE_URL: 'http://127.0.0.1:1' },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let buffer = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('the MCP bridge did not answer tools/list within 10 seconds'));
    }, 10_000);
    child.stdout.on('data', (chunk) => {
      buffer += chunk.toString();
      for (const line of buffer.split('\n')) {
        if (!line.trim()) continue;
        let message: { id?: number; result?: { tools?: Array<{ name: string; description: string }> } };
        try { message = JSON.parse(line); } catch { continue; }
        if (message.id === 2 && message.result?.tools) {
          clearTimeout(timer);
          child.kill();
          resolve(message.result.tools);
          return;
        }
      }
    });
    child.on('error', reject);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })}\n`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })}\n`);
  });
}
