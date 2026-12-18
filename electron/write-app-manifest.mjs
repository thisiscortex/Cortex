import fs from 'node:fs';
import path from 'node:path';
import { builtinModules } from 'node:module';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
// Parallel macOS packaging stages one app per architecture; the directory name
// keeps the same depth so electron-builder's `../../electron` sources resolve.
const appDirName = process.env.CORTEX_ELECTRON_APP_DIR || '.next/electron-app';
if (!/^\.next\/electron-app(?:-(?:arm64|x64))?$/.test(appDirName)) throw new Error(`Unsupported CORTEX_ELECTRON_APP_DIR: ${appDirName}`);
const appDir = path.join(root, ...appDirName.split('/'));
const targetModules = process.env.CORTEX_TARGET_NODE_MODULES || path.join(root, 'node_modules');
// Package names, not file names: electron-builder follows their production
// dependency and platform-optional dependency graphs from this small manifest.
export const runtimePackages = [
  '@grpc/grpc-js',
  '@sentry/electron',
  '@modelcontextprotocol/sdk',
  '@noble/hashes',
  '@nut-tree-fork/node-mac-permissions',
  '@nut-tree-fork/nut-js',
  '@trycua/cua-driver',
  'node-pty',
  'tar',
  'uiohook-napi',
  'ws',
];
const transitiveRuntimeVersions = { '@nut-tree-fork/node-mac-permissions': '2.2.1' };
// original-fs is supplied by Electron itself, not an npm runtime dependency.
const builtins = new Set([...builtinModules.map((name) => name.replace(/^node:/, '')), 'original-fs']);
const packageName = (specifier) => specifier.startsWith('@')
  ? specifier.split('/').slice(0, 2).join('/') : specifier.split('/')[0];
const isRuntimeSource = (name) => /\.(js|cjs|mjs)$/.test(name)
  && !name.includes('.test.') && !name.includes('.spec.')
  && !['after-pack.js', 'appstore-node-runtime.js', 'appstore-bun-runtime.js', 'copy-assets.mjs', 'local-concierge-call-audio-after-sign.js', 'write-app-manifest.mjs'].includes(name);

// Reviewed dynamic loads that cannot be package dependencies: native addons
// the app builds itself and loads by absolute path. Keyed by the file and the
// exact argument text, so any other dynamic require still fails the review.
const REVIEWED_DYNAMIC_LOADS = new Set([
  'electron/computer-control-main.js:candidate',
  "electron/mac-keyboard.js:path.join(base, 'mac-keyboard.node')",
  "electron/claude-desktop-bridge-main.js:path.join(process.resourcesPath, 'claude-desktop-bridge.node')",
  'electron/claude-desktop-bridge-main.js:immutable',
  "electron/pointer-context-main.js:path.join(resourcesPath, 'pointer-context.node')",
  'electron/pointer-context-main.js:immutable',
  "electron/google-cloud-credential-host.js:pathToFileURL(path.join(scriptsDir, 'google-cloud-mcp', file)).href",
  // The dependency-free @cortex/miniapp-cli-sdk, loaded from its fixed packaged
  // path (resources/standalone/miniapp-cli-sdk) for the hosted preview's CLI bridge.
  'electron/html-preview-cli.js:pathToFileURL(sdkEntry).href',
  // Same SDK folder: the driver launcher the preview's computer-control grant uses.
  "electron/html-preview-cli.js:pathToFileURL(path.join(path.dirname(sdkEntry), 'computer-driver.mjs')).href",
  // Copied into a native Mini App bundle's .cortex/ runtime: the bootstrap loads
  // the app's validated package.json#main, the bridge loads the copied store.
  'electron/installed-app-native-bootstrap.js:originalMain',
  'electron/installed-app-native-bridge.js:storageModule',
  // @trycua/cua-driver entry resolved to the asarUnpack copy (or the bare
  // specifier in dev): the native dylib cannot dlopen from inside app.asar.
  'electron/cua-driver-main.js:cuaDriverPackageSpecifier()',
]);

