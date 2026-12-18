import fs from 'node:fs';
import path from 'node:path';
import { builtinModules } from 'node:module';
import ts from 'typescript';

// These processes resolve packages from the installed data directory. Keep
// WhatsApp auto-reply ships with Core; Telegram stays in its App Store package.
export const runtimePackages = [
  '@modelcontextprotocol/sdk', '@nut-tree-fork/nut-js',
  'socket.io-client', 'uiohook-napi', 'cron-parser', 'qrcode-terminal', 'whatsapp-web.js',
];
export const generatedAssets = [
  'scripts/session-transcripts/generated/codex-parser.mjs',
  'scripts/session-transcripts/generated/page-contract.mjs',
  'scripts/session-transcripts/generated/codex-parser.manifest.json',
  'scripts/session-transcripts/generated/verify-worker-host.mjs',
];
const builtins = new Set([...builtinModules, ...builtinModules.map((name) => `node:${name}`)]);
const packageName = (specifier) => specifier.startsWith('@')
  ? specifier.split('/').slice(0, 2).join('/') : specifier.split('/')[0];

export function runtimeEntries(root) {
  const servers = fs.readdirSync(path.join(root, 'scripts'))
    // UI-only test folders can share the suffix without owning a server.
    .filter((name) => name.endsWith('-mcp')
      && fs.existsSync(path.join(root, 'scripts', name, 'server.mjs')))
    .map((name) => `scripts/${name}/server.mjs`);
  return [
    'bot/index.js', 'subscriber/index.js', ...servers,
    'scripts/computer-mcp/cua-server.mjs', 'scripts/computer-mcp/deskdive-server.mjs', 'scripts/computer-mcp/launcher.mjs', 'scripts/computer-mcp/recorder.mjs',
    'scripts/computer-mcp/selftest.mjs', 'scripts/postiz-mcp/selftest.mjs',
    'scripts/obsidian-skills/install.mjs', 'scripts/permission-hook/hook.mjs',
    'scripts/crucix-supervisor.js', 'scripts/session-transcripts/worker.mjs',
    'scripts/install-support-runtime.mjs',
    'scripts/comp-crm/postgres/server.mjs',
  ].sort();
}

// Follow relative imports as well as entrypoints so computer-control platform
// helpers and other transitive Core tools remain in the inventory.
export function inspectRuntime(root) {
  const entries = runtimeEntries(root);
  const files = new Set();
  const imports = [];
  const dynamic = [];
  function inspect(relative) {
    if (files.has(relative)) return;
    files.add(relative);
    const full = path.join(root, relative);
    const ast = ts.createSourceFile(full, fs.readFileSync(full, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    function specifier(value, node) {
      if (value.startsWith('.')) {
        const base = path.resolve(path.dirname(full), value);
        const found = [base, `${base}.js`, path.join(base, 'index.js')]
          .find((file) => fs.existsSync(file) && fs.statSync(file).isFile());
        if (!found || !found.startsWith(`${root}${path.sep}`)) throw new Error(`Unsafe/missing relative import: ${relative}: ${value}`);
        inspect(path.relative(root, found).split(path.sep).join('/'));
      } else if (!builtins.has(value)) {
        if (path.isAbsolute(value)) throw new Error(`Unreviewed absolute import: ${relative}: ${value}`);
        imports.push({ file: relative, line: ast.getLineAndCharacterOfPosition(node.getStart(ast)).line + 1, specifier: value });
      }
    }
    function visit(node) {
      if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) specifier(node.moduleSpecifier.text, node);
      if (ts.isCallExpression(node) && ['require', 'require.resolve', 'import'].includes(node.expression.getText(ast))) {
        const arg = node.arguments[0];
        if (arg && ts.isStringLiteral(arg)) specifier(arg.text, node);
        // Postgres intentionally imports its own separately installed runtime.
        else if (!(relative === 'scripts/comp-crm/postgres/server.mjs' && arg?.getText(ast) === 'pathToFileURL(entry).href')) dynamic.push(relative);
      }
      ts.forEachChild(node, visit);
    }
    visit(ast);
  }
  for (const entry of entries) inspect(entry);
  const missing = imports.filter(({ specifier }) => !runtimePackages.includes(packageName(specifier)));
  if (missing.length || dynamic.length) throw new Error(`Support runtime review required: ${JSON.stringify({ missing, dynamic })}`);
  return { schemaVersion: 1, entries, files: [...files].sort(), imports };
}

export function readBunLock(file) {
  const ast = ts.parseJsonText(file, fs.readFileSync(file, 'utf8'));
  const diagnostics = [];
  const lock = ts.convertToObject(ast, diagnostics);
  if (ast.parseDiagnostics.length || diagnostics.length) throw new Error(`Cannot read ${file}`);
  return lock;
}

export function runtimeManifest(root) {
  const source = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const lock = readBunLock(path.join(root, 'bun.lock'));
  const dependencies = {};
  const optionalDependencies = {};
  for (const name of runtimePackages) {
    const resolved = lock.packages[name]?.[0];
    if (!resolved?.startsWith(`${name}@`)) throw new Error(`Missing root lock version: ${name}`);
    (source.optionalDependencies?.[name] ? optionalDependencies : dependencies)[name] = resolved.slice(name.length + 1);
  }
  const manifest = {
    name: 'cortex-support-runtime', version: source.version, private: true,
    packageManager: source.packageManager, engines: source.engines,
    scripts: { subscriber: source.scripts.subscriber },
    dependencies, optionalDependencies, overrides: source.overrides,
  };
  // Preserve the root's exact transitive versions/integrities. Unused package
  // records are inert; only this small workspace declares installed packages.
  lock.workspaces = { '': { name: manifest.name, dependencies, optionalDependencies } };
  return { manifest, lock };
}
