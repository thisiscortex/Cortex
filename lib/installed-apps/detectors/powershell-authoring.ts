import path from 'node:path';

interface Token { text: string; literal?: string }

/** A deliberately small static reader, never a PowerShell evaluator. Strings
 * and comments are opaque: HTML containing command-looking text cannot mint
 * evidence. Interpolation, network results and unknown expressions fail closed. */
function statements(command: string): Token[][] {
  if (command.length > 1024 * 1024) return [];
  const rows: Token[][] = [];
  let row: Token[] = [];
  let depth = 0;
  for (let offset = 0; offset < command.length;) {
    const rest = command.slice(offset);
    const comment = /^(?:#[^\r\n]*|<#[\s\S]*?#>)/.exec(rest);
    if (comment) { offset += comment[0].length; continue; }
    const here = /^@(['"])\r?\n([\s\S]*?)\r?\n\1@(?=\s|[,;) ]|$)/.exec(rest);
    const quoted = here ? null : /^(?:'((?:[^']|'')*)'|"((?:[^"`]|`[\s\S])*)")/.exec(rest);
    if (here || quoted) {
      const raw = (here ?? quoted)![0];
      const single = here ? here[1] === "'" : quoted![1] !== undefined;
      const value = here ? here[2] : single ? quoted![1].replace(/''/g, "'") : quoted![2];
      row.push({ text: raw, ...(single || !/[$`]/.test(value) ? { literal: value } : {}) });
      offset += raw.length;
      continue;
    }
    const character = command[offset];
    if (character === ';' || (/[\r\n]/.test(character) && depth === 0)) {
      if (row.length) rows.push(row);
      row = []; offset += 1; continue;
    }
    if (/\s/.test(character)) { offset += 1; continue; }
    // An unterminated/unsupported string must not be parsed as executable text.
    if (character === "'" || character === '"' || rest.startsWith("@'") || rest.startsWith('@"')) return [];
    const word = /^(?:\$[\w]+|[\w.:-]+)/.exec(rest);
    const text = word?.[0] ?? character;
    row.push({ text }); offset += text.length;
    if (text === '(') depth += 1;
    if (text === ')') depth -= 1;
    if (depth < 0) return [];
  }
  if (row.length) rows.push(row);
  return depth === 0 ? rows : [];
}

function staticValue(tokens: Token[], variables: Map<string, string>, cwd: string): string | null {
  if (tokens.length > 64) return null;
  if (tokens.length === 1) {
    if (tokens[0].literal !== undefined) return tokens[0].literal;
    if (/^\$pwd$/i.test(tokens[0].text)) return cwd;
    return variables.get(tokens[0].text.toLowerCase()) ?? null;
  }
  const expression = tokens.map(token => token.text).join('').toLowerCase();
  if (['(get-location)', '(get-location).path', '$pwd.path'].includes(expression)) return cwd;
  const open = tokens.findIndex(token => token.text === '(');
  if (open > 0 && tokens.at(-1)?.text === ')'
    && /^\[(?:System\.)?IO\.Path\]::GetFullPath$/i.test(tokens.slice(0, open).map(token => token.text).join(''))) {
    const value = staticValue(tokens.slice(open + 1, -1), variables, cwd);
    return value !== null ? path.resolve(cwd, value) : null;
  }
  if (expression === '[environment]::newline' || expression === '[system.environment]::newline') return process.platform === 'win32' ? '\r\n' : '\n';
  const plus = tokens.findIndex(token => token.text === '+');
  if (plus > 0 && plus < tokens.length - 1) {
    const left = staticValue(tokens.slice(0, plus), variables, cwd);
    const right = staticValue(tokens.slice(plus + 1), variables, cwd);
    return left !== null && right !== null ? left + right : null;
  }
  if (/^join-path$/i.test(tokens[0]?.text)) {
    const args = tokens.slice(1).filter(token => !/^-?(?:path|childpath)$/i.test(token.text));
    const split = args[0]?.text === '(' ? args.findIndex(token => token.text === ')') + 1 : 1;
    if (split <= 0) return null;
    const parent = staticValue(args.slice(0, split), variables, cwd);
    const child = staticValue(args.slice(split), variables, cwd);
    return parent !== null && child !== null ? path.resolve(parent, child) : null;
  }
  return null;
}

export function powershellAuthoredTargets(command: string, cwd: string): string[] {
  const rows = statements(command);
  // Do not promote data flowing from a downloader through a later file write.
  if (rows.some(row => row.some(token => token.literal === undefined
    && /^(?:curl|wget|iwr|irm|Invoke-WebRequest|Invoke-RestMethod|Start-BitsTransfer|DownloadString|DownloadFile|Set-Location|Push-Location|Pop-Location|cd|chdir|sl)$/i.test(token.text)))) return [];
  const variables = new Map<string, string>();
  const targets: string[] = [];
  for (const row of rows) {
    if (/^\$\w+$/.test(row[0]?.text) && row[1]?.text === '=') {
      const key = row[0].text.toLowerCase();
      const value = staticValue(row.slice(2), variables, cwd);
      variables.delete(key);
      if (value !== null) variables.set(key, value);
      continue;
    }
    const open = row.findIndex(token => token.text === '(');
    const writer = open > 0 ? row.slice(0, open).map(token => token.text).join('') : '';
    const pipe = row.findIndex(token => token.text === '|');
    const contentCommand = pipe < 0 ? row : row.slice(pipe + 1);
    if (/^Set-Content$/i.test(contentCommand[0]?.text)) {
      let target: string | null = null;
      let content = pipe < 0 ? null : staticValue(row.slice(0, pipe), variables, cwd);
      let valid = true;
      for (let index = 1; index < contentCommand.length; index += 1) {
        const token = contentCommand[index];
        if (/^-(?:LiteralPath|Path|Value)$/i.test(token.text)) {
          const value = staticValue(contentCommand.slice(index + 1, index + 2), variables, cwd);
          if (value === null) { valid = false; break; }
          if (/^-Value$/i.test(token.text)) { if (content !== null) valid = false; content = value; }
          else { if (target !== null) valid = false; target = value; }
          index += 1;
        } else if (/^-Encoding$/i.test(token.text)) {
          const encoding = contentCommand[++index];
          if (!encoding || !/^(?:utf8|utf8NoBOM|utf8BOM|unicode|ascii)$/i.test(encoding.literal ?? encoding.text)) valid = false;
        } else if (pipe >= 0 && target === null && !token.text.startsWith('-')) {
          // Literal positional path in the observed here-string pipeline.
          // Bare PowerShell expansion/expressions are not static path evidence.
          target = token.literal ?? (/^[\w./\\:-]+\.html?$/i.test(token.text) ? token.text : null);
          if (target === null || /[*?\[\]]/.test(target)) { valid = false; break; }
        } else if (!/^-(?:Force|NoNewline)$/i.test(token.text)) { valid = false; break; }
      }
      if (valid && target !== null && content !== null && /\.html?$/i.test(target)) targets.push(path.resolve(cwd, target));
    }
    if (/^\[(?:System\.)?IO\.File\]::WriteAllText$/i.test(writer)) {
      let nesting = 0;
      const args: Token[][] = [[]];
      for (const token of row.slice(open + 1, -1)) {
        if (token.text === ',' && nesting === 0) args.push([]);
        else args[args.length - 1].push(token);
        if (token.text === '(') nesting += 1;
        if (token.text === ')') nesting -= 1;
      }
      const target = staticValue(args[0], variables, cwd);
      const content = args[1] ? staticValue(args[1], variables, cwd) : null;
      if (row.at(-1)?.text === ')' && target !== null && content !== null && /\.html?$/i.test(target)) {
        targets.push(path.resolve(cwd, target));
      }
    }
    // Unknown commands can mutate PowerShell variables by reference. Never
    // carry a guessed value across an expression this static reader cannot own.
    variables.clear();
  }
  return targets;
}
