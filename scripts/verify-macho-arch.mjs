import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';

const require = createRequire(import.meta.url);
const { MAC_STATIC_RESOURCE_SIGN_IGNORE, inspectMachOTree } = require('../electron/native-arch-policy.js');
const STATIC_RESOURCE = new RegExp(MAC_STATIC_RESOURCE_SIGN_IGNORE, 'i');

const args = process.argv.slice(2).filter((arg) => arg !== '--');
const noMachO = args[1] === '--no-macho';
if (args.length !== 2) throw new Error('Usage: verify-macho-arch.mjs <App.app|directory> <arm64|x64|--no-macho>');
const root = path.resolve(args[0]);
const report = inspectMachOTree(root, args[1], { noMachO });
if (!noMachO && root.endsWith('.app')) {
  const config = require('../electron-builder.config.cjs');
  const configured = config.mac?.signIgnore;
  const patterns = (Array.isArray(configured) ? configured : configured ? [configured] : []).map((value) => new RegExp(value));
  if (patterns.length === 0) report.failures.push('mac.signIgnore must declare the reviewed static-resource policy');
  else {
    const { walkAsync } = require('@electron/osx-sign');
    const candidates = await walkAsync(path.join(root, 'Contents'));
    const ignored = candidates.filter((file) => patterns.some((pattern) => pattern.test(file)));
    const native = new Set(report.binaries.map((file) => path.resolve(root, file)));
    for (const file of ignored) {
      const relative = path.relative(root, file);
      if (!STATIC_RESOURCE.test(file)) report.failures.push(`${relative}: signIgnore matched an unreviewed extension`);
      if (native.has(path.resolve(file))) report.failures.push(`${relative}: signIgnore matched Mach-O code`);
      const stat = fs.lstatSync(file);
      if (stat.isFile()) {
        if ((stat.mode & 0o111) !== 0) report.failures.push(`${relative}: signIgnore matched an executable file`);
        const header = Buffer.alloc(Math.min(4, stat.size));
        const descriptor = fs.openSync(file, 'r');
        try { fs.readSync(descriptor, header, 0, header.length, 0); } finally { fs.closeSync(descriptor); }
        const hex = header.toString('hex');
        if (hex.startsWith('7f454c46') || hex.startsWith('4d5a') || hex.startsWith('2321')) {
          report.failures.push(`${relative}: signIgnore matched executable file content`);
        }
      }
      if (/\.(?:app|dylib|framework|node)$/i.test(file)) report.failures.push(`${relative}: signIgnore matched a native code container`);
    }
    if (ignored.length < 500) report.failures.push(`mac.signIgnore matched only ${ignored.length} static resources; expected the Electron locale/resource set`);

    const signed = spawnSync('/usr/bin/codesign', ['--display', root], { stdio: 'ignore' }).status === 0;
    if (signed) {
      const verification = spawnSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', '--verbose=4', root], { encoding: 'utf8' });
      if (verification.status !== 0) report.failures.push(`strict code-sign verification failed: ${(verification.stderr || verification.stdout).trim()}`);
      const samples = new Map();
      for (const file of ignored) {
        const extension = path.extname(file).toLowerCase();
        if (!samples.has(extension)) samples.set(extension, file);
      }
      for (const [extension, file] of samples) {
        if (spawnSync('/usr/bin/xattr', ['-p', 'com.apple.cs.CodeSignature', file], { stdio: 'ignore' }).status === 0) {
          report.failures.push(`${path.relative(root, file)}: ignored ${extension} resource still has an individual code signature`);
        }
      }
    }
    console.log(`macOS signing plan: ${ignored.length} static resources ignored; ${candidates.length - ignored.length} nested code candidates retained; app ${signed ? 'signed' : 'unsigned'}`);
  }
}
console.log(`Mach-O gate: ${root} (${noMachO ? 'no native binaries' : args[1]})`);
console.log(`${report.binaries.length} binaries; ${report.universal.length} universal`);
for (const name of report.universal) console.log(`UNIVERSAL: ${name}`);
if (!noMachO && !report.binaries.length) report.failures.push('No Mach-O binaries found in application');
for (const failure of report.failures) console.error(`FAIL: ${failure}`);
if (report.failures.length) process.exitCode = 1;
else console.log('Mach-O architecture: PASS');
