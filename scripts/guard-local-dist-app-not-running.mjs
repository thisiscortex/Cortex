import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export function findRunningLocalApps(processList, distRoot) {
  const root = `${path.resolve(distRoot)}${path.sep}`;
  return processList.split(/\r?\n/).flatMap((line) => {
    const match = line.trim().match(/^(\d+)\s+(.+)$/);
    if (!match) return [];
    const command = match[2];
    return command.includes(root)
      && command.includes('.app/Contents/MacOS/')
      && !command.includes('/Contents/Frameworks/')
      ? [{ pid: Number(match[1]), command }]
      : [];
  });
}

export function guardLocalDistAppNotRunning({ cwd = process.cwd(), platform = process.platform } = {}) {
  if (platform !== 'darwin') return;
  const processList = execFileSync('/bin/ps', ['-axo', 'pid=,command='], { encoding: 'utf8' });
  const running = findRunningLocalApps(processList, path.join(cwd, 'dist-electron'));
  if (running.length === 0) return;
  const detail = running.map((row) => `  PID ${row.pid}: ${row.command}`).join('\n');
  throw new Error(`Close the local dist-electron app before cleaning or rebuilding it. Replacing a running .app removes its standalone server cwd and causes uv_cwd/ENOENT failures.\n${detail}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    guardLocalDistAppNotRunning();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
