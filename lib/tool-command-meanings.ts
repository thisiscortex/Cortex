/**
 * Plain-language meaning of a shell command, for people who do not read shell.
 *
 * `git status` becomes "Check which files changed" and `bun run verify:x`
 * becomes "Run checks (verify:x)". The meaning comes from an exact table keyed
 * by program and subcommand; a command not in the table is shown as
 * "Run command: <command>". The returned value is a translation key plus
 * values (`lib/tool-descriptions.ts` formats it in the user's language).
 */

export type DescriptionValue = string | number | ToolDescriptionKey | ToolDescriptionKey[];
export interface ToolDescriptionKey { key: string; values?: Record<string, DescriptionValue> }

const MAX_COMMAND = 80;

function oneLine(value: string): string {
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
}

export function clip(value: string, max: number): string {
  const line = oneLine(value);
  return line.length > max ? `${line.slice(0, max - 3).trimEnd()}...` : line;
}

/** `lib/paths.ts` for a long path: the file plus one parent directory. */
export function shortPath(value: string): string {
  const parts = value.replaceAll('\\', '/').split('/').filter(Boolean);
  const base = parts.at(-1) || value;
  const parent = parts.length > 1 ? `${parts.at(-2)}/${base}` : base;
  const result = parent.length < 40 ? parent : base;
  return result.length <= 40 ? result : `${result.slice(0, 18)}...${result.slice(-19)}`;
}

/** `example.com/docs` for a web URL, or '' for anything else. */
export function hostAndPath(url: string): string {
  try {
    const parsed = new URL(url);
    if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.host) return '';
    const first = parsed.pathname.split('/').filter(Boolean)[0];
    return first ? `${parsed.host}/${first}` : parsed.host;
  } catch {
    return '';
  }
}

