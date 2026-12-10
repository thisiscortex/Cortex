import fs from 'node:fs';
import path from 'node:path';

export interface NativeCommand { command: string; args: string[] }

/** Windows cannot spawn npm's batch shims directly. Use the matching Node CLI
 * instead of a shell, so paths and manifest arguments stay literal argv. */
export function nativeCommand(
  command: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): NativeCommand {
  const name = path.win32.basename(command).toLowerCase();
  if (platform !== 'win32' || !/^(npm|npx)(\.cmd)?$/.test(name)) {
    return { command, args: [...args] };
  }
  const cli = name.startsWith('npx') ? 'npx' : 'npm';
  const pathDirectories = (env.PATH || env.Path || '').split(';').filter(Boolean).map((entry) => entry.replace(/^"|"$/g, ''));
  const directories = path.win32.isAbsolute(command)
    ? [path.win32.dirname(command)]
    : pathDirectories;
  for (const directory of directories) {
    const entry = path.join(directory, 'node_modules', 'npm', 'bin', `${cli}-cli.js`);
    if (!fs.existsSync(entry) || !fs.statSync(entry).isFile()) continue;
    const sibling = path.join(directory, 'node.exe');
    const node = fs.existsSync(sibling) ? sibling : pathDirectories
      .map((candidate) => path.join(candidate, 'node.exe'))
      .find((candidate) => fs.existsSync(candidate));
    if (node) return { command: node, args: [entry, ...args] };
  }
  throw new Error(`${cli} could not be resolved to its Node.js CLI on PATH. Reinstall Node.js with npm, then retry.`);
}
