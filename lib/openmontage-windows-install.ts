import fs from 'node:fs';
import path from 'node:path';
import { runCommand } from './appstore/engine/run-command';

/** Run upstream's setup steps with native executables on Windows. GNU make and
 * WSL are not prerequisites for its Python/Remotion workspace. */
export async function installWindowsOpenMontage(
  root: string,
  repository: string,
  log: (text: string) => void,
): Promise<void> {
  const run = async (command: string, args: string[], cwd = root, optional = false) => {
    const result = await runCommand(command, args, { cwd, env: { ELECTRON_RUN_AS_NODE: '1' }, onOutput: (_stream, text) => log(text) });
    if (result.code !== 0 && !optional) throw new Error((result.stderr || result.stdout || `${command} exited with ${result.code}`).trim().slice(-800));
    return result;
  };
  fs.mkdirSync(path.dirname(root), { recursive: true });
  log('[Cortex] Checking prerequisites.');
  for (const tool of ['git', 'node', 'npm']) await run(tool, ['--version'], path.dirname(root));
  let python = 'python';
  try { await run(python, ['-c', 'import sys; assert sys.version_info >= (3, 10), "Python 3.10+ is required"'], path.dirname(root)); }
  catch {
    python = 'python3';
    try { await run(python, ['-c', 'import sys; assert sys.version_info >= (3, 10), "Python 3.10+ is required"'], path.dirname(root)); }
    catch { throw new Error('OpenMontage requires Python 3.10 or newer on PATH. Install Python from python.org, enable its PATH option, then retry.'); }
  }
  if (fs.existsSync(path.join(root, '.git'))) {
    log('[Cortex] Updating existing checkout.');
    await run('git', ['pull', '--ff-only']);
  } else {
    log('[Cortex] Cloning OpenMontage.');
    await run('git', ['-c', 'core.autocrlf=false', 'clone', repository, root], path.dirname(root));
  }
  log('[Cortex] Running setup.');
  const venvPython = path.join(root, '.venv', 'Scripts', 'python.exe');
  if (!fs.existsSync(venvPython)) await run(python, ['-m', 'venv', '.venv']);
  await run(venvPython, ['-c', 'import sys; assert sys.version_info >= (3, 10), "Python 3.10+ is required"']);
  await run(venvPython, ['-m', 'pip', 'install', '-r', 'requirements.txt']);
  await run('npm', ['install'], path.join(root, 'remotion-composer'));
  const piper = await run(venvPython, ['-m', 'pip', 'install', 'piper-tts'], root, true);
  if (piper.code !== 0) log('[Cortex] Optional Piper TTS is unavailable; configure a cloud TTS provider to use speech.');
  try { await run('npx', ['--yes', 'hyperframes', '--version'], root, true); }
  catch { log('[Cortex] Optional HyperFrames cache warm failed; the first render will fetch it on demand.'); }
  const envFile = path.join(root, '.env');
  if (!fs.existsSync(envFile)) fs.copyFileSync(path.join(root, '.env.example'), envFile, fs.constants.COPYFILE_EXCL);
  log('[Cortex] OpenMontage installed.');
}