function inspectFile(file, found, dynamic) {
  const code = fs.readFileSync(file, 'utf8');
  const ast = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const visit = (node) => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression.getText(ast);
      if (callee === 'require' || callee === 'require.resolve' || callee === 'import') {
        const arg = node.arguments[0];
        if (arg && ts.isStringLiteral(arg)) {
          const specifier = arg.text;
          if (!specifier.startsWith('.') && !path.isAbsolute(specifier)) {
            const name = packageName(specifier.replace(/^node:/, ''));
            if (!builtins.has(name) && name !== 'electron') found.add(name);
          }
        } else if (arg && !REVIEWED_DYNAMIC_LOADS.has(`${path.relative(root, file).split(path.sep).join('/')}:${arg.getText(ast)}`)) {
          dynamic.push(`${path.relative(root, file)}:${ast.getLineAndCharacterOfPosition(node.getStart(ast)).line + 1}`);
        }
      }
    }
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const specifier = node.moduleSpecifier.text;
      if (!specifier.startsWith('.') && !path.isAbsolute(specifier)) {
        const name = packageName(specifier.replace(/^node:/, ''));
        if (!builtins.has(name) && name !== 'electron') found.add(name);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(ast);
}

// Browser-extension bundles run in a Chromium extension context, not Node; their
// bare specifiers are webpack-internal and never resolve against node_modules.
const browserContextDirs = new Set(['app-plugins', 'extension-shims']);

function inspectTree(dir, found, dynamic) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!browserContextDirs.has(entry.name) && entry.name !== 'node_modules') inspectTree(full, found, dynamic);
    } else if (entry.isFile() && isRuntimeSource(entry.name)) {
      inspectFile(full, found, dynamic);
    }
  }
}

const found = new Set();
const dynamic = [];
inspectTree(path.join(root, 'electron'), found, dynamic);
for (const product of fs.readdirSync(path.join(root, 'products'), { withFileTypes: true })) {
  if (!product.isDirectory()) continue;
  for (const name of fs.readdirSync(path.join(root, 'products', product.name))) {
    if (isRuntimeSource(name)) inspectFile(path.join(root, 'products', product.name, name), found, dynamic);
  }
}
const missing = [...found].filter((name) => !runtimePackages.includes(name));
if (missing.length || dynamic.length) {
  throw new Error(`Electron runtime manifest review required: missing=${missing.join(', ') || 'none'}; dynamic=${dynamic.join(', ') || 'none'}`);
}
const dependencies = Object.fromEntries(runtimePackages.map((name) => {
  const version = source.dependencies?.[name] ?? source.optionalDependencies?.[name]
    ?? transitiveRuntimeVersions[name];
  if (!version) throw new Error(`Runtime package ${name} is absent from the root manifest`);
  return [name, version];
}).filter(([name]) => name !== '@nut-tree-fork/node-mac-permissions'));
const manifest = {
  name: source.name,
  version: source.version,
  main: source.main,
  description: source.description,
  author: source.author,
  license: source.license,
  dependencies,
  optionalDependencies: { '@nut-tree-fork/node-mac-permissions': transitiveRuntimeVersions['@nut-tree-fork/node-mac-permissions'] },
};
fs.mkdirSync(appDir, { recursive: true });
fs.writeFileSync(path.join(appDir, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
const modulesLink = path.join(appDir, 'node_modules');
try {
  if (!fs.lstatSync(modulesLink).isSymbolicLink()) {
    throw new Error(`Refusing to replace a real node_modules directory: ${modulesLink}`);
  }
  fs.unlinkSync(modulesLink);
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
fs.symlinkSync(
  process.platform === 'win32' ? targetModules : path.relative(appDir, targetModules),
  modulesLink,
  process.platform === 'win32' ? 'junction' : 'dir',
);
console.log(`Electron runtime manifest: ${runtimePackages.join(', ')}`);
