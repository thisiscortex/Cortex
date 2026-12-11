import fs from 'fs';
import os from 'os';
import path from 'path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-appstore-env-'));

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function main(): Promise<void> {
  const { runCommand } = await import('../lib/appstore/engine/run-command');
  const gitEnvNames = [
    'GIT_CONFIG_COUNT',
    'GIT_CONFIG_KEY_0',
    'GIT_CONFIG_VALUE_0',
    'GIT_CONFIG_PARAMETERS',
    'GIT_CONFIG_NOSYSTEM',
  ] as const;
  const previousGitEnv = Object.fromEntries(
    gitEnvNames.map((key) => [key, process.env[key]]),
  );

  try {
    // This is the exact environment shape that made Git abort on Windows with
    // "missing config value GIT_CONFIG_VALUE_0" in App Store installs.
    process.env.GIT_CONFIG_COUNT = '1';
    process.env.GIT_CONFIG_KEY_0 = 'credential.example.helper';
    process.env.GIT_CONFIG_VALUE_0 = '';
    process.env.GIT_CONFIG_PARAMETERS = "'credential.example.useHttpPath'='true'";
    process.env.GIT_CONFIG_NOSYSTEM = '1';

    const probe = await runCommand(process.execPath, [
      '-e',
      `console.log(JSON.stringify({ transient: Object.keys(process.env).filter((key) => /^(?:GIT_CONFIG_PARAMETERS|GIT_CONFIG_COUNT|GIT_CONFIG_(?:KEY|VALUE)_\\d+)$/i.test(key)), nosystem: process.env.GIT_CONFIG_NOSYSTEM }))`,
    ], {
      cwd: root,
      env: {
        GIT_CONFIG_COUNT: '2',
        GIT_CONFIG_KEY_1: 'credential.override.helper',
        GIT_CONFIG_VALUE_1: '',
      },
    });

    assert(probe.code === 0, `The environment probe must run. Saw: ${probe.stderr}`);
    const childEnvironment = JSON.parse(probe.stdout.trim()) as {
      transient: string[];
      nosystem?: string;
    };
    assert(
      childEnvironment.transient.length === 0,
      `App Store children must not inherit command-scoped Git config. Saw: ${childEnvironment.transient.join(', ')}`,
    );
    assert(
      childEnvironment.nosystem === '1',
      'Unrelated Git environment remains available to the child.',
    );
    console.log('verify:appstore-command-environment OK');
  } finally {
    for (const key of gitEnvNames) {
      const previous = previousGitEnv[key];
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack || error.message : error);
  process.exitCode = 1;
});
