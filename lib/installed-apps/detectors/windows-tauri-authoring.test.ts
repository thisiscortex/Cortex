import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { execCommandLiteral } from './exec-command-literal';
import { powershellAuthoredTargets } from './powershell-authoring';

// Recorded Windows Codex writer shape from the real Rust QA Counter turn.
const writer = [
  'const files={"index.html":`<html>counter</html>\\n`,"package.json":JSON.stringify({private:true},null,2)+"\\n"};',
  'store("files",files);',
  "const cmd=Object.entries(files).map(([path,body])=>`[IO.Directory]::CreateDirectory((Split-Path -Parent ([IO.Path]::GetFullPath('${path}', $PWD.Path)))) | Out-Null\\nSet-Content -LiteralPath '${path}' -Encoding utf8NoBOM -Value @'\\n${body.trimEnd()}\\n'@`).join(\"\\n\");",
  'text(await tools.exec_command({cmd:`$ErrorActionPreference=\'Stop\'\\n${cmd}`,sandbox_permissions:"require_escalated",justification:"Write the QA app source"}))',
].join('\n');

function onPlatform<T>(platform: string, run: () => T): T {
  const original = Object.getOwnPropertyDescriptor(process, 'platform')!;
  Object.defineProperty(process, 'platform', { value: platform });
  try { return run(); } finally { Object.defineProperty(process, 'platform', original); }
}

test('the observed Windows Tauri mapper proves only its literal HTML target', () => onPlatform('win32', () => {
  const command = execCommandLiteral(writer);
  assert(command);
  const cwd = path.resolve('qa-project');
  assert.deepEqual(powershellAuthoredTargets(command, cwd), [path.join(cwd, 'index.html')]);
}));

test('dynamic, escaping, overwritten and differently executed maps stay unproven', () => onPlatform('win32', () => {
  for (const source of [
    writer.replace('`<html>counter</html>\\n`', 'await fetch(url)'),
    writer.replace('`<html>counter</html>\\n`', '`<html>${userInput}</html>`'),
    writer.replace('"index.html"', '"../index.html"'),
    writer.replace('"index.html"', '"C:/outside/index.html"'),
    writer.replace('body.trimEnd()', 'downloaded'),
    writer.replace('const cmd=', 'files["index.html"]=downloaded; const cmd='),
    writer.replace(',sandbox_permissions:', ',workdir:"elsewhere",sandbox_permissions:'),
    writer + '; overwrite();',
  ]) assert.equal(execCommandLiteral(source), null);
}));

test('the new mapper does not change macOS decoding', () => onPlatform('darwin', () => {
  assert.equal(execCommandLiteral(writer), null);
}));
