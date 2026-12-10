import { execCommandFileMap } from './exec-command-file-map';

/** Accept only the bounded constant-command wrapper emitted by Codex code mode.
 * No eval, template interpolation, variable reassignment, spread or computed
 * command is accepted. Merely quoting a write in assistant/tool text is not
 * evidence unless the wrapper actually passes that literal to exec_command. */
export function execCommandLiteral(source: string): string | null {
  if (source.length > 1024 * 1024) return null;
  // Code mode may emit its transport pragma before the single executable call.
  // Accept only that complete metadata line, not arbitrary JS/comments.
  source = source.replace(/^\s*\/\/ @exec: \{[^\r\n]*\}\r?\n/, '');
  const string = `(?:"(?:[^"\\\\]|\\\\.)*"|'(?:[^'\\\\]|\\\\.)*')`;
  const option = `(?:yield_time_ms|max_output_tokens|sandbox_permissions|justification|login|tty)\\s*:\\s*(?:${string}|\\d+|true|false)`;
  const assignment = /^\s*const\s+([a-zA-Z_]\w*)\s*=\s*/.exec(source);
  const inline = new RegExp(`^\\s*text\\(\\s*await\\s+tools\\.exec_command\\(\\s*\\{\\s*(?:${option}\\s*,\\s*)*cmd\\s*:\\s*`).exec(source);
  if (!assignment && !inline) return execCommandFileMap(source);
  const name = assignment?.[1] ?? '';
  const start = (assignment ?? inline)![0].length;
  const quote = source[start];
  if (!['"', "'", '`'].includes(quote)) return execCommandFileMap(source);
  let value = '';
  let end = start + 1;
  for (; end < source.length; end += 1) {
    const char = source[end];
    if (char === quote) break;
    if (quote === '`' && char === '$' && source[end + 1] === '{') return null;
    if (char !== '\\') { value += char; continue; }
    const next = source[++end];
    const escapes: Record<string, string> = { n: '\n', r: '\r', t: '\t', '\\': '\\', '"': '"', "'": "'", '`': '`' };
    if (!Object.hasOwn(escapes, next)) return null;
    value += escapes[next];
  }
  if (end >= source.length) return null;
  // A different cwd or shell needs its own verified normalization; never
  // silently resolve that write against the provider session directory.
  if (inline) {
    return new RegExp(`^(?:\\s*,\\s*${option})*\\s*\\}\\s*\\)\\s*\\)\\s*;?\\s*$`).test(source.slice(end + 1)) ? value : null;
  }
  const cmd = name === 'cmd' ? `cmd(?:\\s*:\\s*${name})?` : `cmd\\s*:\\s*${name}`;
  const call = new RegExp(`^\\s*;\\s*(?:store\\(\\s*${string}\\s*,\\s*${name}\\s*\\);\\s*)?text\\(\\s*await\\s+tools\\.exec_command\\(\\s*\\{\\s*${cmd}(?:\\s*,\\s*${option})*\\s*\\}\\s*\\)\\s*\\)\\s*;?\\s*$`);
  return call.test(source.slice(end + 1)) ? value : null;
}
