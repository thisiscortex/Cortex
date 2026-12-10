import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureDockerRunning, DOCKER_START_TIMEOUT_MESSAGE } from '../lib/appstore/docker-start';
import { requireDockerRunning, DOCKER_NOT_RUNNING_MESSAGE } from '../lib/appstore/engine/preflight';
import type { RunCommand } from '../lib/appstore/engine/types';

const lockDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-docker-start-'));
let clock = 0;
const sleep = async (ms: number) => { clock += ms; };
const now = () => clock;

function fakeDocker(readyAfterPolls: number) {
  const calls = { info: 0, launch: 0 };
  const run: RunCommand = async (_c, _a) => { calls.info += 1; return { code: calls.info > readyAfterPolls && calls.launch > 0 ? 0 : 1, stdout: '', stderr: '' }; };
  const launch = async () => { calls.launch += 1; return { ok: true }; };
  return { calls, run, launch };
}

try {
  // 1. Stopped Docker: the engine starts it and continues, without the UI.
  {
    const d = fakeDocker(3); const status: string[] = [];
    await requireDockerRunning(d.run, os.tmpdir(), { launch: d.launch, onStatus: (m) => status.push(m), waitMs: 60_000 });
    assert.equal(d.calls.launch, 1);
    assert(status.includes('Starting Docker Desktop…') && status.includes('Docker Desktop is ready.'));
  }
  // 2. Already running: no launch.
  {
    const calls = { launch: 0 };
    await requireDockerRunning(async () => ({ code: 0, stdout: '', stderr: '' }), os.tmpdir(), { launch: async () => { calls.launch += 1; return { ok: true }; } });
    assert.equal(calls.launch, 0);
  }
  // 3. Three apps install at once with Docker stopped: Docker is launched once.
  {
    const d = fakeDocker(2);
    await Promise.all([1, 2, 3].map(() => requireDockerRunning(d.run, os.tmpdir(), { launch: d.launch, waitMs: 60_000 })));
    assert.equal(d.calls.launch, 1, 'one Docker launch for three concurrent installs');
  }
  // 4. Never comes up: ends with the recognisable "not running" opening plus the reason.
  {
    const d = { launch: async () => ({ ok: true }), run: (async () => ({ code: 1, stdout: '', stderr: '' })) as RunCommand };
    await assert.rejects(() => requireDockerRunning(d.run, os.tmpdir(), { launch: d.launch, waitMs: 5_000 }), (e: unknown) => {
      const m = (e as Error).message;
      assert(m.startsWith(DOCKER_NOT_RUNNING_MESSAGE) && m.includes(DOCKER_START_TIMEOUT_MESSAGE), m);
      assert.equal((e as { code?: string }).code, 'docker_not_running');
      return true;
    });
  }
  // 5. Launch itself fails (not installed properly): message carries the reason.
  {
    await assert.rejects(() => requireDockerRunning((async () => ({ code: 1, stdout: '', stderr: '' })) as RunCommand, os.tmpdir(), { launch: async () => ({ ok: false, error: 'Could not start Docker Desktop. Open it from Applications, then try again.' }) }), /Open it from Applications/);
  }
  // 6. Opt-out keeps the old behaviour.
  {
    const calls = { launch: 0 };
    await assert.rejects(() => requireDockerRunning((async () => ({ code: 1, stdout: '', stderr: '' })) as RunCommand, os.tmpdir(), { autostart: false, launch: async () => { calls.launch += 1; return { ok: true }; } }), (e: unknown) => (e as Error).message === DOCKER_NOT_RUNNING_MESSAGE);
    assert.equal(calls.launch, 0);
  }
  // 7. A Finder-launched app (launchd PATH only): preflight must find the Docker CLI in ~/.docker/bin
  //    before it ever says "docker is not installed".
  {
    const { runPreflight } = await import('../lib/appstore/engine/preflight');
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-docker-home-'));
    fs.mkdirSync(path.join(home, '.docker', 'bin'), { recursive: true });
    fs.writeFileSync(path.join(home, '.docker', 'bin', 'docker'), '#!/bin/sh\necho Docker\n', { mode: 0o755 });
    const saved = { HOME: process.env.HOME, PATH: process.env.PATH };
    process.env.HOME = home;
    process.env.PATH = '/usr/bin:/bin:/usr/sbin:/sbin';
    let seenPath = '';
    try {
      await runPreflight([{ tool: 'docker', minimumMajor: null }], (async () => { seenPath = process.env.PATH ?? ''; return { code: 0, stdout: 'Docker', stderr: '' }; }) as RunCommand, os.tmpdir());
    } finally {
      process.env.HOME = saved.HOME; process.env.PATH = saved.PATH;
      fs.rmSync(home, { recursive: true, force: true });
    }
    assert(seenPath.split(':').includes(path.join(home, '.docker', 'bin')), `Docker CLI dir missing from PATH: ${seenPath}`);
  }
  void ensureDockerRunning; void lockDir;
  console.log('Docker server-side start: resumes install, single launch for concurrent apps, timeout/launch-failure messages, opt-out passed.');
} finally {
  fs.rmSync(lockDir, { recursive: true, force: true });
}