const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/\b(sk|pk|rk)-[A-Za-z0-9_-]{8,}/g, '***'],
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 ***'],
  [/(--?(?:token|api[-_]?key|password|passwd|secret)(?:=|\s+))(?:"[^"]*"|'[^']*'|\S+)/gi, '$1***'],
  [/\b((?:token|api[-_]?key|password|passwd|secret)=)(?:"[^"]*"|'[^']*'|\S+)/gi, '$1***'],
];

/** `/bin/zsh -lc 'git status'` -> `git status`: Codex runs every command through a login shell. */
function unwrapShell(command: string): string {
  const match = /^(?:\S*\/)?(?:bash|zsh|sh)\s+(?:-lc|-c|-l\s+-c)\s+(['"])([\s\S]*)\1\s*$/.exec(command);
  if (!match) return command;
  return match[1] === "'" ? match[2].replaceAll("'\\''", "'") : match[2].replace(/\\(["\\$`])/g, '$1');
}

// `S=/tmp/x && ...` / `export S=/tmp/x; ...` (standalone) and `S=/tmp/x cmd` (inline).
const STANDALONE_ASSIGNMENT = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=("[^"]*"|'[^']*'|[^\s"';&]*)\s*(?:&&|;|\n)\s*/;
const INLINE_ASSIGNMENT = /^([A-Za-z_][A-Za-z0-9_]*)=("[^"]*"|'[^']*'|[^\s"']*)\s+/;

interface CommandSegment {
  /** The first meaningful command, unclipped, secrets redacted. */
  text: string;
  /** Variables assigned before it in the same command line (`F=/x/a.ts; wc -l $F`). */
  vars: Map<string, string>;
}

/** Text up to the first `&&`, `||`, `;`, `|` or newline that is outside quotes. */
function firstStatement(text: string): string {
  let quote = '';
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quote) {
      if (char === '\\' && quote === '"') i += 1;
      else if (char === quote) quote = '';
      continue;
    }
    if (char === '\\') { i += 1; continue; }
    if (char === '"' || char === "'") { quote = char; continue; }
    if (char === ';' || char === '\n' || char === '|' || (char === '&' && text[i + 1] === '&')) return text.slice(0, i).trim();
  }
  return text.trim();
}

function commandSegment(command: string): CommandSegment {
  // A trailing backslash continues the command on the next line.
  let rest = unwrapShell(command.trim()).replace(/\\\r?\n/g, ' ');
  const vars = new Map<string, string>();
  for (let i = 0; i < 12; i += 1) {
    const assignment = STANDALONE_ASSIGNMENT.exec(rest) || INLINE_ASSIGNMENT.exec(rest);
    if (assignment) {
      vars.set(assignment[1], assignment[2].replace(/^(["'])([\s\S]*)\1$/, '$2'));
      rest = rest.slice(assignment[0].length);
      continue;
    }
    const next = rest
      .replace(/^cd\s+(?:"[^"]*"|'[^']*'|\S+)\s*(?:&&|;|\n)\s*/, '')
      .replace(/^set\s+-[A-Za-z]+\s*(?:;|&&|\n)\s*/, '')
      // Wrappers that run the real command: `setopt x;`, `timeout 30 cmd`, `env X=1 cmd`, `(cmd`.
      .replace(/^(?:setopt\s+[^;&\n]+|set\s+-o\s+\S+)\s*(?:&&|;|\n)\s*/, '')
      .replace(/^(?:\S*\/)?env\s+(?:-\S+\s+)*/, '')
      .replace(/^(?:timeout|gtimeout)\s+(?:-\S+\s+)*\d+[smh]?\s+/, '')
      .replace(/^(?:nohup|time|exec|command)\s+/, '')
      .replace(/^\(\s*/, '')
      .replace(/^sudo\s+/, '');
    if (next === rest) break;
    rest = next;
  }
  // A heredoc body is not part of the command.
  rest = rest.split('<<')[0].trim();
  // Interpreters keep their inline program; everything else stops at the first operator.
  const interpreter = /^(?:python3?|node|bun|bash|sh|zsh|ruby|perl)\b/.test(rest);
  const segment = interpreter ? rest : firstStatement(rest);
  let text = oneLine(segment);
  for (const [pattern, replacement] of SECRET_PATTERNS) text = text.replace(pattern, replacement);
  return { text, vars };
}

/** The first meaningful command: skips `cd x &&`, `set -e;`, assignments, wrappers and `sudo`. */
export function firstCommand(command: string): string {
  return clip(commandSegment(command).text, MAX_COMMAND);
}

/** `dir/{a.ts,b.ts}` -> `dir/a.ts`, `dir/b.ts` (one level, as the shell would). */
function expandBraces(value: string): string[] {
  const match = /^(.*?)\{([^{}]*,[^{}]*)\}(.*)$/.exec(value);
  return match ? match[2].split(',').map((part) => `${match[1]}${part}${match[3]}`) : [value];
}

/**
 * A file argument as a short path, with variables assigned earlier in the line
 * filled in. '' when it still depends on something unknown (`$F`, `$(...)`),
 * so the line says "Read a file" instead of showing shell syntax.
 */
function fileName(value: string | undefined, vars: Map<string, string>): string {
  if (!value) return '';
  const resolved = value
    .replace(/\$\((?:command\s+-v|which)\s+([\w.-]+)\)/g, '$1')
    .replace(/\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?/g, (whole, name: string) => vars.get(name) ?? whole);
  return /[$`]/.test(resolved) || !resolved.trim() ? '' : shortPath(resolved);
}

function tokenize(segment: string): string[] {
  const out: string[] = [];
  for (const match of segment.matchAll(/"((?:\\.|[^"\\])*)"|'([^']*)'|(\S+)/g)) out.push(match[1] ?? match[2] ?? match[3]);
  return out;
}

const d = (key: string, values?: Record<string, DescriptionValue>): ToolDescriptionKey => (values ? { key, values } : { key });

/** Arguments that are not flags, skipping the value of flags that take one. */
function operands(args: string[], valueFlags: readonly string[] = []): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '>' || arg === '>>' || arg === '<') { i += 1; continue; }
    if (arg.startsWith('-')) {
      if (valueFlags.includes(arg)) i += 1;
      continue;
    }
    out.push(arg);
  }
  return out;
}

function redirectTarget(args: string[]): string {
  const index = args.findIndex((arg) => arg === '>' || arg === '>>');
  return index >= 0 && args[index + 1] ? args[index + 1] : '';
}


function withTarget(key: string, plainKey: string, name: string, value: string): ToolDescriptionKey {
  return value ? d(key, { [name]: value }) : d(plainKey);
}

function classifyScript(name: string): ToolDescriptionKey {
  const label = clip(name, 40);
  if (/test|verify|lint|check|spec|e2e|smoke/i.test(name)) return d('runChecks', { name: label });
  if (/build|dist|pack|compile|bundle/i.test(name)) return d('buildApp', { name: label });
  if (/^(?:dev|start|serve|preview)\b/i.test(name)) return d('startApp', { name: label });
  return d('runScript', { name: label });
}

function classifyTool(tool: string, rest: string[]): ToolDescriptionKey {
  const name = tool.replace(/^@[^/]+\//, '').replace(/@[^@]*$/, '');
  if (name === 'tsc') return d('typeCheck');
  if (name === 'eslint') return d('lint');
  if (name === 'prettier') return d('formatCode');
  if (name === 'electron-builder') return d('packageApp');
  if (['playwright', 'vitest', 'jest', 'mocha'].includes(name)) return d('runChecks', { name });
  if (name === 'next' && rest[0] === 'build') return d('buildApp', { name: 'next build' });
  if (['tsx', 'ts-node'].includes(name)) return interpreterCommand(rest);
  return d('runTool', { tool: clip(name, 40) });
}

function interpreterCommand(args: string[], vars: Map<string, string> = new Map()): ToolDescriptionKey {
  const first = args[0];
  if (!first || first === '-' || ['-c', '-e', '--eval', '-p', '--print'].includes(first)) return d('runInlineScript');
  if (first === '-m' && args[1]) return d('runTool', { tool: clip(args[1], 40) });
  if (first === '--test') return d('runChecks', { name: 'test' });
  const file = fileName(operands(args)[0], vars);
  return file ? d('runScriptFile', { file }) : d('runInlineScript');
}

const GIT_SUBCOMMANDS: Record<string, string> = {
  status: 'gitStatus', diff: 'gitDiff', log: 'gitHistory', show: 'gitHistory', blame: 'gitHistory',
  add: 'gitStage', commit: 'gitCommit', push: 'gitPush', pull: 'gitPull', fetch: 'gitPull',
  branch: 'gitBranch', switch: 'gitSwitch', stash: 'gitStash', merge: 'gitMerge', rebase: 'gitMerge',
  'cherry-pick': 'gitMerge', reset: 'gitReset', restore: 'gitReset', revert: 'gitReset', clone: 'gitClone',
};

function gitCommand(args: string[]): ToolDescriptionKey {
  let i = 0;
  while (i < args.length && args[i].startsWith('-')) i += ['-C', '-c'].includes(args[i]) ? 2 : 1;
  const sub = args[i];
  if (!sub) return d('gitOther', { sub: 'git' });
  if (sub === 'checkout') return args.slice(i + 1).includes('--') ? d('gitReset') : d('gitSwitch');
  if (sub === 'grep') {
    const query = operands(args.slice(i + 1), ['-e'])[0];
    return query ? d('searchCode', { query: clip(query, 40) }) : d('gitOther', { sub });
  }
  if (sub === 'ls-files') return d('listFiles');
  const key = GIT_SUBCOMMANDS[sub];
  return key ? d(key) : d('gitOther', { sub: clip(sub, 30) });
}

const PACKAGE_MANAGERS = new Set(['npm', 'pnpm', 'yarn', 'bun']);

function packageManagerCommand(program: string, args: string[]): ToolDescriptionKey | null {
  const sub = args[0];
  if (!sub) return null;
  if (['install', 'i', 'add', 'ci'].includes(sub)) return d('installPackages');
  if (['remove', 'rm', 'uninstall'].includes(sub)) return d('removePackages');
  if (sub === 'run' && args[1]) return classifyScript(args[1]);
  if (sub === 'test') return d('runChecks', { name: 'test' });
  if (['x', 'exec', 'dlx'].includes(sub) && args[1]) return classifyTool(args[1], args.slice(2));
  if (program === 'bun' && (/\.(?:[cm]?[jt]sx?)$/.test(sub) || ['-e', '--eval', '-'].includes(sub))) return interpreterCommand(args);
  if (program === 'yarn' && !sub.startsWith('-')) return classifyScript(sub);
  return null;
}

const SEARCH_VALUE_FLAGS = ['-e', '-g', '--glob', '-t', '--type', '-A', '-B', '-C', '-m', '--max-count', '-f'];

/** The plain-language meaning of one shell command line. */
export function commandDescription(command: string): ToolDescriptionKey | null {
  const parsed = command ? commandSegment(command) : null;
  let segment = parsed?.text || '';
  if (!parsed || !segment) return null;
  const vars = parsed.vars;
  const path = (value: string | undefined) => fileName(value, vars);
  // `(cd x && git diff)`: the subshell's closing parenthesis is not an argument.
  if ((segment.match(/\)/g) || []).length > (segment.match(/\(/g) || []).length) segment = segment.replace(/\)\s*$/, '');
  const tokens = tokenize(segment);
  const program = (tokens[0] || '').split('/').at(-1) || '';
  const args = tokens.slice(1);
  const operandList = operands(args);
  const last = operandList.at(-1);
  const meaning = ((): ToolDescriptionKey | null => {
    switch (program) {
      case 'pwd': return d('currentFolder');
      case 'cd': return withTarget('changeFolder', 'currentFolder', 'target', path(operandList[0]));
      case 'ls': case 'tree': return withTarget('listFilesIn', 'listFiles', 'target', path(operandList[0]));
      case 'find': case 'fd': return withTarget('findFilesIn', 'findFiles', 'target', path(operandList[0]));
      case 'cat': case 'head': case 'tail': case 'less': case 'nl': case 'wc': case 'bat': {
        const target = redirectTarget(args);
        if (target && program === 'cat') return withTarget('writeFile', 'writeFilePlain', 'file', path(target));
        // `head -n 50 a.ts`: the count is the flag's value, not a file.
        const files = operands(args, ['-n', '-c']).flatMap(expandBraces).map(path);
        if (files.some((file) => !file)) return d('readFiles');
        if (files.length === 2) return d('readTwoFiles', { first: files[0], second: files[1] });
        if (files.length > 2) return d('readFileAndMore', { file: files[0], count: files.length - 1 });
        return withTarget('readFile', 'readFiles', 'file', files[0] || '');
      }
      case 'sed': case 'perl':
        // In-place edit: sed `-i`, `-i.bak`, `-Ei`; perl `-i` / `-pi` (not `-e` alone).
        return args.some((arg) => (program === 'sed' ? /^-[A-Za-z]*i/ : /^-(?:[a-z]*p[a-z]*i|i)[a-z.]*$/).test(arg))
          ? withTarget('editFile', 'editFiles', 'file', path(last))
          : program === 'sed' ? withTarget('readFile', 'readFiles', 'file', path(last)) : interpreterCommand(args, vars);
      case 'rg': case 'grep': case 'ag': case 'ack': {
        const [query, where] = operands(args, SEARCH_VALUE_FLAGS);
        if (!query) return d('searchCodePlain');
        return path(where) ? d('searchCodeIn', { query: clip(query, 40), target: path(where) }) : d('searchCode', { query: clip(query, 40) });
      }
      case 'git': return gitCommand(args);
      case 'gh': return d('github', { sub: clip(operandList[0] || 'gh', 30) });
      case 'npx': case 'bunx': case 'pnpx': return operandList[0] ? classifyTool(operandList[0], operandList.slice(1)) : null;
      case 'tsc': return d('typeCheck');
      case 'eslint': return d('lint');
      case 'prettier': return d('formatCode');
      case 'electron-builder': return d('packageApp');
      case 'xcodebuild': return d('buildApp', { name: 'xcodebuild' });
      case 'python': case 'python3': case 'node': case 'deno': case 'ruby': case 'tsx': case 'ts-node': case 'bash': case 'sh': case 'zsh': case 'swift':
        return interpreterCommand(args, vars);
      case 'curl': case 'wget': {
        const host = hostAndPath(args.find((arg) => /^https?:\/\//.test(arg)) || '');
        return host ? d('fetchUrl', { host }) : d('webRequest');
      }
      case 'open': {
        const appIndex = args.indexOf('-a');
        if (appIndex >= 0 && args[appIndex + 1]) return d('openItem', { target: clip(args[appIndex + 1], 40) });
        const target = operandList[0] || '';
        const shown = hostAndPath(target) || path(target);
        return withTarget('openItem', 'openItemPlain', 'target', shown);
      }
      case 'rm': case 'rmdir': case 'trash': return withTarget('deletePath', 'deleteFiles', 'target', path(last));
      case 'mkdir': return withTarget('makeFolder', 'makeFolderPlain', 'target', path(last));
      case 'touch': return withTarget('createFile', 'createFilePlain', 'file', path(last));
      case 'cp': case 'ditto': case 'rsync': case 'scp': return d('copyFiles');
      case 'mv': return d('moveFiles');
      case 'ln': return d('createLink');
      case 'chmod': case 'chown': case 'xattr': return d('changePermissions');
      case 'kill': case 'pkill': case 'killall': return d('stopProgram');
      case 'ps': case 'pgrep': case 'lsof': case 'top': return d('checkPrograms');
      case 'sleep': {
        const seconds = Number(operandList[0]);
        return Number.isFinite(seconds) && seconds >= 0 ? d('waitSeconds', { seconds }) : d('waitPlain');
      }
      case 'echo': case 'printf': {
        const target = redirectTarget(args);
        return target ? withTarget('writeFile', 'writeFilePlain', 'file', path(target)) : d('printText');
      }
      case 'which': case 'where': case 'type': return withTarget('findProgram', 'findProgramPlain', 'name', clip(operandList[0] || '', 30));
      case 'codesign': case 'spctl': return d('checkSignature');
      case 'docker': return d('docker');
      case 'brew': return ['install', 'upgrade'].includes(args[0]) ? d('installPackages') : d('brew');
      case 'jq': return d('readJson');
      case 'diff': case 'cmp': return d('compareFiles');
      case 'tar': case 'zip': case 'unzip': case 'gzip': case 'gunzip': return d('archive');
      case 'du': case 'df': return d('diskUsage');
      case 'date': return d('checkTime');
      case 'plutil': case 'defaults': case 'PlistBuddy': return d('readSettings');
      case 'osascript': return d('runAppleScript');
      case 'awk': case 'sort': case 'uniq': case 'cut': case 'tr': return d('processText');
      case 'sqlite3': case 'psql': case 'mysql': return d('queryDatabase');
      case 'shasum': case 'md5': case 'sha256sum': return d('checksum');
      case 'for': case 'while': return d('runLoop');
      case 'until': return d('waitUntil');
      case 'test': case '[': case '[[': return d('checkCondition');
      case 'stat': case 'file': case 'mdls': return withTarget('fileInfo', 'fileInfoPlain', 'file', path(last));
      case 'strings': case 'xxd': case 'hexdump': return withTarget('readFile', 'readFiles', 'file', path(last));
      case 'ffmpeg': case 'ffprobe': case 'sips': return d('processMedia');
      case 'Electron': case 'electron': return d('startApp', { name: 'Electron' });
      default:
        return PACKAGE_MANAGERS.has(program) ? packageManagerCommand(program, args) : null;
    }
  })();
  return meaning ?? d('runCommand', { command: segment });
}
