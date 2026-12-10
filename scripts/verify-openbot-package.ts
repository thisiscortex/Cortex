import { execFileSync, spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

/**
 * Install the REAL OpenBot package through the engine, without Docker.
 *
 * The hermetic counterpart is `verify:appstore-engine`, which proves the engine
 * against a fixture. This proves the fixture is not the only thing the engine
 * can install: it runs the actual manifest, the actual compose file and the
 * actual tenant package from the app's own repository. Only the two commands
 * that need a daemon are stubbed.
 *
 *   CORTEX_APP_SOURCE_OPENBOT=/path/to/cortex-app-openbot bun run verify:openbot-package
 */

const PACKAGE_DIR = process.env.CORTEX_APP_SOURCE_OPENBOT;

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-openbot-package-'));
process.env.CORTEX_APPS_ROOT = path.join(root, 'apps');

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

interface Call { command: string; args: string[]; env?: Record<string, string> }

async function main(): Promise<void> {
  if (!PACKAGE_DIR) {
    throw new Error(
      'Set CORTEX_APP_SOURCE_OPENBOT to a checkout of thisiscortex/cortex-app-openbot, then run this again.',
    );
  }

  const { readCortexAppManifest } = await import('../lib/appstore/manifest');
  const engine = await import('../lib/appstore/engine');
  const { appPaths } = await import('../lib/appstore/paths');
  const { readJsonFile } = await import('../lib/appstore/fs');

  const manifest = readCortexAppManifest(path.join(PACKAGE_DIR, 'cortex-app.json'));
  assert(manifest, `${PACKAGE_DIR} has no valid cortex-app.json.`);
  assert(manifest.id === 'openbot', `That package declares "${manifest.id}", not openbot.`);

  // The pin must still be the one Cortex ships, or the two describe different
  // builds of OpenBot.
  const shellSource = fs.readFileSync(path.join(process.cwd(), 'lib', 'openbot-shell.ts'), 'utf8');
  const shippedCommit = shellSource.match(/OPENBOT_PINNED_COMMIT = '([0-9a-f]{40})'/)?.[1];
  assert(
    manifest.install.sources[0]?.commit === shippedCommit,
    `The package pins ${manifest.install.sources[0]?.commit}, but Cortex ships ${shippedCommit}.`,
  );

  const paths = appPaths('openbot');

  /** Install with a given settings file, capturing what the engine ran. */
  const install = async (settings: Record<string, unknown>) => {
    fs.rmSync(paths.root, { recursive: true, force: true });
    fs.mkdirSync(paths.root, { recursive: true });
    fs.writeFileSync(paths.settingsFile, JSON.stringify(settings, null, 2));
    const calls: Call[] = [];
    const state = await engine.installApp({
      manifest,
      packageDir: PACKAGE_DIR,
      bindings: {
        run: async (command, args, options) => {
          calls.push({ command, args: [...args], env: options.env });
          return { code: 0, stdout: `${command} 99.0.0`, stderr: '' };
        },
        // Stands in for the upstream clone, writing only what the compose
        // file's build contexts actually reference.
        fetchSource: async ({ destination }) => {
          for (const dir of ['supervisor', 'agent-computer']) {
            fs.mkdirSync(path.join(destination, dir), { recursive: true });
            fs.writeFileSync(path.join(destination, dir, 'Dockerfile'), 'FROM scratch\n');
          }
          fs.writeFileSync(path.join(destination, 'Dockerfile'), 'FROM scratch\n');
        },
        isPortFree: async () => true,
        httpProbe: async () => 200,
        health: { timeoutMs: 50, intervalMs: 1, sleep: async () => {} },
      },
    });
    return { state, calls, compose: calls.find((call) => call.args[0] === 'compose')! };
  };

  // ---------------------------------------------------------------------------
  // Without CopilotKit credentials: the full app is behind a compose profile and
  // must not be started — nor waited for. Waiting for a container that was
  // correctly absent is how this failed the first time it was run for real.
  // ---------------------------------------------------------------------------
  const base = await install({ namespace: 'cortexopenbot', memoryBytes: 2147483648 });
  assert(base.state.status === 'installed', `The real package must install, got ${base.state.status}.`);
  assert(
    !base.compose.args.includes('--profile'),
    `No profile is active without credentials. Saw: ${base.compose.args.join(' ')}`,
  );
  assert(base.state.ports.supervisor === 4500, `The supervisor is always supervised. Saw: ${JSON.stringify(base.state.ports)}`);
  assert(
    base.state.ports.app === undefined,
    'A service behind an inactive profile must not be given a port.',
  );

  // The compose project must be namespaced. Unprefixed it equals the legacy
  // installer's project — which is named after the product — and `down -v` on
  // that name destroys a stack the user is still running.
  const project = base.compose.args[base.compose.args.indexOf('-p') + 1];
  assert(project === 'cortexapp-openbot', `The compose project must be namespaced. Saw: ${project}`);

  // ---------------------------------------------------------------------------
  // With credentials: the profile turns on, and the app joins the stack.
  // ---------------------------------------------------------------------------
  const full = await install({
    namespace: 'cortexopenbot',
    memoryBytes: 2147483648,
    intelligenceApiKey: 'ck-test',
    modelApiKey: 'sk-test',
    managedAgentAgUiUrl: 'http://host.docker.internal:3000/api/openbot/agent',
  });
  assert(
    full.compose.args.join(' ').includes('--profile intelligence'),
    `Credentials must switch the profile on. Saw: ${full.compose.args.join(' ')}`,
  );
  assert(full.state.ports.app === 3001, `The app is supervised once its profile is active. Saw: ${JSON.stringify(full.state.ports)}`);
  assert(full.compose.env?.OPENAI_API_KEY === 'sk-test', 'A settings value reaches the stack.');

  // ---------------------------------------------------------------------------
  // Layout the compose file depends on.
  // ---------------------------------------------------------------------------
  const compose = fs.readFileSync(path.join(paths.current, 'deploy', 'compose.yaml'), 'utf8');
  for (const context of compose.matchAll(/context:\s*\.\/(\S+)/g)) {
    assert(
      fs.existsSync(path.join(paths.current, context[1]!)),
      `The compose file builds from ./${context[1]}, which the install does not contain.`,
    );
  }
  assert(
    !/^\s*env_file:/m.test(compose),
    'The compose file declares env_file, but nothing generates that file any more.',
  );
  assert(
    compose.includes('${CORTEX_APP_DATA_DIR}/tenant'),
    'The tenant package must be mounted from the app data directory.',
  );
  const tenant = fs.readdirSync(path.join(paths.data, 'tenant')).sort();
  assert(
    tenant.join(',') === 'agents.yaml,brand.yaml,channels.yaml,knowledge.yaml,model.yaml',
    `All five tenant files must be materialised. Saw: ${tenant.join(',')}`,
  );

  // A variable written WITHOUT a default becomes an empty string when nothing
  // supplies it, and the stack then fails somewhere far less legible. One with
  // `:-default` is an intentional override hook and needs no supplier.
  const required = new Set([...compose.matchAll(/\$\{([A-Z][A-Z0-9_]*)\}/g)].map((m) => m[1]!));
  const optional = new Set([...compose.matchAll(/\$\{([A-Z][A-Z0-9_]*):?[-?][^}]*\}/g)].map((m) => m[1]!));
  assert(required.size + optional.size >= 5, `This check is worthless if it reads nothing. Found: ${[...required, ...optional].join(', ')}`);
  const supplied = new Set(Object.keys(full.compose.env ?? {}));
  const missing = [...required].filter((name) => !supplied.has(name));
  assert(missing.length === 0, `The compose file reads ${missing.join(', ')} with no default, but the engine never supplies them.`);

  // The settings mapping has to name keys the schema declares, or a value would
  // be plumbed all the way to a container and always be empty.
  const schema = JSON.parse(
    fs.readFileSync(path.join(PACKAGE_DIR, 'cortex', 'settings.schema.json'), 'utf8'),
  ) as { properties: Record<string, unknown> };
  for (const [name, key] of Object.entries(manifest.install.compose?.settingsEnv ?? {})) {
    assert(key in schema.properties, `settingsEnv maps ${name} to "${key}", which the settings schema does not declare.`);
    assert(supplied.has(name), `settingsEnv declares ${name}, but the engine did not supply it.`);
  }
  for (const [profile, key] of Object.entries(manifest.install.compose?.profiles ?? {})) {
    assert(key in schema.properties, `The "${profile}" profile is switched by "${key}", which the settings schema does not declare.`);
  }

  const settings = readJsonFile<Record<string, string>>(paths.settingsFile) ?? {};
  for (const secret of manifest.install.secrets) {
    assert(typeof settings[secret.name] === 'string', `${secret.name} must be generated.`);
    assert(!compose.includes(settings[secret.name]!), `${secret.name} must never reach the install directory.`);
  }

  // ---------------------------------------------------------------------------
  // With Docker present, let compose itself judge the file.
  // ---------------------------------------------------------------------------
  if (spawnSync('docker', ['compose', 'version'], { stdio: 'ignore' }).status === 0) {
    const upIndex = full.compose.args.indexOf('up');
    let resolved: string;
    try {
      resolved = execFileSync('docker', [...full.compose.args.slice(0, upIndex), 'config'], {
        env: { ...process.env, ...full.compose.env },
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      const detail = ((error as { stderr?: Buffer }).stderr ?? Buffer.from('')).toString().trim();
      throw new Error(`docker compose config failed: ${detail.slice(0, 600)}`);
    }

    assert(/^name: cortexapp-openbot$/m.test(resolved), `Saw: ${resolved.split('\n')[0]}`);
    assert(
      /^\s{2}openbot-app:$/m.test(resolved),
      'With the profile active, the full app must be part of the resolved stack.',
    );

    // The supervisor creates bot containers from COMPUTER_IMAGE, so that tag has
    // to be the one actually built. They drifted apart once already.
    const built = resolved.match(/^\s*image: (cortex-openbot-computer:\S+)$/m)?.[1];
    const told = resolved.match(/^\s*COMPUTER_IMAGE: (\S+)$/m)?.[1];
    assert(built && told, 'The resolved stack must name the computer image in both places.');
    assert(built === told, `The supervisor is told to create computers from ${told}, but ${built} is what gets built.`);
    console.log('  docker compose config: resolves with the intelligence profile active');
  } else {
    console.log('  docker compose config: skipped (Docker not available)');
  }

  console.log('verify:openbot-package OK');
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });
