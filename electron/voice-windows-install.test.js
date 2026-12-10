const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { installWindowsPocketVoice } = require('./voice-windows-install');

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-pocket-windows-'));
  const stages = [];
  const commands = [];
  const options = {
    root, scriptsDir: path.join(root, 'scripts'), candidates: [{ executable: 'fixture-python', args: [] }],
    onProgress: (event) => stages.push(event.stage),
    run: async (executable, args) => {
      commands.push({ executable, args });
      if (args[1] === 'venv') {
        assert.ok(path.basename(args[2]).length <= 16, 'staged Windows runtime prefix must accommodate long PyTorch paths');
        fs.mkdirSync(path.join(args[2], 'Scripts'), { recursive: true });
        fs.writeFileSync(path.join(args[2], 'Scripts', 'python.exe'), 'new runtime');
      }
      return { code: 0, output: '' };
    },
    provision: async (runtime, settings) => {
      assert.equal(runtime.assetsDir, path.join(options.scriptsDir, 'voice-assets'));
      assert.equal(settings.root, root);
      return { state: 'ready' };
    },
  };
  return { root, stages, commands, options };
}

test('fresh Windows Pocket installation qualifies the staged and promoted managed interpreter', async () => {
  const { root, stages, commands, options } = fixture();
  try {
    const result = await installWindowsPocketVoice(options);
    assert.equal(result.state, 'ready');
    assert.equal(result.platform, 'win32');
    assert.equal(fs.readFileSync(path.join(root, '.venv', 'Scripts', 'python.exe'), 'utf8'), 'new runtime');
    assert.ok(commands.some(({ args }) => args.includes('pocket-tts==2.1.0')));
    assert.deepEqual(stages, ['runtime_prepare', 'package', 'profile_verify', 'ready']);
    assert.equal(fs.readdirSync(root).some((name) => name.startsWith('.venv-s-')), false);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('a usable existing Pocket interpreter is verified without reinstalling packages', async () => {
  const { root, commands, options } = fixture();
  try {
    fs.mkdirSync(path.join(root, '.venv', 'Scripts'), { recursive: true });
    fs.writeFileSync(path.join(root, '.venv', 'Scripts', 'python.exe'), 'existing runtime');
    assert.equal((await installWindowsPocketVoice(options)).state, 'ready');
    assert.equal(commands.some(({ args }) => args.includes('pip') || args.includes('venv')), false);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('failed package installation leaves existing runtime and profile intact', async () => {
  const { root, options } = fixture();
  try {
    fs.mkdirSync(path.join(root, '.venv', 'Scripts'), { recursive: true });
    const original = path.join(root, '.venv', 'Scripts', 'python.exe');
    fs.writeFileSync(original, 'existing runtime');
    const originalRun = options.run;
    options.run = async (executable, args) => {
      if (args.includes('pip') || (executable === original && args[1].includes('pocket-tts'))) return { code: 1 };
      return originalRun(executable, args);
    };
    await assert.rejects(installWindowsPocketVoice(options), /Could not install the local voice engine/);
    assert.equal(fs.readFileSync(original, 'utf8'), 'existing runtime');
    assert.equal(fs.readdirSync(root).some((name) => name.startsWith('.venv-s-')), false);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('failed promoted-runtime qualification restores the previous managed interpreter', async () => {
  const { root, options } = fixture();
  try {
    fs.mkdirSync(path.join(root, '.venv', 'Scripts'), { recursive: true });
    const original = path.join(root, '.venv', 'Scripts', 'python.exe');
    fs.writeFileSync(original, 'existing runtime');
    const originalRun = options.run;
    options.run = async (executable, args) => executable === original && args[1].includes('pocket-tts')
      ? { code: 1 } : originalRun(executable, args);
    options.provision = async (runtime) => {
      if (runtime.python === original) throw new Error('promoted runtime failed');
      return { state: 'ready' };
    };
    await assert.rejects(installWindowsPocketVoice(options), /promoted runtime failed/);
    assert.equal(fs.readFileSync(original, 'utf8'), 'existing runtime');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
