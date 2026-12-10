import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export function localMcpRuntimeAvailable(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const platform = process.platform;
  const expandHome = (value: string) => /^~[/\\]/.test(value) ? path.join(os.homedir(), value.slice(2)) : value;
  const executable = (file: string) => {
    try {
      fs.accessSync(file, platform === 'win32' ? fs.constants.F_OK : fs.constants.X_OK);
      return fs.statSync(file).isFile();
    } catch { return false; }
  };
  const commandPath = expandHome(command);
  const extensions = platform === 'win32' && !path.extname(commandPath)
    ? ['', ...(env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';')] : [''];
  const candidates = /[/\\]/.test(commandPath)
    ? [path.resolve(cwd, commandPath)]
    : (env.PATH || '').split(path.delimiter).filter(Boolean).map(dir => path.resolve(cwd, dir.replace(/^"|"$/g, ''), commandPath));
  if (!candidates.some(candidate => extensions.some(ext => executable(candidate + ext)))) return false;

  // A direct interpreter script is a runtime dependency. Arbitrary arguments
  // to MCP servers or package runners can instead be input paths or IDs.
  const interpreter = path.basename(commandPath).replace(/\.exe$/i, '');
  if (interpreter === 'env') {
    let childEnv = env;
    let index = 0;
    for (; index < args.length; index++) {
      const assignment = /^([A-Za-z_][A-Za-z_0-9]*)=(.*)$/s.exec(args[index]);
      if (!assignment) break;
      childEnv = { ...childEnv, [assignment[1]]: assignment[2] };
    }
    if (args[index] === '--') index++;
    const child = args[index];
    // Leave platform-specific env options and nested wrappers to the provider.
    if (child && !child.startsWith('-') && path.basename(child).replace(/\.exe$/i, '') !== 'env') {
      return localMcpRuntimeAvailable(child, args.slice(index + 1), cwd, childEnv);
    }
  }
  const script = args[0];
  if (/^(?:node(?:js)?|bun|deno|python(?:\d+(?:\.\d+)?)?)$/i.test(interpreter)
    && script && !script.startsWith('-') && /\.(?:[cm]?[jt]sx?|py)$/i.test(script)) {
    try { return fs.statSync(path.resolve(cwd, expandHome(script))).isFile(); }
    catch { return false; }
  }
  return true;
}
