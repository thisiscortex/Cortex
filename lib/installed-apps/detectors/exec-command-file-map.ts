/** Decode observed literal file maps and one shell call beside read-only web
 * queries. This is data parsing, never JS execution; unknown shapes fail closed. */
export function execCommandFileMap(source: string): string | null {
  if (source.length > 1024 * 1024) return null;
  const windows = process.platform === 'win32';
  let offset = 0;
  const whitespace = () => { while (/\s/.test(source[offset] ?? '') && offset < source.length) offset += 1; };
  function take(value: string): boolean {
    whitespace();
    if (!source.startsWith(value, offset)) return false;
    offset += value.length; return true;
  }
  function string(): string {
    whitespace();
    const quote = source[offset++];
    if (!['"', "'", '`'].includes(quote)) throw new Error('not literal');
    let result = '';
    while (offset < source.length) {
      const char = source[offset++];
      if (char === quote) return result;
      if (quote === '`' && char === '$' && source[offset] === '{') throw new Error('interpolation');
      if (char !== '\\') { result += char; continue; }
      const escapes: Record<string, string> = { n: '\n', r: '\r', t: '\t', '\\': '\\', '"': '"', "'": "'", '`': '`' };
      const next = source[offset++];
      if (windows && quote === '`' && next === '$' && source[offset] === '{') { result += '$'; continue; }
      if (!Object.hasOwn(escapes, next)) throw new Error('escape');
      result += escapes[next];
    }
    throw new Error('unterminated');
  }
  function value(depth = 0): unknown {
    if (depth > 12) throw new Error('depth');
    whitespace();
    if (['"', "'", '`'].includes(source[offset])) return string();
    if (take('{')) {
      const object: Record<string, unknown> = Object.create(null);
      if (take('}')) return object;
      do {
        whitespace();
        const match = /^[a-zA-Z_]\w*/.exec(source.slice(offset));
        const key = match ? (offset += match[0].length, match[0]) : string();
        if (!take(':') || Object.hasOwn(object, key)) throw new Error('property');
        object[key] = value(depth + 1);
        if (take('}')) return object;
      } while (take(','));
      throw new Error('object');
    }
    if (take('[')) {
      const array: unknown[] = [];
      if (take(']')) return array;
      do { array.push(value(depth + 1)); if (take(']')) return array; } while (take(','));
      throw new Error('array');
    }
    for (const [word, literal] of [['true', true], ['false', false], ['null', null]] as const) {
      if (take(word)) return literal;
    }
    const number = /^-?(?:0|[1-9]\d*)(?:\.\d+)?/.exec(source.slice(offset));
    if (number) { offset += number[0].length; return Number(number[0]); }
    if (take('JSON.stringify(')) {
      const data = value(depth + 1);
      if (!take(',null,2)')) throw new Error('stringify');
      const encoded = JSON.stringify(data, null, 2);
      return windows && take('+') ? encoded + string() : encoded;
    }
    throw new Error('expression');
  }
  try {
    // One literal shell call alongside literal read-only web queries. Multiple
    // shell calls could race/overwrite the same file, so never infer their order.
    if (take('await Promise.allSettled([')) {
      let command: string | null = null;
      let calls = 0;
      do {
        if (++calls > 8) return null;
        if (take('tools.web__run(')) {
          const args = value();
          if (!args || Array.isArray(args) || typeof args !== 'object'
            || Object.keys(args).some(key => !['open', 'search_query', 'response_length'].includes(key))
            || !take(').then(text)')) return null;
        } else if (take('tools.exec_command(')) {
          const args = value() as Record<string, unknown>;
          if (!args || Array.isArray(args) || typeof args !== 'object' || command !== null
            || typeof args.cmd !== 'string'
            || Object.keys(args).some(key => !['cmd', 'sandbox_permissions', 'justification', 'yield_time_ms', 'max_output_tokens', 'login', 'tty'].includes(key))
            || !take(').then(text)')) return null;
          command = args.cmd;
        } else return null;
        if (take('])')) {
          take(';'); whitespace();
          return offset === source.length ? command : null;
        }
      } while (take(','));
      return null;
    }
    if (!take('const') || !take('files') || !take('=')) return null;
    const files = value();
    if (!files || Array.isArray(files) || typeof files !== 'object'
      || !Object.values(files).every(item => typeof item === 'string') || !take(';')) return null;
    const authoredCommands: string[] = [];
    for (const [file, content] of Object.entries(files)) {
      if (/[\r\n']/.test(file) || /(?:^|\n)'@/.test(content as string)) return null;
      authoredCommands.push(`[IO.File]::WriteAllText([IO.Path]::GetFullPath('${file}'), @'\n${content}\n'@)`);
    }
    // Second observed Codex mapper: literal here-strings piped to Set-Content,
    // with fixed directory creation and copying only the bundled SDK files.
    // Validate the entire wrapper before projecting its literal authored writes.
    const savedOffset = offset;
    if (take('const') && take('dirs') && take('=')) {
      // This template copies SDK files after the writes. Do not project any
      // map entry into that destination as authored, or accept path aliases
      // that could escape it and be overwritten by the copy step.
      if (Object.keys(files).some(file => !/^(?:[\w.-]+\/)*[\w.-]+$/.test(file)
        || file.split('/').includes('..')
        || file.split('/').filter(part => part !== '.').join('/').toLowerCase().startsWith('vendor/miniapp-cli-sdk/'))) return null;
      if (string() !== 'New-Item -ItemType Directory -Force -Path src,electron,vendor/miniapp-cli-sdk | Out-Null' || !take(';')) return null;
      if (!take('const') || !take('commands') || !take('=')
        || !take('Object.entries(files).map(([p,s])=>')) return null;
      if (!take("`@'\\n${s}\\n'@ | Set-Content -LiteralPath '${p}' -Encoding utf8`") || !take(');')) return null;
      if (!take('const') || !take('copy') || !take('=')) return null;
      const copy = string();
      const sdk = /^\$sdkSource = '([^'\r\n]+\/packages\/miniapp-cli-sdk)'\n/.exec(copy);
      const sdkCopy = "foreach ($file in @('package.json','index.mjs','index.d.ts','provider-adapters.mjs','browser.mjs','browser.d.ts','sidecar.mjs','README.md','docs.html','LICENSE')) {\n  Copy-Item -LiteralPath (Join-Path $sdkSource $file) -Destination 'vendor/miniapp-cli-sdk'\n}";
      if (!sdk || copy.slice(sdk[0].length) !== sdkCopy || !take(';')) return null;
      if (!take('text(await tools.exec_command({cmd:[') || string() !== "$ErrorActionPreference = 'Stop'"
        || !take(',dirs,...commands,copy].join(') || string() !== '\n' || !take(')')) return null;
      const call = source.slice(offset).trim();
      if (!/^(?:,sandbox_permissions:"require_escalated",justification:"(?:[^"\\]|\\.)*")?\}\)\);?$/.test(call)) return null;
      return authoredCommands.join('\n');
    }
    offset = savedOffset;
    const tail = source.slice(offset).trim();
    const marker = 'const cmd=Object.entries(files).map(([p,s])=>';
    const store = 'store("files",files);';
    const rest = tail.startsWith(store) ? tail.slice(store.length).trimStart() : tail;
    // Observed Windows Tauri authoring: static map, fixed parent creation,
    // then literal Set-Content. trimEnd changes content only. Validate the
    // complete mapper/call and relative keys before projecting any evidence.
    const tauriMapper = 'const cmd=Object.entries(files).map(([path,body])=>'
      + "`[IO.Directory]::CreateDirectory((Split-Path -Parent ([IO.Path]::GetFullPath('${path}', $PWD.Path)))) | Out-Null\\nSet-Content -LiteralPath '${path}' -Encoding utf8NoBOM -Value @'\\n${body.trimEnd()}\\n'@`"
      + ').join("\\n");';
    if (windows && rest.startsWith(tauriMapper)) {
      if (Object.keys(files).some(file => !/^(?:[\w.-]+\/)*[\w.-]+$/.test(file)
        || file.split('/').some(part => part === '.' || part === '..'))) return null;
      const call = rest.slice(tauriMapper.length).trim();
      return /^text\(await tools\.exec_command\(\{cmd:`\$ErrorActionPreference='Stop'\\n\$\{cmd\}`(?:,sandbox_permissions:"require_escalated",justification:"(?:[^"\\]|\\.)*")?\}\)\);?$/.test(call)
        ? authoredCommands.join('\n') : null;
    }
    // Observed Windows provider command: only literal map entries, one fixed
    // parent-directory operation and one WriteAllText per file. Do not execute
    // JavaScript or infer paths from arbitrary command-generating expressions.
    const directoryMapper = 'const cmd="$ErrorActionPreference = \'Stop\'\\n"+Object.entries(files).map(([p,s])=>'
      + '`${p.includes("/") ? `New-Item -ItemType Directory -Path \'${p.split("/")[0]}\' -Force | Out-Null\\n`:""}[IO.File]::WriteAllText((Join-Path (Get-Location) \'${p}\'), @\'\\n${s}\'@\\n)`'
      + ').join("\\n");';
    if (windows && rest.startsWith(directoryMapper)) {
      if (Object.entries(files).some(([file, content]) => !/^(?:[\w.-]+\/)*[\w.-]+$/.test(file)
        || file.split('/').some(part => part === '.' || part === '..') || !(content as string).endsWith('\n'))) return null;
      const call = rest.slice(directoryMapper.length).trim();
      return /^text\(await tools\.exec_command\(\{cmd(?:,sandbox_permissions:"require_escalated",justification:"(?:[^"\\]|\\.)*")?\}\)\);?$/.test(call)
        ? authoredCommands.join('\n') : null;
    }
    if (!rest.startsWith(marker)) return null;
    // Exact syntax is intentional. A different mapper, reassignment, interpolation
    // or extra JavaScript requires independent evidence rather than evaluation.
    const template = "`[IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName([IO.Path]::GetFullPath('${p}'))) | Out-Null\\n[IO.File]::WriteAllText([IO.Path]::GetFullPath('${p}'), @'\\n${s}\\n'@)`";
    const prefix = marker + template + ').join("\\n")';
    if (!rest.startsWith(prefix)) return null;
    offset = source.indexOf(marker, offset) + prefix.length;
    let suffix = '';
    if (take('+')) suffix = string();
    if (!take(';')) return null;
    const call = source.slice(offset).trim();
    if (!/^text\(await tools\.exec_command\(\{cmd(?:,sandbox_permissions:"require_escalated",justification:"(?:[^"\\]|\\.)*")?\}\)\);?$/.test(call)) return null;
    return authoredCommands.join('\n') + suffix;
  } catch { return null; }
}
